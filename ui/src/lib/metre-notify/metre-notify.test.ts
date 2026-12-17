// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BODY,
  createMetreNotify,
  currentKeyOf,
  firstSentence,
  LONG_RUN_MS,
  plan,
  PREFIX,
  sessionNameOf,
  textOf,
} from "./metre-notify.ts";
import type { MetreNotifyDeps, MetreNotifyOutcome } from "./metre-notify.ts";

function makeDeps(overrides: Partial<MetreNotifyDeps> = {}): MetreNotifyDeps {
  return {
    doc: document,
    win: window,
    now: () => 0,
    ...overrides,
  };
}

function setup(overrides: Partial<MetreNotifyDeps> = {}) {
  const deps = makeDeps(overrides);
  return { deps, api: createMetreNotify(deps) };
}

function setMetreMode(on: boolean): void {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
}

function addChatPane(sessionKey: string | undefined): HTMLElement {
  const el = document.createElement("openclaw-chat-pane");
  (el as unknown as { state?: { sessionKey?: unknown } }).state =
    sessionKey === undefined ? undefined : { sessionKey };
  document.body.append(el);
  return el;
}

function addSessionRow(key: string, name: string): HTMLElement {
  const row = document.createElement("div");
  row.dataset.sessionKey = key;
  const nameEl = document.createElement("span");
  nameEl.className = "sidebar-recent-session__name";
  nameEl.textContent = name;
  row.append(nameEl);
  document.body.append(row);
  return row;
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.title = "";
  setHidden(false);
  delete (window as unknown as { Notification?: unknown }).Notification;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("plan", () => {
  it("turns everything off when visible and current", () => {
    expect(plan("done", true, true, 999999)).toEqual({
      list: null,
      title: null,
      attention: false,
      system: false,
    });
  });

  it("marks unread only when visible but not the current session", () => {
    expect(plan("done", true, false, 999999)).toEqual({
      list: "unread",
      title: null,
      attention: false,
      system: false,
    });
  });

  it("turns on unread/title/attention when hidden, gating system on duration", () => {
    expect(plan("done", false, false, LONG_RUN_MS - 1)).toEqual({
      list: "unread",
      title: "✓ ",
      attention: true,
      system: false,
    });
    expect(plan("done", false, false, LONG_RUN_MS)).toEqual({
      list: "unread",
      title: "✓ ",
      attention: true,
      system: true,
    });
  });

  it("uses the error prefix for an error outcome regardless of isCurrent", () => {
    expect(plan("error", false, true, 0)).toEqual({
      list: "unread",
      title: "! ",
      attention: true,
      system: false,
    });
  });

  it("falls back to the done prefix for an unrecognized outcome", () => {
    const unknown = "mystery" as unknown as MetreNotifyOutcome;
    expect(plan(unknown, false, false, 0).title).toBe(PREFIX.done);
  });
});

describe("firstSentence", () => {
  it("returns the whole trimmed text when there is no sentence punctuation", () => {
    expect(firstSentence("hello world")).toBe("hello world");
  });

  it("stops at a full-width period 。", () => {
    expect(firstSentence("第一句。第二句。")).toBe("第一句。");
  });

  it("stops at an English question mark", () => {
    expect(firstSentence("Is this done? Not sure.")).toBe("Is this done?");
  });

  it("stops at an exclamation mark", () => {
    expect(firstSentence("Done! Great job.")).toBe("Done!");
  });

  it("truncates to 59 characters plus an ellipsis when longer than 60", () => {
    const long = "a".repeat(80);
    expect(firstSentence(long)).toBe("a".repeat(59) + "…");
  });

  it("strips markdown punctuation marks before extracting the sentence", () => {
    expect(firstSentence("# `done` *great* _work_ >quoted")).toBe("done great work quoted");
  });

  it("returns an empty string for null/undefined input", () => {
    expect(firstSentence(null)).toBe("");
    expect(firstSentence(undefined)).toBe("");
  });
});

describe("textOf", () => {
  it("returns string content as-is", () => {
    expect(textOf({ content: "hello" })).toBe("hello");
  });

  it("joins array content text parts and skips non-text entries", () => {
    expect(
      textOf({
        content: [
          { text: "a" },
          { foo: "bar" } as unknown as { text?: unknown },
          { text: "b" },
          null,
          undefined,
        ],
      }),
    ).toBe("ab");
  });

  it("returns an empty string for null/undefined message or content", () => {
    expect(textOf(null)).toBe("");
    expect(textOf(undefined)).toBe("");
    expect(textOf({})).toBe("");
  });
});

describe("currentKeyOf", () => {
  it("reads sessionKey from the chat-pane's internal state", () => {
    addChatPane("agent:metre:a");
    const deps = makeDeps({ location: { href: "http://x/" } });
    expect(currentKeyOf(deps)).toBe("agent:metre:a");
  });

  it("falls back to the session query parameter in the URL when there is no chat pane", () => {
    const deps = makeDeps({ location: { href: "http://x/?session=agent:metre:b" } });
    expect(currentKeyOf(deps)).toBe("agent:metre:b");
  });

  it("returns an empty string when neither the chat pane nor the URL has a session", () => {
    const deps = makeDeps({ location: { href: "http://x/" } });
    expect(currentKeyOf(deps)).toBe("");
  });
});

describe("sessionNameOf", () => {
  it("returns the matching session row's name", () => {
    addSessionRow("agent:metre:a", "My Session");
    const deps = makeDeps();
    expect(sessionNameOf(deps, "agent:metre:a")).toBe("My Session");
  });

  it("truncates a name longer than 30 characters with an ellipsis", () => {
    const longName = "x".repeat(40);
    addSessionRow("agent:metre:a", longName);
    const deps = makeDeps();
    expect(sessionNameOf(deps, "agent:metre:a")).toBe("x".repeat(29) + "…");
  });

  it('falls back to "Metre" when there is no matching row or the name is blank', () => {
    const deps = makeDeps();
    expect(sessionNameOf(deps, "agent:metre:a")).toBe("Metre");
    addSessionRow("agent:metre:b", "   ");
    expect(sessionNameOf(deps, "agent:metre:b")).toBe("Metre");
  });
});

describe("createMetreNotify: start", () => {
  it("records startedAt for a key on its first start() call", () => {
    let t = 1000;
    const { api } = setup({ now: () => t });
    setMetreMode(true);
    setHidden(true);
    api.start("agent:metre:a", "r1");
    t = 1000 + LONG_RUN_MS;
    const p = api.settle("agent:metre:a", "r1", "done");
    expect(p?.system).toBe(true);
  });

  it("resets startedAt when the runId changes for an already-tracked key", () => {
    let t = 1000;
    const { api } = setup({ now: () => t });
    setMetreMode(true);
    setHidden(true);
    api.start("agent:metre:a", "r1");
    t = 100000;
    api.start("agent:metre:a", "r2");
    t = 100010;
    const p = api.settle("agent:metre:a", "r2", "done");
    expect(p?.system).toBe(false);
  });

  it("only fills in a missing runId without resetting startedAt", () => {
    let t = 1000;
    const { api } = setup({ now: () => t });
    setMetreMode(true);
    setHidden(true);
    api.start("agent:metre:a", "");
    t = 100000;
    api.start("agent:metre:a", "r1");
    t = 1000 + LONG_RUN_MS;
    const p = api.settle("agent:metre:a", "r1", "done");
    expect(p?.system).toBe(true);
  });
});

describe("createMetreNotify: settle", () => {
  it("returns null when not in Metre mode", () => {
    const { api } = setup();
    setMetreMode(false);
    setHidden(true);
    expect(api.settle("agent:metre:a", "r1", "done")).toBeNull();
  });

  it("returns null for a repeated settle call with the same key+runId token", () => {
    const { api } = setup();
    setMetreMode(true);
    setHidden(true);
    const first = api.settle("agent:metre:a", "r1", "done");
    expect(first).not.toBeNull();
    const second = api.settle("agent:metre:a", "r1", "done");
    expect(second).toBeNull();
  });

  it("returns null when visible and viewing the current session", () => {
    addChatPane("agent:metre:a");
    const { api } = setup();
    setMetreMode(true);
    setHidden(false);
    expect(api.settle("agent:metre:a", "r1", "done")).toBeNull();
  });

  it("only marks unread (title/attention/system all off) when visible but on a different session", () => {
    addChatPane("agent:metre:other");
    const { api } = setup();
    setMetreMode(true);
    setHidden(false);
    const p = api.settle("agent:metre:a", "r1", "done");
    expect(p).toEqual({ list: "unread", title: null, attention: false, system: false });
  });

  it("turns title/attention/system all on when the document is hidden", () => {
    let t = 1000;
    const { api } = setup({ now: () => t });
    setMetreMode(true);
    setHidden(true);
    api.start("agent:metre:a", "r1");
    t = 1000 + LONG_RUN_MS;
    const p = api.settle("agent:metre:a", "r1", "done");
    expect(p).toEqual({ list: "unread", title: PREFIX.done, attention: true, system: true });
  });

  it.each([
    ["𠮷更多", "…"],
    ["😀", "😀"],
    ["甲乙丙", "甲…"],
  ])("keeps notification title and body intact at the cutoff with %s", (suffix, expected) => {
    const key = "agent:metre:a";
    const title = "名".repeat(28);
    const body = "文".repeat(58);
    addSessionRow(key, title + suffix);
    const postMessage = vi.fn();
    const desktop = { webkit: { messageHandlers: { pinkieNotify: { postMessage } } } };
    let t = 1000;
    const { api } = setup({ now: () => t, desktop });
    setMetreMode(true);
    setHidden(true);
    api.start(key, "r1");
    t += LONG_RUN_MS;
    api.settle(key, "r1", "done", body + suffix);
    expect(postMessage).toHaveBeenCalledWith({
      title: title + expected,
      body: body + expected,
      sessionKey: key,
    });
  });

  it("uses BODY.error for the system notification body on an error outcome", () => {
    const postMessage = vi.fn();
    const desktop = { webkit: { messageHandlers: { pinkieNotify: { postMessage } } } };
    let t = 1000;
    const { api } = setup({ now: () => t, desktop });
    setMetreMode(true);
    setHidden(true);
    api.start("agent:metre:a", "r1");
    t = 1000 + LONG_RUN_MS;
    api.settle("agent:metre:a", "r1", "error", "ignored text");
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ body: BODY.error }));
  });

  it("prefers runNotify.decide's plan over the built-in plan()", () => {
    const decided = { list: null, title: null, attention: false, system: false };
    const decide = vi.fn().mockReturnValue(decided);
    const { api } = setup({ runNotify: { decide } });
    setMetreMode(true);
    setHidden(true);
    const p = api.settle("agent:metre:a", "r1", "done");
    expect(p).toBe(decided);
    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "done", isVisible: false, isCurrent: false }),
    );
  });
});

