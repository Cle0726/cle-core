// 切走又切回来（进子会话再返回、去设置页再回来）时停在离开的地方：
// 阅读位置、还没发出去的附件和引用回复、上次看到的消息。只记在本页内存里。
import { normalizeMessageKey } from "../../lib/perf-keys.ts";
import type { ChatPageHost } from "./chat-state.ts";

export type ReadingAnchor = { key: string; offset: number };

export type SessionViewState = Pick<
  ChatPageHost,
  | "sessionKey"
  | "settings"
  | "chatLoading"
  | "chatMessages"
  | "chatAttachments"
  | "chatReplyTarget"
  | "chatHasAutoScrolled"
  | "chatUserNearBottom"
  | "chatFollowLocked"
  | "chatNewMessagesBelow"
  | "chatLastScrollTop"
  | "chatIsProgrammaticScroll"
  | "chatProgrammaticScrollTarget"
  | "chatPlacingReader"
  | "requestUpdate"
>;

type Saved = {
  /** null: the reader was following the bottom. */
  anchor: ReadingAnchor | null;
  tail: string;
  attachments: SessionViewState["chatAttachments"];
  replyTarget: SessionViewState["chatReplyTarget"];
};

type Pending = {
  key: string;
  anchor: ReadingAnchor | null;
  tail: string;
  /** The rows on hand before history answered. */
  cached: SessionViewState["chatMessages"];
  sawLoading: boolean;
  /** The reader, or a jump to a message, moved the thread: stop placing. */
  taken: boolean;
  /** Where the last pass left the thread. */
  left?: { top: number; height: number };
  timer: ReturnType<typeof setTimeout> | undefined;
};

const MAX_VIEWS = 50;
// Messages can be large (inline images), so only the panes torn down last keep them.
const MAX_HANDOFFS = 4;
const BOTTOM_SLACK = 32;
const SETTLE_MS = 240;
const LOAD_TIMEOUT_MS = 10_000;
const FADE_MS = 140;
const SCROLL_SAVE_MS = 120;
const INTENT_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];

const views = new Map<string, Saved>();
const handoffs = new Map<string, unknown[]>();

function remember<T>(map: Map<string, T>, key: string, value: T, limit: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) {
      return;
    }
    map.delete(oldest);
  }
}

export function resetSessionViewMemory(): void {
  views.clear();
  handoffs.clear();
}

function keyOf(node: Element): string {
  return normalizeMessageKey({ nested: node.getAttribute("data-message-id") });
}

function tailOf(messages: readonly unknown[]): string {
  const last = messages.at(-1) as
    | { id?: unknown; messageId?: unknown; timestamp?: unknown; role?: unknown }
    | undefined;
  return last ? String(last.id ?? last.messageId ?? `${last.role}:${last.timestamp}`) : "";
}

/** undefined: cannot tell (not laid out); null: following the bottom. */
export function readAnchor(thread: HTMLElement): ReadingAnchor | null | undefined {
  if (!thread.clientHeight) {
    return undefined;
  }
  if (thread.scrollHeight - thread.clientHeight - thread.scrollTop <= BOTTOM_SLACK) {
    return null;
  }
  const top = thread.getBoundingClientRect().top;
  for (const group of thread.querySelectorAll<HTMLElement>(".chat-group")) {
    // Only rows that reach the viewport are measured inside: parked rows have no real geometry.
    if (group.getBoundingClientRect().bottom <= top) {
      continue;
    }
    for (const bubble of group.querySelectorAll<HTMLElement>("[data-message-id]")) {
      const rect = bubble.getBoundingClientRect();
      if (rect.height && rect.bottom > top) {
        return { key: keyOf(bubble), offset: rect.top - top };
      }
    }
  }
  return undefined;
}

/** Moves the thread without the chat reading it as the person scrolling. */
function moveTo(state: SessionViewState, thread: HTMLElement, wanted: number): void {
  const top = Math.max(0, Math.min(wanted, thread.scrollHeight - thread.clientHeight));
  state.chatLastScrollTop = top;
  if (Math.abs(thread.scrollTop - top) < 1) {
    return;
  }
  state.chatProgrammaticScrollTarget = top + thread.clientHeight;
  state.chatIsProgrammaticScroll = true;
  thread.scrollTop = top;
  requestAnimationFrame(() => {
    state.chatIsProgrammaticScroll = false;
  });
}

