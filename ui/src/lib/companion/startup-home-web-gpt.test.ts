import { afterEach, describe, expect, it, vi } from "vitest";
import {
  registerWebGptBeforeSend,
  runWebGptBeforeSend,
  type WebGptBeforeSendResult,
} from "../composer-extensions/web-gpt-collab-send-hook.ts";
import {
  createStartupHomeController,
  type StartupHomeController,
} from "./startup-home-controller.ts";

type Pane = NonNullable<Parameters<StartupHomeController["sendFromHome"]>[1]>;

const KEY = "agent:main:home-test";
const TIMEOUT_MESSAGE = "消息暂时没有确认发送";

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let controller: StartupHomeController | null = null;
let unregister: (() => void) | null = null;
let hookResult: Deferred<WebGptBeforeSendResult> | null = null;

function buildChatDom(): {
  doc: Document;
  pane: Pane;
  textarea: HTMLTextAreaElement;
  button: HTMLButtonElement;
} {
  // An inert document avoids upgrading the fixture to the real custom element.
  const doc = document.implementation.createHTMLDocument();
  const page = doc.createElement("openclaw-chat-page");
  Object.assign(page, { data: { sessionKey: KEY } });
  const main = doc.createElement("div");
  main.className = "chat-main";
  const pane = doc.createElement("openclaw-chat-pane") as unknown as Pane;
  Object.assign(pane, {
    state: { sessionKey: KEY, chatSending: false, chatRunId: null, chatMessages: [] },
  });
  const combobox = doc.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const textarea = doc.createElement("textarea");
  textarea.value = "hello";
  combobox.append(textarea);
  const button = doc.createElement("button");
  button.className = "chat-send-btn";
  button.type = "button";
  button.textContent = "发送";
  pane.append(combobox, button);
  main.append(pane);
  page.append(main);
  doc.body.append(page);
  return { doc, pane, textarea, button };
}

async function runScenario(outcome: WebGptBeforeSendResult) {
  const { doc, pane, textarea, button } = buildChatDom();
  const invoked = deferred<void>();
  hookResult = deferred<WebGptBeforeSendResult>();
  const pendingResult = hookResult.promise;
  unregister = registerWebGptBeforeSend(async () => {
    invoked.resolve();
    return pendingResult;
  });
  // Simulates handleSendChat(): the native send button kicks off the web-gpt hook.
  button.addEventListener("click", () => {
    void runWebGptBeforeSend({ sessionKey: KEY, message: "hello", isCurrent: () => true });
  });

  // The controller waits for a *new* session key after createSession, so the
  // href flips from a previous session to the home-test session.
  let href = "http://localhost/chat?session=agent:main:previous";
  const notify = vi.fn<(message: string) => void>();
  controller = createStartupHomeController({
    document: doc,
    sessionStorage: null,
    localStorage: null,
    getHref: () => href,
    createSession: async () => {
      href = `http://localhost/chat?session=${KEY}`;
      return KEY;
    },
    notify,
  });
  controller.enter();

  const sent = controller.sendFromHome(textarea, pane);
  await invoked.promise;
  hookResult.resolve(outcome);
  return { result: await sent, notify };
}