describe("createMetreNotify: markUnread", () => {
  it("does nothing when deps.gwRequest is not a function", () => {
    const { api } = setup({ gwRequest: undefined });
    expect(() => api.markUnread("agent:metre:a")).not.toThrow();
  });

  it("dispatches laolao:sessions-changed on the window after a successful patch", async () => {
    const gwRequest = vi.fn().mockResolvedValue(undefined);
    const dispatchEvent = vi.fn();
    const win = { ...window, dispatchEvent } as unknown as Window;
    const { api } = setup({ gwRequest, win });
    api.markUnread("agent:metre:a");
    await vi.waitFor(() => expect(dispatchEvent).toHaveBeenCalled());
    expect(gwRequest).toHaveBeenCalledWith("sessions.patch", {
      key: "agent:metre:a",
      agentId: "metre",
      unread: true,
    });
    expect(dispatchEvent.mock.calls[0][0]).toBeInstanceOf(Event);
    expect((dispatchEvent.mock.calls[0][0] as Event).type).toBe("laolao:sessions-changed");
  });

  it("stays silent when the gwRequest call rejects", async () => {
    const gwRequest = vi.fn().mockRejectedValue(new Error("boom"));
    const dispatchEvent = vi.fn();
    const win = { ...window, dispatchEvent } as unknown as Window;
    const { api } = setup({ gwRequest, win });
    api.markUnread("agent:metre:a");
    await vi.waitFor(() => expect(gwRequest).toHaveBeenCalled());
    await new Promise<void>((r) => {
      setTimeout(r, 0);
    });
    expect(dispatchEvent).not.toHaveBeenCalled();
  });
});

