/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readAnchor,
  resetSessionViewMemory,
  SessionViewKeeper,
  type SessionViewState,
} from "./session-view-memory.ts";

const ROW = 200;
const VIEW = 400;

// jsdom has no layout: each message is a 200px row inside a 400px thread.
function renderThread(pane: HTMLElement, ids: string[]) {
  pane.innerHTML = '<div class="chat-thread"><div class="chat-thread-inner"></div></div>';
  const thread = pane.querySelector<HTMLElement>(".chat-thread")!;
  let top = 0;
  const height = () => Math.max(ids.length * ROW, VIEW);
  Object.defineProperties(thread, {
    clientHeight: { get: () => VIEW },
    scrollHeight: { get: height },
    scrollTop: {
      get: () => top,
      set: (next: number) => {
        top = Math.max(0, Math.min(next, height() - VIEW));
      },
    },
  });
  thread.getBoundingClientRect = () => ({ top: 0, bottom: VIEW, height: VIEW }) as DOMRect;
  ids.forEach((id, index) => {
    const group = document.createElement("div");
    group.className = "chat-group";
    const bubble = document.createElement("div");
    bubble.dataset.messageId = id;
    const rect = () =>
      ({
        top: index * ROW - top,
        bottom: index * ROW - top + ROW,
        height: ROW,
      }) as DOMRect;
    group.getBoundingClientRect = rect;
    bubble.getBoundingClientRect = rect;
    group.append(bubble);
    thread.firstElementChild!.append(group);
  });
  return thread;
}

const ids = (session: string, count = 10) =>
  Array.from({ length: count }, (_, i) => `msg:${session}${i}`);
const messages = (session: string, count = 10) =>
  Array.from({ length: count }, (_, i) => ({ id: `${session}${i}`, role: "assistant" }));

function makeState(sessionKey: string): SessionViewState {
  return {
    sessionKey,
    settings: { gatewayUrl: "ws://test", chatAutoScroll: "near-bottom" },
    chatLoading: false,
    chatMessages: messages(sessionKey),
    chatAttachments: [],
    chatReplyTarget: null,
    chatHasAutoScrolled: false,
    chatUserNearBottom: true,
    chatFollowLocked: false,
    chatNewMessagesBelow: false,
    chatLastScrollTop: 0,
    chatIsProgrammaticScroll: false,
    chatProgrammaticScrollTarget: 0,
    requestUpdate: vi.fn(),
  } as unknown as SessionViewState;
}

let pane: HTMLElement;
let state: SessionViewState;
let keeper: SessionViewKeeper;

/** What the pane does: capture, reset the state, restore, load history, render. */
function open(sessionKey: string, count = 10) {
  keeper.leave();
  Object.assign(state, makeState(sessionKey), { chatMessages: [] });
  keeper.enter();
  state.chatLoading = true;
  const thread = renderThread(pane, ids(sessionKey, count));
  keeper.rendered();
  state.chatMessages = messages(sessionKey, count) as never;
  state.chatLoading = false;
  keeper.rendered();
  vi.advanceTimersByTime(300);
  return thread;
}

