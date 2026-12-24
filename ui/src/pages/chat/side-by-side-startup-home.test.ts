import { afterEach, expect, it, vi } from "vitest";
import {
  createStartupHomeController,
  type StartupHomeController,
  type StartupHomeChatPaneElement,
} from "../../lib/companion/startup-home-controller.ts";
import {
  createSideBySideController,
  interceptSideBySideComposerSend,
  type SideBySideController,
} from "./side-by-side-controller.ts";

const KEY = "agent:main:comparison";
const PREVIOUS = "agent:main:previous";
const OTHER = "agent:main:other";
const route = (key: string) => `http://localhost/chat?session=${key}`;
const ACK = { ok: true, active: true, id: "synthetic-id", phase: "running" };
const cleanups: Array<() => void> = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

function fixture() {
  const doc = document.implementation.createHTMLDocument();
  const page = Object.assign(doc.createElement("openclaw-chat-page"), {
    data: { sessionKey: KEY },
  });
  const main = doc.createElement("section");
  main.className = "chat-main";
  const pane = Object.assign(doc.createElement("openclaw-chat-pane") as HTMLElement, {
    active: true,
    state: {
      sessionKey: KEY,
      chatSending: false,
      chatRunId: null,
      chatMessages: [],
      chatMessage: "hello",
      chatAttachments: [] as unknown[],
    },
  }) satisfies StartupHomeChatPaneElement;
  const combobox = doc.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const input = doc.createElement("textarea");
  input.value = "hello";
  input.addEventListener("input", () => {
    pane.state.chatMessage = input.value;
  });
  const button = doc.createElement("button");
  button.className = "chat-send-btn";
  button.type = "button";
  button.textContent = "发送";
  combobox.append(input);
  pane.append(combobox, button);
  main.append(pane);
  page.append(main);
  doc.body.append(page);
  let href = route(PREVIOUS);
  let generation = 0;
  const rpc = deferred<unknown>();
  const request = vi.fn(async () => rpc.promise);
  const notify = vi.fn();
  const controller: SideBySideController = createSideBySideController({
    request,
    getSessionKey: () => pane.state.sessionKey,
    isActive: () => pane.active,
    getAvailableModels: () => ["model/a", "model/b"],
    getCurrentModel: () => "model/a",
    isLegacyActive: () => false,
    storage: null,
  });
  controller.arm(KEY, true);
  controller.setPick(KEY, 0, "model/a");
  controller.setPick(KEY, 1, "model/b");
  cleanups.push(() => controller.dispose());
  const clear = vi.fn(() => {
    pane.state.chatMessage = "";
    input.value = "";
  });
  const normalSend = vi.fn();
  let home: StartupHomeController | undefined;
  const send = () => {
    const captured = generation;
    const key = pane.state.sessionKey;
    if (
      !interceptSideBySideComposerSend({
        controller,
        key,
        text: pane.state.chatMessage,
        input,
        button,
        getDraft: () => pane.state.chatMessage,
        getAttachmentCount: () => pane.state.chatAttachments.length,
        isCurrent: () => generation === captured && pane.state.sessionKey === key,
        clearDraft: clear,
        notify,
        delegateNativeSend: home?.delegateNativeSend,
      })
    ) {
      normalSend();
    }
  };
  button.addEventListener("click", send);
  const startHome = () => {
    home = createStartupHomeController({
      document: doc,
      sessionStorage: null,
      localStorage: null,
      getHref: () => href,
      isSideBySideArmed: controller.armed,
      createSession: async () => {
        href = route(KEY);
        return KEY;
      },
      notify,
    });
    cleanups.push(() => home?.destroy());
    home.enter();
    return { controller: home, sent: home.sendFromHome(input, pane) };
  };
  const select = (key: string) => {
    generation++;
    pane.state.sessionKey = key;
    page.data.sessionKey = key;
    href = route(key);
  };
  const edit = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return {
    controller,
    rpc,
    request,
    notify,
    clear,
    normalSend,
    startHome,
    select,
    edit,
    button,
    input,
    pane,
  };
}

afterEach(() => {
  for (const fn of cleanups.splice(0).toReversed()) {
    fn();
  }
});

it("a real startup-home comparison delegates one submission and releases the readonly lock before acknowledgement", async () => {
  const f = fixture();
  const home = f.startHome();
  await vi.waitFor(() =>
    expect(f.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
      key: KEY,
      text: "hello",
      models: ["model/a", "model/b"],
    }),
  );
  await vi.waitFor(() => expect(home.controller.busy).toBe(false));
  expect(f.input.readOnly).toBe(false);
  expect(f.input.value).toBe("hello");
  expect(f.clear).not.toHaveBeenCalled();
  f.rpc.resolve(ACK);
  expect(await home.sent).toBe(true);
  expect(f.clear).toHaveBeenCalledOnce();
  expect(f.input.value).toBe("");
  expect(f.normalSend).not.toHaveBeenCalled();
});

it("startup-home failure after handoff leaves the original draft and shows one reason without ordinary-chat timeout", async () => {
  const f = fixture();
  const home = f.startHome();
  await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(home.controller.busy).toBe(false));
  f.rpc.resolve({ ok: false, error: "合成拒绝" });
  expect(await home.sent).toBe(false);
  expect(f.input.readOnly).toBe(false);
  expect(f.input.value).toBe("hello");
  expect(f.clear).not.toHaveBeenCalled();
  expect(f.notify).toHaveBeenCalledExactlyOnceWith("合成拒绝");
  expect(f.normalSend).not.toHaveBeenCalled();
  expect(f.controller.getSnapshot(KEY).busy).toBe(false);
});

it.each(["edit-back", "session-back", "attachment"] as const)(
  "an accepted ordinary comparison does not erase a changed draft (%s)",
  async (change) => {
    const f = fixture();
    f.button.click();
    expect(f.request).toHaveBeenCalledOnce();
    expect(f.clear).not.toHaveBeenCalled();
    if (change === "edit-back") {
      f.edit("changed");
      f.edit("hello");
    } else if (change === "session-back") {
      f.select(OTHER);
      f.select(KEY);
    } else {
      f.pane.state.chatAttachments.push({ id: "new" });
    }
    f.rpc.resolve(ACK);
    await vi.waitFor(() => expect(f.controller.getSnapshot(KEY).busy).toBe(false));
    expect(f.clear).not.toHaveBeenCalled();
    expect(f.input.value).toBe("hello");
    expect(f.normalSend).not.toHaveBeenCalled();
    expect(f.pane.state.chatAttachments.length).toBe(change === "attachment" ? 1 : 0);
  },
);

it("ordinary comparison clears only once on accepted reply", async () => {
  const f = fixture();
  f.button.click();
  f.button.click();
  expect(f.request).toHaveBeenCalledOnce();
  expect(f.clear).not.toHaveBeenCalled();
  f.rpc.resolve(ACK);
  await vi.waitFor(() => expect(f.clear).toHaveBeenCalledOnce());
  expect(f.input.value).toBe("");
  expect(f.normalSend).not.toHaveBeenCalled();
});