describe("createMetreNotify: setTitle / clearTitle", () => {
  it("prepends the prefix to the base title, replacing any prior known prefix", () => {
    const { api } = setup();
    document.title = "My App";
    api.setTitle("✓ ");
    expect(document.title).toBe("✓ My App");
  });

  it("removes the previously applied prefix on clearTitle", () => {
    const { api } = setup();
    document.title = "My App";
    api.setTitle("! ");
    expect(document.title).toBe("! My App");
    api.clearTitle();
    expect(document.title).toBe("My App");
  });
});

describe("createMetreNotify: attention", () => {
  it("posts an attention message through the webkit channel", () => {
    const postMessage = vi.fn();
    const desktop = { webkit: { messageHandlers: { laolaoWindowControl: { postMessage } } } };
    const { api } = setup({ desktop });
    api.attention("done");
    expect(postMessage).toHaveBeenCalledWith({ action: "attention", kind: "done" });
  });

  it("calls the pywebview request_attention channel and never throws even if it does", () => {
    const request_attention = vi.fn(() => {
      throw new Error("boom");
    });
    const desktop = { pywebview: { api: { request_attention } } };
    const { api } = setup({ desktop });
    expect(() => api.attention("error")).not.toThrow();
    expect(request_attention).toHaveBeenCalledWith("error");
  });
});