describe("session view memory", () => {
  let thread: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    resetSessionViewMemory();
    pane = document.createElement("div");
    document.body.append(pane);
    state = makeState("a");
    keeper = new SessionViewKeeper(
      pane,
      () => "single",
      () => state,
    );
    keeper.connect();
    thread = renderThread(pane, ids("a"));
    keeper.rendered();
  });
  afterEach(() => {
    keeper.disconnect();
    pane.remove();
    vi.useRealTimers();
  });

  it("does not schedule a layout read for a confirmed bottom follow; a manual scroll still wins", () => {
    const timer = vi.spyOn(globalThis, "setTimeout");
    try {
      state.chatIsProgrammaticScroll = true;
      thread.scrollTop = 10 * ROW - VIEW;
      thread.dispatchEvent(new Event("scroll"));
      expect(timer).not.toHaveBeenCalled();
      // Reader moved before the next frame cleared the programmatic flag.
      thread.scrollTop = 550;
      thread.dispatchEvent(new Event("scroll"));
      expect(timer).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(200);
      keeper.disconnect();
      keeper.connect();
      keeper.enter();
      const back = renderThread(pane, ids("a"));
      keeper.rendered();
      expect(back.scrollTop).toBe(550);
    } finally {
      timer.mockRestore();
    }
  });

  it("does not measure an empty loading shell, but follows the first real rows", () => {
    keeper.leave();
    Object.assign(state, makeState("b"), { chatMessages: [], chatLoading: true });
    keeper.enter();
    const empty = document.createElement("div");
    empty.className = "chat-thread";
    pane.replaceChildren(empty);
    const read = vi.fn(() => VIEW);
    Object.defineProperty(empty, "scrollHeight", { get: read });
    keeper.rendered();
    expect(read).not.toHaveBeenCalled();
    state.chatMessages = messages("b");
    state.chatLoading = false;
    const loaded = renderThread(pane, ids("b"));
    keeper.rendered();
    expect(loaded.scrollTop).toBe(10 * ROW - VIEW);
  });

  it("comes back to the message that was being read", () => {
    thread.scrollTop = 550;
    const child = open("b");
    expect(child.scrollTop).toBe(10 * ROW - VIEW);
    const back = open("a");
    expect(back.scrollTop).toBe(550);
    expect(state.chatFollowLocked).toBe(true);
    expect(state.chatUserNearBottom).toBe(false);
    expect(state.chatNewMessagesBelow).toBe(false);
  });

  it("says so when messages arrived while the reader was away", () => {
    thread.scrollTop = 550;
    open("b");
    const back = open("a", 12);
    expect(back.scrollTop).toBe(550);
    expect(state.chatNewMessagesBelow).toBe(true);
  });

  it("keeps following the bottom for a reader who was at the bottom", () => {
    thread.scrollTop = 10 * ROW - VIEW;
    open("b");
    const back = open("a", 12);
    expect(back.scrollTop).toBe(12 * ROW - VIEW);
    expect(state.chatFollowLocked).toBe(false);
  });

  it("follows the bottom when the remembered message is gone", () => {
    thread.scrollTop = 550;
    open("b");
    keeper.leave();
    Object.assign(state, makeState("a"), { chatMessages: [] });
    keeper.enter();
    state.chatLoading = true;
    const back = renderThread(pane, ids("z"));
    keeper.rendered();
    state.chatMessages = messages("z") as never;
    state.chatLoading = false;
    keeper.rendered();
    vi.advanceTimersByTime(300);
    expect(back.scrollTop).toBe(10 * ROW - VIEW);
    expect(state.chatFollowLocked).toBe(false);
  });

  it("stops placing a reader who takes over", () => {
    thread.scrollTop = 550;
    open("b");
    keeper.leave();
    Object.assign(state, makeState("a"), { chatMessages: [] });
    keeper.enter();
    state.chatLoading = true;
    const back = renderThread(pane, ids("a"));
    keeper.rendered();
    back.dispatchEvent(new Event("wheel", { bubbles: true }));
    back.scrollTop = 100;
    keeper.rendered();
    expect(back.scrollTop).toBe(100);
  });

  it("leaves a jump to a message where it landed", () => {
    thread.scrollTop = 550;
    open("b");
    keeper.leave();
    Object.assign(state, makeState("a"), { chatMessages: [] });
    keeper.enter();
    state.chatLoading = true;
    const back = renderThread(pane, ids("a"));
    keeper.rendered();
    back.scrollTop = 1200;
    state.chatLoading = false;
    keeper.rendered();
    vi.advanceTimersByTime(300);
    expect(back.scrollTop).toBe(1200);
  });

  it("gives unsent attachments and the quoted reply back to their session only", () => {
    const attachment = { id: "att", mimeType: "image/png" };
    const reply = { messageId: "a1", text: "引用" };
    state.chatAttachments = [attachment] as never;
    state.chatReplyTarget = reply as never;
    open("b");
    expect(state.chatAttachments).toEqual([]);
    expect(state.chatReplyTarget).toBeNull();
    open("a");
    expect(state.chatAttachments).toEqual([attachment]);
    expect(state.chatReplyTarget).toEqual(reply);
  });

  it("restores after the pane was torn down for another page", () => {
    thread.scrollTop = 550;
    thread.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(200);
    keeper.disconnect();
    pane.remove();

    pane = document.createElement("div");
    document.body.append(pane);
    state = makeState("a");
    state.chatMessages = [] as never;
    keeper = new SessionViewKeeper(
      pane,
      () => "single",
      () => state,
    );
    keeper.connect();
    keeper.enter();
    expect(state.chatMessages).toHaveLength(10);
    const back = renderThread(pane, ids("a"));
    keeper.rendered();
    expect(back.scrollTop).toBe(550);
  });

  it("reads no position from a thread that is not laid out", () => {
    expect(readAnchor(document.createElement("div"))).toBeUndefined();
  });
});
