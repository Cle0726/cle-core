import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createStartupHomeController,
  type StartupHomeChatPaneElement,
  type StartupHomeController,
} from "./startup-home-controller.ts";

const KEY = "agent:main:dashboard:startup-handoff";
const OTHER = "agent:main:dashboard:other";
const cleanup: Array<() => void> = [];

function listen(type: "keydown" | "click", listener: EventListener) {
  window.addEventListener(type, listener, true);
  cleanup.push(() => window.removeEventListener(type, listener, true));
}

function addPane(parent: HTMLElement, key: string, active: boolean) {
  const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
    active,
    state: {
      sessionKey: key,
      chatSending: false,
      chatMessages: [],
      chatAttachments: [],
    },
  }) satisfies StartupHomeChatPaneElement;
  const composer = document.createElement("div");
  composer.className = "agent-chat__composer-combobox";
  const input = document.createElement("textarea");
  input.value = key === KEY ? "first draft" : "other draft";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chat-send-btn";
  composer.append(input);
  pane.append(composer, button);
  parent.append(pane);
  return { pane, input, button };
}

async function fixture(before?: (parts: ReturnType<typeof addPane>) => void) {
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  const page = Object.assign(document.createElement("openclaw-chat-page"), {
    data: { sessionKey: KEY },
  });
  const main = document.createElement("section");
  main.className = "chat-main";
  const parts = addPane(main, KEY, true);
  page.append(main);
  document.body.append(page);
  before?.(parts);
  const createSession = vi.fn(async () => KEY);
  const home: StartupHomeController = createStartupHomeController({
    document,
    window,
    getHref: () => `http://localhost/chat?session=${KEY}`,
    getNavigationType: () => "navigate",
    sessionStorage: null,
    localStorage: null,
    gwRequest: vi.fn(async (method) =>
      method === "sessions.list"
        ? { sessions: [{ key: KEY, label: "新会话", updatedAt: 1 }] }
        : { messages: [] },
    ),
    createSession,
    navigateSession: vi.fn(),
    isSideBySideArmed: () => true,
    notify: vi.fn(),
  });
  cleanup.push(() => home.destroy());
  home.start();
  await vi.waitFor(() => expect(home.getStatus().draft?.state).toBe("ready"));
  return { ...parts, main, home, createSession };
}

const eventFor = (type: "keydown" | "click") =>
  type === "keydown"
    ? new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        composed: true,
      })
    : new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });

afterEach(() => {
  for (const fn of cleanup.splice(0).toReversed()) {
    fn();
  }
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("startup-home window-capture ownership", () => {
  it.each(["keydown", "click"] as const)(
    "does not steal an event an earlier cooperative owner has already canceled (%s)",
    async (type) => {
      const earlier = vi.fn((event: Event) => event.preventDefault());
      const f = await fixture(() => listen(type, earlier));
      const event = eventFor(type);
      (type === "keydown" ? f.input : f.button).dispatchEvent(event);
      expect(earlier).toHaveBeenCalledOnce();
      expect(event.defaultPrevented).toBe(true);
      expect(f.home.active).toBe(true);
      expect(f.home.busy).toBe(false);
      expect(f.input.value).toBe("first draft");
      expect(f.input.readOnly).toBe(false);
      expect(f.createSession).not.toHaveBeenCalled();
    },
  );

  it.each(["keydown", "click"] as const)(
    "does not transfer a sibling pane draft through the active startup home (%s)",
    async (type) => {
      const f = await fixture();
      const sibling = addPane(f.main, OTHER, false);
      const event = eventFor(type);
      (type === "keydown" ? sibling.input : sibling.button).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(f.home.active).toBe(true);
      expect(f.home.busy).toBe(false);
      expect(f.input.value).toBe("first draft");
      expect(sibling.input.value).toBe("other draft");
      expect(f.input.readOnly).toBe(false);
      expect(sibling.input.readOnly).toBe(false);
    },
  );

  it.each(["keydown", "click"] as const)(
    "does not intercept a selected pane whose session has not caught up with the route (%s)",
    async (type) => {
      const f = await fixture();
      f.pane.state.sessionKey = OTHER;
      const event = eventFor(type);
      (type === "keydown" ? f.input : f.button).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(f.home.active).toBe(true);
      expect(f.home.busy).toBe(false);
      expect(f.input.value).toBe("first draft");
      expect(f.input.readOnly).toBe(false);
    },
  );

  it.each(["keydown", "click"] as const)(
    "does not claim a composer outside any selected chat pane (%s)",
    async (type) => {
      const f = await fixture();
      const orphan = document.createElement("div");
      orphan.className = "agent-chat__composer-combobox";
      const input = document.createElement("textarea");
      input.value = "outside";
      const button = document.createElement("button");
      button.className = "chat-send-btn";
      orphan.append(input, button);
      document.body.append(orphan);
      const event = eventFor(type);
      (type === "keydown" ? input : button).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(f.home.active).toBe(true);
      expect(f.home.busy).toBe(false);
      expect(f.input.value).toBe("first draft");
      expect(input.value).toBe("outside");
    },
  );

  it.each(["keydown", "click"] as const)(
    "hands off exactly one native-first synthetic comparison, blocks reentrant Enter, clears only after acknowledgement (%s)",
    async (type) => {
      const f = await fixture();
      const acknowledged = Promise.withResolvers<boolean>();
      const submitted = vi.fn();
      const duplicate = vi.fn();
      const accepted = vi.fn();
      const clear = vi.fn(() => {
        f.input.value = "";
      });
      listen("keydown", duplicate);
      listen("click", (event) => {
        if (event.target !== f.button || event.defaultPrevented) {
          return;
        }
        // Simulate a later capture owner. The actual Product legacy script
        // has no Core dependency and is verified separately in a browser.
        event.preventDefault();
        event.stopImmediatePropagation();
        accepted(
          f.home.delegateNativeSend(f.button, () => ({
            status: "side-by-side",
            submission: acknowledged.promise,
          })),
        );
        submitted();
        void acknowledged.promise.then((value) => {
          if (value) {
            clear();
          }
        });
        const reentrant = eventFor("keydown");
        f.input.dispatchEvent(reentrant);
        expect(reentrant.defaultPrevented).toBe(true);
      });
      const event = eventFor(type);
      (type === "keydown" ? f.input : f.button).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce());
      expect(accepted).toHaveBeenCalledExactlyOnceWith(true);
      expect(duplicate).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(f.home.active).toBe(false));
      expect(f.home.busy).toBe(false);
      expect(f.input.value).toBe("first draft");
      expect(f.input.readOnly).toBe(false);
      expect(f.createSession).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      acknowledged.resolve(true);
      await vi.waitFor(() => expect(clear).toHaveBeenCalledOnce());
      expect(f.input.value).toBe("");
      expect(submitted).toHaveBeenCalledOnce();
    },
  );
});