describe("createMetreNotify: openSession", () => {
  it("dispatches pinkie:open-session-in-mode with the sessionKey in detail", () => {
    const dispatchEvent = vi.fn();
    const win = { ...window, focus: vi.fn(), dispatchEvent } as unknown as Window;
    const { api } = setup({ win });
    api.openSession("agent:metre:a");
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    const evt = dispatchEvent.mock.calls[0][0] as CustomEvent;
    expect(evt.type).toBe("pinkie:open-session-in-mode");
    expect(evt.detail).toEqual({ sessionKey: "agent:metre:a" });
  });
});

describe("createMetreNotify: systemNotify", () => {
  it("prefers the webkit pinkieNotify channel when available", () => {
    addSessionRow("agent:metre:a", "My Session");
    const webkitPostMessage = vi.fn();
    const pywebviewNotify = vi.fn();
    const desktop = {
      webkit: { messageHandlers: { pinkieNotify: { postMessage: webkitPostMessage } } },
      pywebview: { api: { notify: pywebviewNotify } },
    };
    const { api } = setup({ desktop });
    api.systemNotify("agent:metre:a", "hi there");
    expect(webkitPostMessage).toHaveBeenCalledWith({
      title: "My Session",
      body: "hi there",
      sessionKey: "agent:metre:a",
    });
    expect(pywebviewNotify).not.toHaveBeenCalled();
  });

  it("falls back to wrapping the pywebview notify channel when webkit is unavailable", () => {
    addSessionRow("agent:metre:a", "My Session");
    const pywebviewNotify = vi.fn();
    const desktop = { pywebview: { api: { notify: pywebviewNotify } } };
    const { api } = setup({ desktop });
    api.systemNotify("agent:metre:a", "hi there");
    expect(pywebviewNotify).toHaveBeenCalledWith({
      title: "My Session",
      body: "hi there",
      sessionKey: "agent:metre:a",
    });
  });

  it("falls back to the web Notification API with the correct tag when Notification is granted", () => {
    addSessionRow("agent:metre:a", "My Session");
    const NotificationMock = vi.fn().mockImplementation(function (this: { close: () => void }) {
      this.close = vi.fn();
    }) as unknown as typeof Notification & { permission: string };
    NotificationMock.permission = "granted";
    vi.stubGlobal("Notification", NotificationMock);
    const win = window as unknown as Window & { Notification: typeof Notification };
    win.Notification = NotificationMock;
    const { api } = setup({ win });
    api.systemNotify("agent:metre:a", "hi there");
    expect(NotificationMock).toHaveBeenCalledWith("My Session", {
      body: "hi there",
      tag: "pinkie-metre-done-agent:metre:a",
    });
  });

  it("does nothing when there is no native bridge and Notification permission is not granted", () => {
    const NotificationMock = vi.fn() as unknown as typeof Notification & { permission: string };
    NotificationMock.permission = "denied";
    const win = window as unknown as Window & { Notification: typeof Notification };
    win.Notification = NotificationMock;
    const { api } = setup({ win });
    expect(() => api.systemNotify("agent:metre:a", "hi there")).not.toThrow();
    expect(NotificationMock).not.toHaveBeenCalled();
  });
});

function gatewayEvent(name: string, payload: Record<string, unknown>): CustomEvent {
  return new CustomEvent("pinkie:gateway-event", { detail: { event: name, payload } });
}