export function placeAnchor(
  state: SessionViewState,
  thread: HTMLElement,
  anchor: ReadingAnchor,
): boolean {
  for (const bubble of thread.querySelectorAll<HTMLElement>(".chat-group [data-message-id]")) {
    if (keyOf(bubble) !== anchor.key) {
      continue;
    }
    // A parked row only knows its own box; the next pass lands on the bubble exactly.
    const own = bubble.getBoundingClientRect().height ? bubble : bubble.closest(".chat-group");
    const node = own ?? bubble;
    const delta = node.getBoundingClientRect().top - thread.getBoundingClientRect().top;
    moveTo(state, thread, thread.scrollTop + delta - anchor.offset);
    return true;
  }
  return false;
}

export class SessionViewKeeper {
  /** The session whose rows are in the DOM right now. */
  private shown = "";
  private pending: Pending | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private fade = false;
  private listening = false;

  constructor(
    private readonly pane: HTMLElement,
    private readonly paneId: () => string,
    private readonly state: () => SessionViewState | undefined,
  ) {}

  connect(): void {
    if (this.listening) {
      return;
    }
    this.listening = true;
    this.pane.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
    for (const type of INTENT_EVENTS) {
      this.pane.addEventListener(type, this.onIntent, { capture: true, passive: true });
    }
  }

  /** The pane is going away (another page): its DOM is already detached. */
  disconnect(): void {
    const state = this.state();
    if (state && state.sessionKey === this.shown) {
      this.stash(state);
      remember(
        handoffs,
        this.viewKey(state),
        state.chatMessages.slice(-100) as unknown[],
        MAX_HANDOFFS,
      );
    }
    this.cancel();
    clearTimeout(this.saveTimer);
    this.shown = "";
    this.listening = false;
    this.pane.removeEventListener("scroll", this.onScroll, { capture: true });
    for (const type of INTENT_EVENTS) {
      this.pane.removeEventListener(type, this.onIntent, { capture: true });
    }
  }

  /** Call before the state moves to another session, while the DOM still shows this one. */
  leave(): void {
    const state = this.state();
    if (!state || state.sessionKey !== this.shown) {
      return;
    }
    // While still restoring, the remembered place is better than a half-placed one.
    if (!this.pending || this.pending.taken) {
      this.saveAnchor(state);
    }
    this.stash(state);
    this.cancel();
    clearTimeout(this.saveTimer);
    this.fade = true;
  }

  /** Call once the state has been reset to the session being opened. */
  enter(): void {
    const state = this.state();
    if (!state) {
      return;
    }
    this.cancel();
    const key = this.viewKey(state);
    const saved = views.get(key);
    const handoff = handoffs.get(key);
    if (handoff && !state.chatMessages.length) {
      state.chatMessages = handoff;
    }
    handoffs.delete(key);
    if (saved?.attachments.length && !state.chatAttachments.length) {
      state.chatAttachments = saved.attachments;
    }
    if (saved?.replyTarget && !state.chatReplyTarget) {
      state.chatReplyTarget = saved.replyTarget;
    }
    // "Always follow" is an explicit choice: it beats a remembered place.
    const anchor = state.settings?.chatAutoScroll === "always" ? null : (saved?.anchor ?? null);
    state.chatPlacingReader = anchor !== null;
    if (anchor) {
      state.chatHasAutoScrolled = true;
      state.chatFollowLocked = true;
      state.chatUserNearBottom = false;
    }
    this.pending = {
      key: state.sessionKey,
      anchor,
      tail: saved?.tail ?? "",
      cached: state.chatMessages,
      sawLoading: false,
      taken: false,
      timer: setTimeout(() => this.settle(), LOAD_TIMEOUT_MS),
    };
  }

  /** Call after every render: places the reader before the frame is painted. */
  rendered(): void {
    const state = this.state();
    if (!state) {
      return;
    }
    this.shown = state.sessionKey;
    const thread = this.thread();
    if (!thread) {
      return;
    }
    if (this.fade) {
      this.fade = false;
      this.fadeIn(thread);
    }
    const pending = this.pending;
    if (!pending || pending.key !== state.sessionKey) {
      return;
    }
    // A route can render an empty skeleton several times before its cached
    // tail arrives. There is nothing to position until the first actual row.
    if (state.chatLoading && !state.chatMessages.length && !thread.querySelector(".chat-group")) {
      pending.sawLoading = true;
      return;
    }
    this.place(state, thread, pending);
    // Nothing remembered: one pass to the bottom is all, so a jump to a search hit stays put.
    if (!pending.anchor) {
      if (state.chatMessages.length) {
        this.cancel();
      }
      return;
    }
    if (state.chatLoading) {
      pending.sawLoading = true;
      return;
    }
    if (pending.sawLoading || state.chatMessages !== pending.cached) {
      pending.sawLoading = false;
      pending.cached = state.chatMessages;
      clearTimeout(pending.timer);
      // History is in; give cards and late rows one beat before letting go.
      pending.timer = setTimeout(() => this.settle(), SETTLE_MS);
    }
  }