afterEach(() => {
  hookResult?.resolve("cancelled");
  hookResult = null;
  unregister?.();
  unregister = null;
  controller?.destroy();
  controller = null;
  document.body.innerHTML = "";
  for (const name of Array.from(document.documentElement.attributes, (attr) => attr.name)) {
    if (name.startsWith("data-laolao-")) {
      document.documentElement.removeAttribute(name);
    }
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("startup home + web-gpt before-send hook", () => {
  it("awaits pendingWebGptBeforeSend and succeeds without 4s timeout when hook returns web-direct", async () => {
    const { result, notify } = await runScenario("web-direct");
    expect(result).toBe(true);
    expect(notify).not.toHaveBeenCalledWith(expect.stringContaining(TIMEOUT_MESSAGE));
  });

  it("aborts sendFromHome cleanly when pendingWebGptBeforeSend returns blocked", async () => {
    const { result, notify } = await runScenario("blocked");
    expect(result).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("startup home side-by-side handoff and asynchronous session fences", () => {
  const previous = "agent:main:previous";
  const nextOther = "agent:main:other";
  const route = (key: string) => `http://localhost/chat?session=${key}`;

  it("does not send an armed comparison into a newly created different session", async () => {
    const { doc, pane, textarea, button } = buildChatDom();
    let href = route(previous);
    const send = vi.fn(() => {
      pane.state!.chatSending = true;
    });
    button.addEventListener("click", send);
    const notify = vi.fn();
    controller = createStartupHomeController({
      document: doc,
      sessionStorage: null,
      localStorage: null,
      getHref: () => href,
      isSideBySideArmed: (key: string) => key === previous,
      createSession: async () => {
        href = route(KEY);
        return KEY;
      },
      notify,
    });
    controller.enter();
    expect(await controller.sendFromHome(textarea, pane)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(textarea.value).toBe("hello");
    expect(textarea.readOnly).toBe(false);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("并排答"));
  });

  it("hands an intercepted side-by-side submission off without waiting for ordinary chatSending", async () => {
    const { doc, pane, textarea, button } = buildChatDom();
    let href = route(previous);
    const pending = deferred<boolean>();
    const intercepted = vi.fn();
    const notify = vi.fn();
    controller = createStartupHomeController({
      document: doc,
      sessionStorage: null,
      localStorage: null,
      getHref: () => href,
      createSession: async () => {
        href = route(KEY);
        return KEY;
      },
      notify,
    });
    controller.enter();
    button.addEventListener("click", () => {
      intercepted(
        controller?.delegateNativeSend(button, () => ({
          status: "side-by-side",
          submission: pending.promise,
        })),
      );
    });
    const sent = controller.sendFromHome(textarea, pane);
    await vi.waitFor(() => expect(intercepted).toHaveBeenCalledWith(true));
    await vi.waitFor(() => expect(controller?.busy).toBe(false));
    expect(textarea.readOnly).toBe(false);
    textarea.value = "fresh draft";
    pending.resolve(false);
    expect(await sent).toBe(false);
    expect(textarea.value).toBe("fresh draft");
    expect(notify).not.toHaveBeenCalled();
  });

  it("never copies pending startup text or attachments into a newly selected unrelated session", async () => {
    const { doc, pane, textarea, button } = buildChatDom();
    let href = route(previous);
    const carry = deferred<unknown>();
    const started = deferred<void>();
    const send = vi.fn(() => {
      pane.state!.chatSending = true;
    });
    button.addEventListener("click", send);
    pane.state!.chatAttachments = [{ name: "source-only" }];
    controller = createStartupHomeController({
      document: doc,
      sessionStorage: null,
      localStorage: null,
      getHref: () => href,
      createSession: async () => {
        href = route(KEY);
        return KEY;
      },
      gwRequest: async (method, params) => {
        if (method === "sessions.list" && params?.limit === 1000) {
          started.resolve();
          return carry.promise;
        }
        return {};
      },
      notify: vi.fn(),
    });
    controller.enter();
    const sent = controller.sendFromHome(textarea, pane);
    await started.promise;
    href = route(nextOther);
    pane.state!.sessionKey = nextOther;
    pane.state!.chatAttachments = [{ name: "other-file" }];
    Object.assign(doc.querySelector("openclaw-chat-page")!, { data: { sessionKey: nextOther } });
    textarea.value = "other draft";
    carry.resolve({ sessions: [] });
    expect(await sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(textarea.value).toBe("other draft");
    expect(pane.state!.chatAttachments).toEqual([{ name: "other-file" }]);
    expect(textarea.readOnly).toBe(false);
  });
  it("fences A→B→A selection events while awaiting the pane render", async () => {
    const { doc, pane, textarea, button } = buildChatDom();
    let href = route(previous);
    const rendered = deferred<unknown>();
    const waiting = deferred<void>();
    Object.defineProperty(pane, "updateComplete", {
      get() {
        waiting.resolve();
        return rendered.promise;
      },
    });
    const send = vi.fn(() => {
      pane.state!.chatSending = true;
    });
    button.addEventListener("click", send);
    controller = createStartupHomeController({
      document: doc,
      sessionStorage: null,
      localStorage: null,
      getHref: () => href,
      getNavigationType: () => "navigate",
      createSession: async () => {
        href = route(KEY);
        return KEY;
      },
      notify: vi.fn(),
    });
    controller.start();
    const sent = controller.sendFromHome(textarea, pane);
    await waiting.promise;
    const select = (key: string, value: string) => {
      href = route(key);
      pane.state!.sessionKey = key;
      Object.assign(doc.querySelector("openclaw-chat-page")!, { data: { sessionKey: key } });
      textarea.value = value;
      window.dispatchEvent(
        new CustomEvent("pinkie:session-selected", { detail: { sessionKey: key } }),
      );
    };
    select(nextOther, "other draft");
    select(KEY, "new A draft");
    rendered.resolve(undefined);
    expect(await sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(textarea.value).toBe("new A draft");
    expect(textarea.readOnly).toBe(false);
    expect(controller.busy).toBe(false);
  });

  it("does not click after the armed capability is revoked during rendering", async () => {
    const { doc, pane, textarea, button } = buildChatDom();
    let armed = true;
    const done = deferred<unknown>();
    const waiting = deferred<void>();
    Object.defineProperty(pane, "updateComplete", {
      get() {
        waiting.resolve();
        return done.promise;
      },
    });
    const send = vi.fn();
    button.addEventListener("click", send);
    controller = createStartupHomeController({
      document: doc,
      sessionStorage: null,
      localStorage: null,
      getHref: () => route(KEY),
      isSideBySideArmed: (key) => key === KEY && armed,
      gwRequest: async () => ({}),
      createSession: async () => KEY,
      navigateSession: vi.fn(),
      notify: vi.fn(),
    });
    controller.enter();
    await vi.waitFor(() => expect(controller?.getStatus().draft?.state).toBe("ready"));
    const sent = controller.sendFromHome(textarea, pane);
    await waiting.promise;
    armed = false;
    done.resolve(undefined);
    expect(await sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(textarea.value).toBe("hello");
    expect(textarea.readOnly).toBe(false);
  });
  it("allows a harmless replay of the source selection before the exact created session is selected", async () => {
    const { doc, pane, textarea, button } = buildChatDom();
    let href = route(previous);
    const created = deferred<string>();
    const send = vi.fn(() => {
      pane.state!.chatSending = true;
    });
    button.addEventListener("click", send);
    controller = createStartupHomeController({
      document: doc,
      sessionStorage: null,
      localStorage: null,
      getHref: () => href,
      getNavigationType: () => "navigate",
      createSession: () => created.promise,
      notify: vi.fn(),
    });
    controller.start();
    const sent = controller.sendFromHome(textarea, pane);
    const emit = (key: string) =>
      window.dispatchEvent(
        new CustomEvent("pinkie:session-selected", { detail: { sessionKey: key } }),
      );
    emit(previous);
    emit(previous);
    href = route(KEY);
    emit(KEY);
    created.resolve(KEY);
    expect(await sent).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(textarea.readOnly).toBe(false);
  });
});