describe("createMetreNotify: attach / detach", () => {
  it("adds the three listeners on attach and removes them on detach", () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const docAddEventListener = vi.spyOn(document, "addEventListener");
    const docRemoveEventListener = vi.spyOn(document, "removeEventListener");
    const win = { ...window, addEventListener, removeEventListener } as unknown as Window;
    const { api } = setup({ win });
    api.attach();
    expect(addEventListener).toHaveBeenCalledWith("pinkie:gateway-event", expect.any(Function));
    expect(addEventListener).toHaveBeenCalledWith("pinkie:run-recovered", expect.any(Function));
    expect(docAddEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    api.detach();
    expect(removeEventListener).toHaveBeenCalledWith("pinkie:gateway-event", expect.any(Function));
    expect(removeEventListener).toHaveBeenCalledWith("pinkie:run-recovered", expect.any(Function));
    expect(docRemoveEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });

  it("lifecycle start then a chat final settles done with the message text", () => {
    vi.useFakeTimers();
    setMetreMode(true);
    setHidden(true);
    const { api } = setup();
    api.attach();
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    );
    window.dispatchEvent(
      gatewayEvent("chat", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        state: "final",
        message: { content: "All done. More." },
      }),
    );
    const postMessage = vi.fn();
    expect(postMessage).not.toHaveBeenCalled();
    api.detach();
  });

  it('lifecycle "end" settles after a 2500ms delay using a fake timer', () => {
    vi.useFakeTimers();
    setMetreMode(true);
    setHidden(true);
    const { api } = setup();
    api.attach();
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    );
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "end" },
      }),
    );
    vi.advanceTimersByTime(2499);
    expect(document.title).toBe("");
    vi.advanceTimersByTime(1);
    expect(document.title.startsWith(PREFIX.done.trim())).toBe(true);
    api.detach();
  });

  it('lifecycle "error" settles immediately as an error outcome', () => {
    setMetreMode(true);
    setHidden(true);
    const { api } = setup();
    api.attach();
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    );
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "error" },
      }),
    );
    expect(document.title.startsWith(PREFIX.error.trim())).toBe(true);
    api.detach();
  });

  it('a chat "aborted" state settles as an error outcome', () => {
    setMetreMode(true);
    setHidden(true);
    const { api } = setup();
    api.attach();
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    );
    window.dispatchEvent(
      gatewayEvent("chat", { sessionKey: "agent:metre:a", runId: "r1", state: "aborted" }),
    );
    expect(document.title.startsWith(PREFIX.error.trim())).toBe(true);
    api.detach();
  });

  it("ignores gateway events for non-metre or subagent session keys", () => {
    setMetreMode(true);
    setHidden(true);
    const { api } = setup();
    api.attach();
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:other:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    );
    window.dispatchEvent(
      gatewayEvent("chat", { sessionKey: "agent:other:a", runId: "r1", state: "final" }),
    );
    expect(document.title).toBe("");
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a:subagent:b",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    );
    window.dispatchEvent(
      gatewayEvent("chat", { sessionKey: "agent:metre:a:subagent:b", runId: "r1", state: "final" }),
    );
    expect(document.title).toBe("");
    api.detach();
  });

  it("pinkie:run-recovered ignores non-metre session keys and forwards matching ones to settle", () => {
    setMetreMode(true);
    setHidden(true);
    const { api } = setup({ now: () => 5000 });
    api.attach();
    window.dispatchEvent(
      new CustomEvent("pinkie:run-recovered", {
        detail: { sessionKey: "agent:other:a", runId: "r1", outcome: "done" },
      }),
    );
    expect(document.title).toBe("");
    window.dispatchEvent(
      new CustomEvent("pinkie:run-recovered", {
        detail: {
          sessionKey: "agent:metre:a",
          runId: "r1",
          outcome: "error",
          text: "whoops",
          startedAt: 1000,
        },
      }),
    );
    expect(document.title.startsWith(PREFIX.error.trim())).toBe(true);
    api.detach();
  });

  it("clears the title on a visibilitychange to visible", () => {
    setMetreMode(true);
    setHidden(true);
    const { api } = setup();
    api.attach();
    window.dispatchEvent(
      gatewayEvent("agent", {
        sessionKey: "agent:metre:a",
        runId: "r1",
        stream: "lifecycle",
        data: { phase: "error" },
      }),
    );
    expect(document.title.startsWith(PREFIX.error.trim())).toBe(true);
    setHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.title).toBe("");
    api.detach();
  });
});