  private place(state: SessionViewState, thread: HTMLElement, pending: Pending): boolean {
    const left = pending.left;
    // Same rows, different position: something else moved the thread on purpose.
    if (left && thread.scrollHeight === left.height && Math.abs(thread.scrollTop - left.top) > 2) {
      pending.taken = true;
    }
    if (pending.taken) {
      return true;
    }
    const found = pending.anchor !== null && placeAnchor(state, thread, pending.anchor);
    if (!found) {
      moveTo(state, thread, thread.scrollHeight);
    }
    pending.left = { top: thread.scrollTop, height: thread.scrollHeight };
    return found;
  }

  private settle(): void {
    const pending = this.pending;
    const state = this.state();
    const thread = this.thread();
    this.cancel();
    if (!pending || !state || !thread || pending.key !== state.sessionKey) {
      return;
    }
    const placed = this.place(state, thread, pending);
    if (!pending.anchor) {
      return;
    }
    if (placed) {
      const tail = tailOf(state.chatMessages);
      const below = thread.scrollHeight - thread.clientHeight - thread.scrollTop > BOTTOM_SLACK;
      state.chatNewMessagesBelow = below && pending.tail !== "" && tail !== pending.tail;
    } else {
      // The message is gone (reset, compaction): follow the bottom like a fresh open.
      const saved = views.get(this.viewKey(state));
      if (saved) {
        saved.anchor = null;
      }
      state.chatFollowLocked = false;
      state.chatUserNearBottom = true;
      state.chatNewMessagesBelow = false;
    }
    state.requestUpdate?.();
  }

  private cancel(): void {
    clearTimeout(this.pending?.timer);
    this.pending = null;
    const state = this.state();
    if (state) {
      state.chatPlacingReader = false;
    }
  }

  private viewKey(state: SessionViewState): string {
    return `${state.settings?.gatewayUrl ?? ""}\n${this.paneId()}\n${state.sessionKey}`;
  }

  private thread(): HTMLElement | null {
    return this.pane.querySelector<HTMLElement>(".chat-thread");
  }

  private stash(state: SessionViewState): void {
    const key = this.viewKey(state);
    remember(
      views,
      key,
      {
        anchor: views.get(key)?.anchor ?? null,
        tail: tailOf(state.chatMessages),
        attachments: [...state.chatAttachments],
        replyTarget: state.chatReplyTarget,
      },
      MAX_VIEWS,
    );
  }

  private saveAnchor(state: SessionViewState): void {
    const thread = this.thread();
    const anchor = thread ? readAnchor(thread) : undefined;
    if (anchor === undefined) {
      return;
    }
    const key = this.viewKey(state);
    const saved = views.get(key);
    remember(
      views,
      key,
      { tail: "", attachments: [], replyTarget: null, ...saved, anchor },
      MAX_VIEWS,
    );
  }

  private fadeIn(thread: HTMLElement): void {
    const inner = thread.querySelector<HTMLElement>(".chat-thread-inner");
    if (!inner?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    inner.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease-out" });
  }

  private readonly onScroll = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (!target?.classList?.contains("chat-thread")) {
      return;
    }
    clearTimeout(this.saveTimer);
    // The scroll handler already needs this frame's geometry. A confirmed
    // auto-follow has no reading anchor to find 120 ms later, when fresh
    // command output may have invalidated the whole thread's layout.
    const current = this.state();
    if (
      current?.chatIsProgrammaticScroll &&
      !current.chatFollowLocked &&
      current.sessionKey === this.shown &&
      (!this.pending || this.pending.taken) &&
      target === this.thread() &&
      (target.dataset?.pinkieProgrammaticScroll === "1" ||
        (target.clientHeight > 0 &&
          target.scrollHeight - target.clientHeight - target.scrollTop <= BOTTOM_SLACK))
    ) {
      const saved = views.get(this.viewKey(current));
      if (saved) {
        saved.anchor = null;
      }
      return;
    }
    // Saved as the reader goes: leaving for another page detaches the DOM before we hear of it.
    this.saveTimer = setTimeout(() => {
      const state = this.state();
      if (state && (!this.pending || this.pending.taken) && state.sessionKey === this.shown) {
        this.saveAnchor(state);
      }
    }, SCROLL_SAVE_MS);
  };

  // Scrolling, clicking or typing: the reader is here now, stop placing them.
  private readonly onIntent = (): void => {
    if (this.pending && this.pending.key === this.shown) {
      this.pending.taken = true;
    }
  };
}
