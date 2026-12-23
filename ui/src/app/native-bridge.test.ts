import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleChatDraftChange as applyDraftChange,
  navigateChatInputHistory,
  type ChatInputHistoryState,
} from "../pages/chat/input-history.ts";
import { createNativeChatDrafts } from "./native-bridge.ts";

type FakeBridge = {
  postMessage: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  listeners: ((event: MessageEvent) => void)[];
  posted: unknown[];
};

function makeBridge(): FakeBridge {
  const listeners: ((event: MessageEvent) => void)[] = [];
  const posted: unknown[] = [];
  const bridge: FakeBridge = {
    posted,
    listeners,
    postMessage: vi.fn((message: unknown) => posted.push(message)),
    addEventListener: vi.fn((_type: string, listener: (event: MessageEvent) => void) => {
      listeners.push(listener);
    }),
    removeEventListener: vi.fn((_type: string, listener: (event: MessageEvent) => void) => {
      const index = listeners.indexOf(listener);
      if (index !== -1) {
        listeners.splice(index, 1);
      }
    }),
  };
  vi.stubGlobal("chrome", { webview: bridge });
  return bridge;
}

function dispatch(bridge: FakeBridge, data: unknown) {
  for (const listener of bridge.listeners) {
    listener({ data } as MessageEvent);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("native chat drafts", () => {
  it("registers the listener before the ready handshake", () => {
    const callOrder: string[] = [];
    vi.stubGlobal("chrome", {
      webview: {
        postMessage: vi.fn(() => callOrder.push("post")),
        addEventListener: vi.fn(() => callOrder.push("listen")),
        removeEventListener: vi.fn(),
      },
    });

    createNativeChatDrafts();

    expect(callOrder).toEqual(["listen", "post"]);
  });

  it("delivers drafts and ignores invalid messages", () => {
    const bridge = makeBridge();
    const drafts = createNativeChatDrafts();
    const listener = vi.fn();
    drafts.subscribe(listener);

    dispatch(bridge, { type: "draft-text", payload: { text: "hello from native" } });
    dispatch(bridge, { type: "draft-text" });
    dispatch(bridge, { type: "draft-text", payload: { text: 42 } });
    dispatch(bridge, { type: "unknown" });
    dispatch(bridge, null);

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith("hello from native");
  });

  it("removes the native listener and stops delivery on dispose", () => {
    const bridge = makeBridge();
    const drafts = createNativeChatDrafts();
    const listener = vi.fn();
    drafts.subscribe(listener);

    drafts.dispose();
    dispatch(bridge, { type: "draft-text", payload: { text: "after cleanup" } });

    expect(bridge.listeners).toHaveLength(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it("ignores a callback queued before disposal and keeps disposal idempotent", () => {
    const bridge = makeBridge();
    const drafts = createNativeChatDrafts();
    const callback = bridge.listeners[0];
    const listener = vi.fn();
    drafts.subscribe(listener);
    drafts.dispose();
    drafts.dispose();
    drafts.subscribe(listener);
    callback({ data: { type: "draft-text", payload: { text: "stale" } } } as MessageEvent);
    expect(listener).not.toHaveBeenCalled();
    expect(bridge.removeEventListener).toHaveBeenCalledOnce();
  });

  it("ignores old-context native drafts after the bridge is replaced", () => {
    const old = makeBridge();
    const before = createNativeChatDrafts();
    const listener = vi.fn();
    before.subscribe(listener);
    const fresh = makeBridge();
    const after = createNativeChatDrafts();
    const current = vi.fn();
    after.subscribe(current);
    dispatch(old, { type: "draft-text", payload: { text: "old" } });
    dispatch(fresh, { type: "draft-text", payload: { text: "current" } });
    expect(listener).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledExactlyOnceWith("current");
    expect(old.posted).toEqual([{ type: "ready" }]);
    expect(fresh.posted).toEqual([{ type: "ready" }]);
    before.dispose();
    after.dispose();
  });

  it("applies native drafts through the real Chat draft owner", () => {
    const bridge = makeBridge();
    const state: ChatInputHistoryState = {
      sessionKey: "s1",
      chatLoading: false,
      chatMessage: "",
      chatMessages: [],
      chatLocalInputHistoryBySession: { s1: [{ text: "previous input", ts: 1 }] },
      chatInputHistorySessionKey: null,
      chatInputHistoryItems: null,
      chatInputHistoryIndex: -1,
      chatDraftBeforeHistory: null,
    };
    navigateChatInputHistory(state, "up");
    const drafts = createNativeChatDrafts();
    drafts.subscribe((text) => applyDraftChange(state, text));

    dispatch(bridge, { type: "draft-text", payload: { text: "native injection" } });

    expect(state.chatMessage).toBe("native injection");
    expect(state.chatInputHistoryIndex).toBe(-1);
    expect(state.chatInputHistoryItems).toBeNull();
    expect(state.chatInputHistorySessionKey).toBeNull();
  });
});
