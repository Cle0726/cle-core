// Chat-owned message thread presentation and thread-local interaction state.
import { html, nothing, type TemplateResult } from "lit";
import { guard } from "lit/directives/guard.js";
import { ref } from "lit/directives/ref.js";
import { repeat } from "lit/directives/repeat.js";
import type { ModelCatalogEntry, SessionsListResult } from "../../../api/types.ts";
import { resolveLocalUserName } from "../../../app/user-identity.ts";
import { icons } from "../../../components/icons.ts";
import {
  handleMarkdownCodeBlockCopy,
  markdownFileLinkFromEvent,
} from "../../../components/markdown.ts";
import { i18n } from "../../../i18n/index.ts";
import "../../../components/tooltip.ts";
import { CHAT_HISTORY_RENDER_LIMIT } from "../../../lib/chat/chat-types.ts";
import type {
  ChatQueueItem,
  ChatStreamSegment,
  MessageGroup,
} from "../../../lib/chat/chat-types.ts";
import { extractTextCached } from "../../../lib/chat/message-extract.ts";
import type { EmbedSandboxMode } from "../../../lib/chat/tool-display.ts";
import {
  buildCachedChatItems,
  coalesceStreamRuns,
  deletedChatItemsSignature,
  getExpandedToolCards,
  resetChatThreadState,
  stableBooleanMapSignature,
  syncToolCardExpansionState,
  timelineDomKey,
} from "../chat-thread.ts";
import {
  pinkieEarlierHistory,
  pinkieHistoryPane,
  pinkieLegacyHistoryView,
  pinkieTimelineViewVersion,
} from "../chat-timeline-view.ts";
import type { TimelineItem } from "../chat-timeline.ts";
import type { CheckpointButtonView } from "../checkpoint-native.ts";
import { sessionDeepThinkTier } from "../deep-think-helpers.ts";
import { DeletedMessages } from "../deleted-messages.ts";
import { messageActionsSideBySideRenderKey } from "../message-actions-bridge.ts";
import { entryIdOf } from "../message-actions-helpers.ts";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import { PinnedMessages } from "../pinned-messages.ts";
import type { RealtimeTalkConversationEntry } from "../realtime-talk-conversation.ts";
import { getOrCreateSessionCacheValue } from "../session-cache.ts";
import { nativeComparisonAnchor } from "../side-by-side-controller.ts";
import { renderThreadNoticesHost } from "../thread-notices-host.ts";
import {
  editingMessageSignature,
  getAssistantAttachmentAvailabilityRenderVersion,
  renderStreamGroup,
} from "./chat-message.ts";
import { renderRealtimeTalkConversation } from "./chat-realtime-controls.ts";
import type { SidebarContent } from "./chat-sidebar.ts";
import {
  renderTimelineGroup,
  renderTimelineMessageGroup,
  type ProcessSnapshotGetter,
} from "./chat-timeline-render.ts";
import { renderWelcomeState, resolveAssistantDisplayAvatar } from "./chat-welcome.ts";
import "./side-by-side-panel.ts";
import type { SideBySidePanelHandlers, SideBySidePanelView } from "./side-by-side-panel.ts";

const pinnedMessagesMap = new Map<string, PinnedMessages>();
const deletedMessagesMap = new Map<string, DeletedMessages>();
const INITIAL_CHAT_HISTORY_RENDER_WINDOW = 30;
const MODE_RETURN_REPLY_CHARS = 4000;
const CHAT_HISTORY_RENDER_WINDOW_BATCH = 30;
const CHAT_HISTORY_RENDER_EXPAND_SCROLL_TOP_PX = 48;

type ReplyTarget = {
  messageId: string;
  text: string;
  senderLabel?: string | null;
};

type ChatThreadState = {
  searchOpen: boolean;
  searchQuery: string;
  pinnedExpanded: boolean;
  historyRenderSessionKey: string | null;
  historyRenderMessagesRef: unknown[] | null;
  historyRenderMessageCount: number;
  historyRenderLimit: number;
  historyRenderLastScrollTop: number | null;
  historyRenderExpansionFrame: number | null;
  coveredStreamFrame: number | null;
  historyRenderAnchorAdjustment: {
    scrollHeight: number;
    scrollTop: number;
  } | null;
  historyRenderAnchorFrame: number | null;
};

type ChatThreadProps = {
  paneId: string;
  sessionKey: string;
  loading: boolean;
  messages: unknown[];
  toolMessages: unknown[];
  streamSegments: ChatStreamSegment[];
  stream: string | null;
  streamStartedAt: number | null;
  queue: ChatQueueItem[];
  showThinking: boolean;
  showToolCalls: boolean;
  sessions: SessionsListResult | null;
  assistantName: string;
  assistantAvatar: string | null;
  assistantAvatarUrl?: string | null;
  userName?: string | null;
  userAvatar?: string | null;
  basePath?: string;
  fullMessageAgentId?: string;
  localMediaPreviewRoots?: string[];
  assistantAttachmentAuthToken?: string | null;
  canvasPluginSurfaceUrl?: string | null;
  embedSandboxMode?: EmbedSandboxMode;
  allowExternalEmbedUrls?: boolean;
  autoExpandToolCalls?: boolean;
  realtimeTalkConversation?: RealtimeTalkConversationEntry[];
  onOpenSidebar?: (content: SidebarContent) => void;
  onOpenWorkspaceFile?: (target: { path: string; line?: number | null }) => void;
  onOpenSessionCheckpoints?: () => void | Promise<void>;
  onAssistantAttachmentLoaded?: () => void;
  onRequestUpdate?: () => void;
  onScrollToBottom?: () => void;
  onChatScroll?: (event: Event) => void;
  onDraftChange: (next: string) => void;
  onSend: () => void;
  onSetReply?: (target: ReplyTarget) => void;
  onFocusComposer?: () => void;
  /** True while the chat pane has a run in flight; disables edit affordances. */
  isPaneBusy?: boolean;
  /** K6-8d native side-by-side comparison panel; historical rounds may have a durable anchor. */
  sideBySidePanel?: SideBySidePanelView | null;
  sideBySidePanelHandlers?: SideBySidePanelHandlers;
  messageActions?: MessageActionsRuntime;
  messageActionsVersion?: number;
  messageActionModels?: ModelCatalogEntry[];
  /** K6 checkpoint per-turn button targets; version bumps on list / dialog changes. */
  checkpoint?: CheckpointButtonView | null;
  checkpointVersion?: number;
  onEditMessage?: (detail: {
    messageKey: string;
    entryId: string;
    text: string;
  }) => void | boolean | Promise<boolean>;
  /** K6-12d: live `ProcessCardController` snapshot lookup for one process card. */
  getProcessSnapshot?: ProcessSnapshotGetter;
  processCardRenderVersion?: number;
};

type ChatPinnedMessagesProps = Pick<
  ChatThreadProps,
  "paneId" | "sessionKey" | "messages" | "userName" | "userAvatar"
>;

function createChatThreadState(): ChatThreadState {
  return {
    searchOpen: false,
    searchQuery: "",
    pinnedExpanded: false,
    historyRenderSessionKey: null,
    historyRenderMessagesRef: null,
    historyRenderMessageCount: 0,
    historyRenderLimit: 0,
    historyRenderLastScrollTop: null,
    historyRenderExpansionFrame: null,
    coveredStreamFrame: null,
    historyRenderAnchorAdjustment: null,
    historyRenderAnchorFrame: null,
  };
}

const threadStates = new Map<string, ChatThreadState>();

function getChatThreadState(paneId: string): ChatThreadState {
  const existing = threadStates.get(paneId);
  if (existing) {
    return existing;
  }
  const state = createChatThreadState();
  threadStates.set(paneId, state);
  return state;
}

function getPinnedMessages(sessionKey: string): PinnedMessages {
  return getOrCreateSessionCacheValue(
    pinnedMessagesMap,
    sessionKey,
    () => new PinnedMessages(sessionKey),
  );
}

function getDeletedMessages(sessionKey: string): DeletedMessages {
  return getOrCreateSessionCacheValue(
    deletedMessagesMap,
    sessionKey,
    () => new DeletedMessages(sessionKey),
  );
}

function getPinnedMessageSummary(message: unknown): string {
  return extractTextCached(message) ?? "";
}

export function resetChatThreadPresentationState(paneId?: string) {
  removeReplyContextMenu(paneId);
  const states = paneId
    ? ([threadStates.get(paneId)].filter(Boolean) as ChatThreadState[])
    : [...threadStates.values()];
  for (const state of states) {
    if (state.coveredStreamFrame != null) {
      cancelAnimationFrame(state.coveredStreamFrame);
    }
    if (state.historyRenderExpansionFrame != null) {
      cancelAnimationFrame(state.historyRenderExpansionFrame);
    }
    if (state.historyRenderAnchorFrame != null) {
      cancelAnimationFrame(state.historyRenderAnchorFrame);
    }
  }
  if (paneId) {
    threadStates.delete(paneId);
  } else {
    threadStates.clear();
    resetChatThreadState();
  }
}

function resolveChatHistoryRenderCap(messageCount: number): number {
  return Math.min(Math.max(0, messageCount), CHAT_HISTORY_RENDER_LIMIT);
}

function shouldRenderFullChatHistoryWindow(state: ChatThreadState, messageCount: number): boolean {
  return (
    messageCount <= INITIAL_CHAT_HISTORY_RENDER_WINDOW ||
    (state.searchOpen && state.searchQuery.trim().length > 0)
  );
}

// A single long reply can fill many screens. During a covered mode return,
// avoid laying out older turns twice (under the outgoing and incoming themes).
// Only narrow the initial, bottom-following window, never a reader's anchor.
function initialHistoryWindow(props: ChatThreadProps): number {
  const root = globalThis.document?.documentElement;
  if (
    root?.dataset.pinkiePlatform !== "windows" ||
    root.dataset.laolaoModePending !== "chat" ||
    props.sideBySidePanel ||
    pinkieLegacyHistoryView(props).browsing
  ) {
    return INITIAL_CHAT_HISTORY_RENDER_WINDOW;
  }
  const pane = pinkieHistoryPane(props);
  if (!pane?.state || pane.state.chatFollowLocked) {
    return INITIAL_CHAT_HISTORY_RENDER_WINDOW;
  }
  // The cached tail may still end with the prompt: the live reply and its
  // tools are replayed separately, after the route change. Start with a few
  // turns of context and let the normal underfill/scroll logic fetch more.
  const tail = props.messages.at(-1) as { role?: string } | undefined;
  const unfinished = props.isPaneBusy || props.stream != null || tail?.role === "user";
  let chars = 0;
  for (let n = 1; n < INITIAL_CHAT_HISTORY_RENDER_WINDOW; n++) {
    const row = props.messages.at(-n) as { role?: string } | undefined;
    if (row?.role === "assistant") {
      chars += extractTextCached(row)?.length ?? 0;
    } else if (
      row?.role === "user" &&
      (chars >= MODE_RETURN_REPLY_CHARS || (unfinished && n >= 5))
    ) {
      return n;
    }
  }
  return INITIAL_CHAT_HISTORY_RENDER_WINDOW;
}

function resolveChatHistoryRenderWindow(props: ChatThreadProps) {
  const state = getChatThreadState(props.paneId);
  const messages = Array.isArray(props.messages) ? props.messages : [];
  const cap = resolveChatHistoryRenderCap(messages.length);
  const sessionChanged = state.historyRenderSessionKey !== props.sessionKey;
  if (sessionChanged && state.coveredStreamFrame !== null) {
    cancelAnimationFrame(state.coveredStreamFrame);
    state.coveredStreamFrame = null;
  }
  const refChanged = state.historyRenderMessagesRef !== messages;
  const previousCount = state.historyRenderMessageCount;
  if (sessionChanged || (refChanged && previousCount === 0)) {
    state.historyRenderLastScrollTop = null;
  }

  if (cap === 0) {
    state.historyRenderSessionKey = props.sessionKey;
    state.historyRenderMessagesRef = messages;
    state.historyRenderMessageCount = messages.length;
    state.historyRenderLimit = 0;
    state.historyRenderLastScrollTop = null;
    return 0;
  }

  if (shouldRenderFullChatHistoryWindow(state, messages.length)) {
    state.historyRenderSessionKey = props.sessionKey;
    state.historyRenderMessagesRef = messages;
    state.historyRenderMessageCount = messages.length;
    state.historyRenderLimit = cap;
    return cap;
  }

  if (sessionChanged || (refChanged && previousCount === 0)) {
    const initial = state.searchOpen
      ? INITIAL_CHAT_HISTORY_RENDER_WINDOW
      : initialHistoryWindow(props);
    state.historyRenderLimit = Math.min(initial, cap);
  } else if (refChanged) {
    const grewBy = messages.length - previousCount;
    if (state.historyRenderLimit >= previousCount) {
      state.historyRenderLimit = cap;
    } else if (grewBy > 0 && grewBy <= CHAT_HISTORY_RENDER_WINDOW_BATCH) {
      state.historyRenderLimit = Math.min(cap, state.historyRenderLimit + grewBy);
    }
    // A history backfill replacing the cached tail must not widen the window.
    // Scroll-up and underfill expand it through the existing paths below.
  }

  state.historyRenderSessionKey = props.sessionKey;
  state.historyRenderMessagesRef = messages;
  state.historyRenderMessageCount = messages.length;
  state.historyRenderLimit = Math.min(Math.max(1, state.historyRenderLimit), cap);
  return state.historyRenderLimit;
}

function maybeExpandChatHistoryRenderWindow(
  state: ChatThreadState,
  event: Event,
  requestUpdate: () => void,
) {
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  const cap = resolveChatHistoryRenderCap(state.historyRenderMessageCount);
  if (state.historyRenderLimit >= cap || target.dataset.pinkieProgrammaticScroll === "1") {
    return;
  }
  const scrollTop = Math.max(0, target.scrollTop);
  const previousScrollTop = state.historyRenderLastScrollTop;
  state.historyRenderLastScrollTop = scrollTop;
  if (scrollTop > CHAT_HISTORY_RENDER_EXPAND_SCROLL_TOP_PX) {
    return;
  }
  const distanceFromBottom = Math.max(0, target.scrollHeight - scrollTop - target.clientHeight);
  const isBottomAutoScroll =
    scrollTop > 0 && distanceFromBottom <= CHAT_HISTORY_RENDER_EXPAND_SCROLL_TOP_PX;
  const isTopScrollUp =
    scrollTop === 0 ||
    (!isBottomAutoScroll && (previousScrollTop == null || scrollTop < previousScrollTop));
  if (!isTopScrollUp) {
    return;
  }
  state.historyRenderAnchorAdjustment = {
    scrollHeight: target.scrollHeight,
    scrollTop,
  };
  scheduleChatHistoryRenderAnchorPreservation(state, target);
  state.historyRenderLimit = Math.min(
    cap,
    state.historyRenderLimit + CHAT_HISTORY_RENDER_WINDOW_BATCH,
  );
  requestUpdate();
}

function scheduleChatHistoryRenderAnchorPreservation(state: ChatThreadState, thread: HTMLElement) {
  const adjustment = state.historyRenderAnchorAdjustment;
  if (!adjustment || state.historyRenderAnchorFrame != null) {
    return;
  }
  state.historyRenderAnchorFrame = requestAnimationFrame(() => {
    state.historyRenderAnchorFrame = null;
    state.historyRenderAnchorAdjustment = null;
    const heightDelta = thread.scrollHeight - adjustment.scrollHeight;
    if (heightDelta <= 0) {
      return;
    }
    thread.scrollTop = adjustment.scrollTop + heightDelta;
  });
}

function scheduleChatHistoryRenderWindowFill(
  state: ChatThreadState,
  thread: HTMLElement | null,
  requestUpdate: () => void,
  scrollToBottom: () => void,
) {
  if (!thread || state.historyRenderExpansionFrame != null) {
    return;
  }
  const cap = resolveChatHistoryRenderCap(state.historyRenderMessageCount);
  if (state.historyRenderLimit >= cap) {
    return;
  }
  state.historyRenderExpansionFrame = requestAnimationFrame(() => {
    state.historyRenderExpansionFrame = null;
    const nextCap = resolveChatHistoryRenderCap(state.historyRenderMessageCount);
    if (state.historyRenderLimit >= nextCap) {
      return;
    }
    const canScroll = thread.scrollHeight - thread.clientHeight > 1;
    if (canScroll) {
      return;
    }
    state.historyRenderLimit = Math.min(
      nextCap,
      state.historyRenderLimit + CHAT_HISTORY_RENDER_WINDOW_BATCH,
    );
    requestUpdate();
    scrollToBottom();
  });
}

export function renderChatSearchBar(
  paneId: string,
  requestUpdate: () => void,
): TemplateResult | typeof nothing {
  const state = getChatThreadState(paneId);
  if (!state.searchOpen) {
    return nothing;
  }
  return html`
    <div class="agent-chat__search-bar">
      ${icons.search}
      <input
        type="text"
        placeholder="Search messages..."
        aria-label="Search messages"
        .value=${state.searchQuery}
        @input=${(event: Event) => {
          state.searchQuery = (event.target as HTMLInputElement).value;
          requestUpdate();
        }}
      />
      <openclaw-tooltip content="Close search">
        <button
          class="btn btn--ghost"
          aria-label="Close search"
          @click=${() => {
            state.searchOpen = false;
            state.searchQuery = "";
            requestUpdate();
          }}
        >
          ${icons.x}
        </button>
      </openclaw-tooltip>
    </div>
  `;
}

export function isChatThreadSearchOpen(paneId: string): boolean {
  return getChatThreadState(paneId).searchOpen;
}

export function toggleChatThreadSearch(paneId: string, requestUpdate: () => void): void {
  const state = getChatThreadState(paneId);
  state.searchOpen = !state.searchOpen;
  if (!state.searchOpen) {
    state.searchQuery = "";
  }
  requestUpdate();
}

export function renderChatPinnedMessages(
  props: ChatPinnedMessagesProps,
  requestUpdate: () => void,
): TemplateResult | typeof nothing {
  const state = getChatThreadState(props.paneId);
  const pinned = getPinnedMessages(props.sessionKey);
  const userRoleLabel = resolveLocalUserName({
    name: props.userName ?? null,
    avatar: props.userAvatar ?? null,
  });
  const messages = Array.isArray(props.messages) ? props.messages : [];
  const entries: Array<{ index: number; text: string; role: string }> = [];
  for (const idx of pinned.indices) {
    const msg = messages[idx] as Record<string, unknown> | undefined;
    if (!msg) {
      continue;
    }
    const text = getPinnedMessageSummary(msg);
    const role = typeof msg.role === "string" ? msg.role : "unknown";
    entries.push({ index: idx, text, role });
  }
  if (entries.length === 0) {
    return nothing;
  }
  return html`
    <div class="agent-chat__pinned">
      <button
        class="agent-chat__pinned-toggle"
        aria-expanded=${state.pinnedExpanded}
        @click=${() => {
          state.pinnedExpanded = !state.pinnedExpanded;
          requestUpdate();
        }}
      >
        ${icons.bookmark} ${entries.length} pinned
        <span class="collapse-chevron ${state.pinnedExpanded ? "" : "collapse-chevron--collapsed"}"
          >${icons.chevronDown}</span
        >
      </button>
      ${state.pinnedExpanded
        ? html`
            <div class="agent-chat__pinned-list">
              ${entries.map(
                ({ index, text, role }) => html`
                  <div class="agent-chat__pinned-item">
                    <span class="agent-chat__pinned-role"
                      >${role === "user" ? userRoleLabel : "Assistant"}</span
                    >
                    <span class="agent-chat__pinned-text"
                      >${text.slice(0, 100)}${text.length > 100 ? "..." : ""}</span
                    >
                    <openclaw-tooltip content="Unpin">
                      <button
                        class="btn btn--ghost"
                        aria-label="Unpin"
                        @click=${() => {
                          pinned.unpin(index);
                          requestUpdate();
                        }}
                      >
                        ${icons.x}
                      </button>
                    </openclaw-tooltip>
                  </div>
                `,
              )}
            </div>
          `
        : nothing}
    </div>
  `;
}

let activeReplyContextMenu: HTMLElement | null = null;
let activeReplyContextMenuPaneId: string | null = null;
let contextMenuOutsideHandler: ((event: Event) => void) | null = null;
let contextMenuKeydownHandler: ((event: KeyboardEvent) => void) | null = null;

function removeReplyContextMenu(paneId?: string) {
  if (paneId && paneId !== activeReplyContextMenuPaneId) {
    return;
  }
  activeReplyContextMenu?.remove();
  activeReplyContextMenu = null;
  activeReplyContextMenuPaneId = null;
  document.querySelector(".chat-reply-context-menu")?.remove();
  if (contextMenuOutsideHandler) {
    document.removeEventListener("click", contextMenuOutsideHandler);
    document.removeEventListener("focusin", contextMenuOutsideHandler);
    contextMenuOutsideHandler = null;
  }
  if (contextMenuKeydownHandler) {
    document.removeEventListener("keydown", contextMenuKeydownHandler);
    contextMenuKeydownHandler = null;
  }
}

function stableReplyMessageId(senderLabel: string | undefined, text: string): string {
  const source = `${senderLabel ?? ""}\n${text}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `reply:${(hash >>> 0).toString(16)}`;
}

function createReplyContextMenuButton(onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("role", "menuitem");
  button.setAttribute("aria-label", "Reply to message");

  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "16");
  icon.setAttribute("height", "16");
  icon.setAttribute("fill", "currentColor");
  icon.setAttribute("stroke", "none");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z");
  icon.appendChild(path);

  const label = document.createElement("span");
  label.textContent = "Reply";

  button.append(icon, label);
  button.addEventListener("click", onClick);
  return button;
}

function handleChatContextMenu(event: MouseEvent, props: ChatThreadProps) {
  const bubble = (event.target as HTMLElement).closest(".chat-bubble");
  if (!bubble || typeof props.onSetReply !== "function") {
    return;
  }
  const group = bubble.closest(".chat-group");
  if (!group) {
    return;
  }
  if (
    group.querySelector(".chat-reading-indicator") ||
    group.querySelector(".chat-bubble.streaming")
  ) {
    return;
  }
  const senderEl = group.querySelector(".chat-sender-name");
  const senderLabel = senderEl?.textContent?.trim() ?? undefined;
  const text = (bubble as HTMLElement).dataset.messageText?.trim().slice(0, 500) ?? "";
  if (!text) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const messageId =
    (bubble as HTMLElement).dataset.messageId?.trim() || stableReplyMessageId(senderLabel, text);
  removeReplyContextMenu();
  const menu = document.createElement("div");
  menu.className = "chat-reply-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Message actions");
  menu.style.left = `${event.clientX}px`;
  menu.style.top = `${event.clientY}px`;
  const button = createReplyContextMenuButton(() => {
    props.onSetReply?.({ messageId, text, senderLabel });
    removeReplyContextMenu();
    props.onFocusComposer?.();
  });
  menu.append(button);
  document.body.appendChild(menu);
  activeReplyContextMenu = menu;
  activeReplyContextMenuPaneId = props.paneId;

  const menuRect = menu.getBoundingClientRect();
  let left = event.clientX;
  let top = event.clientY;
  if (left + menuRect.width > window.innerWidth) {
    left = window.innerWidth - menuRect.width - 8;
  }
  if (top + menuRect.height > window.innerHeight) {
    top = window.innerHeight - menuRect.height - 8;
  }
  menu.style.left = `${Math.max(0, left)}px`;
  menu.style.top = `${Math.max(0, top)}px`;
  contextMenuOutsideHandler = (nextEvent) => {
    if (!menu.contains(nextEvent.target as Node | null)) {
      removeReplyContextMenu();
    }
  };
  contextMenuKeydownHandler = (nextEvent) => {
    if (nextEvent.key === "Escape") {
      nextEvent.preventDefault();
      nextEvent.stopPropagation();
    } else if (nextEvent.key !== "Tab" || !menu.contains(nextEvent.target as Node | null)) {
      return;
    }
    // The menu lives at the end of body. Resume native Tab order from this pane's composer.
    removeReplyContextMenu();
    props.onFocusComposer?.();
  };
  document.addEventListener("click", contextMenuOutsideHandler);
  document.addEventListener("focusin", contextMenuOutsideHandler);
  document.addEventListener("keydown", contextMenuKeydownHandler);
  button.focus();
}

function renderLoadingSkeleton() {
  return html`
    <div class="chat-loading-skeleton" aria-label="Loading chat">
      <div class="chat-line assistant">
        <div class="chat-msg">
          <div class="chat-bubble">
            <div
              class="skeleton skeleton-line skeleton-line--long"
              style="margin-bottom: 8px"
            ></div>
            <div
              class="skeleton skeleton-line skeleton-line--medium"
              style="margin-bottom: 8px"
            ></div>
            <div class="skeleton skeleton-line skeleton-line--short"></div>
          </div>
        </div>
      </div>
      <div class="chat-line user" style="margin-top: 12px">
        <div class="chat-msg">
          <div class="chat-bubble">
            <div class="skeleton skeleton-line skeleton-line--medium"></div>
          </div>
        </div>
      </div>
      <div class="chat-line assistant" style="margin-top: 12px">
        <div class="chat-msg">
          <div class="chat-bubble">
            <div
              class="skeleton skeleton-line skeleton-line--long"
              style="margin-bottom: 8px"
            ></div>
            <div class="skeleton skeleton-line skeleton-line--short"></div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function groupContainsComparisonEntry(item: TimelineItem, entryId: string): boolean {
  if (
    item.role === "assistant" &&
    item.messages?.some(({ message }) => entryIdOf(message) === entryId)
  ) {
    return true;
  }
  for (const rows of [item.processRows, item.processLiveRows, item.overflowItems]) {
    if (
      Array.isArray(rows) &&
      rows.some((row) => groupContainsComparisonEntry(row as TimelineItem, entryId))
    ) {
      return true;
    }
  }
  return false;
}

/** The legacy panel followed the direct top-level owner of a clicked assistant. */
export function findNativeComparisonAnchorGroup(
  items: readonly TimelineItem[],
  anchor: string | undefined,
  deleted: { has: (key: string) => boolean },
): string | undefined {
  if (!anchor) {
    return undefined;
  }
  const matches = items.filter(
    (item) =>
      item.kind === "group" && !deleted.has(item.key) && groupContainsComparisonEntry(item, anchor),
  );
  return matches.length === 1 ? matches[0].key : undefined;
}

// The router installs a returning conversation before the new theme. Do not
// lay out thousands of live Markdown nodes under both themes. Only the DOM
// waits; the gateway, process card and stream keep updating as usual.
function deferCoveredStream(state: ChatThreadState, props: ChatThreadProps): boolean {
  const root = globalThis.document?.documentElement;
  const update = props.onRequestUpdate;
  if (
    !update ||
    !props.stream ||
    props.stream.length < MODE_RETURN_REPLY_CHARS ||
    root?.dataset.pinkiePlatform !== "windows" ||
    (root.dataset.laolaoModePending !== "chat" && state.coveredStreamFrame === null) ||
    !props.messages.length ||
    state.searchOpen ||
    props.sideBySidePanel ||
    pinkieLegacyHistoryView(props).browsing ||
    pinkieHistoryPane(props)?.state?.chatFollowLocked !== false
  ) {
    return false;
  }
  const cover = root.querySelector(
    ".laolao-mode-transition--fx.laolao-mode-transition--chat[data-navigation]:not(.is-leaving)",
  );
  if (!cover) {
    return false;
  }
  if (state.coveredStreamFrame === null) {
    const key = props.sessionKey;
    let themeReady = false;
    const next = () => {
      state.coveredStreamFrame = null;
      if (state.historyRenderSessionKey !== key) {
        return;
      }
      if (!themeReady && cover.isConnected && !cover.classList.contains("is-leaving")) {
        // Give the theme its own frame before mounting the accumulated reply.
        themeReady = root.dataset.laolaoModePending !== "chat";
        state.coveredStreamFrame = requestAnimationFrame(next);
      } else {
        update();
      }
    };
    state.coveredStreamFrame = requestAnimationFrame(next);
  }
  return true;
}

// Lit owns the cache per keyed DOM part. Stream-run text is rendered
// separately; neither a new delta nor a ticking process invalidates history.
function messageRowInputs(
  group: TimelineItem,
  context: unknown[],
  latest: string,
  preceding: Map<unknown, string>,
) {
  const entries = group.messages ?? [];
  const inputs = [
    ...context,
    group.key,
    group.role,
    group.senderLabel,
    group.timestamp,
    group.isTimelineStep,
    group.isStreaming,
    group.turnSucceeded,
    group.key === latest,
    preceding.get(entries[0]?.message),
  ];
  for (const entry of entries) {
    inputs.push(entry.key, entry.duplicateCount, group.narrationText ?? entry.message);
  }
  return inputs;
}

export function renderChatThread(input: ChatThreadProps) {
  // Native boxed reasoning stays off (the process card streams thinking), and
  // new tool bodies start folded; later manual clicks still toggle them.
  const props: ChatThreadProps = { ...input, showThinking: false, autoExpandToolCalls: false };
  const state = getChatThreadState(props.paneId);
  const requestUpdate = props.onRequestUpdate ?? (() => {});
  const historyRenderLimit = resolveChatHistoryRenderWindow(props);
  const displayStream = deferCoveredStream(state, props) ? "" : (props.stream ?? null);
  const activeSession = props.sessions?.sessions?.find((row) => row.key === props.sessionKey);
  const reasoningLevel = activeSession?.reasoningLevel ?? "off";
  const showReasoning = props.showThinking && reasoningLevel !== "off";
  const assistantIdentity = {
    name: props.assistantName,
    avatar: resolveAssistantDisplayAvatar(props),
  };
  const deleted = getDeletedMessages(props.sessionKey);
  const chatItems = buildCachedChatItems({
    paneId: props.paneId,
    pinkieHistoryRevision: pinkieLegacyHistoryView(props).revision || 0,
    sessionKey: props.sessionKey,
    messages: props.messages,
    toolMessages: props.toolMessages,
    streamSegments: props.streamSegments,
    stream: displayStream,
    streamStartedAt: props.streamStartedAt,
    queue: props.queue,
    showToolCalls: props.showToolCalls,
    searchOpen: state.searchOpen,
    searchQuery: state.searchQuery,
    historyRenderLimit,
  });
  const panel = props.sideBySidePanel?.key === props.sessionKey ? props.sideBySidePanel : null;
  const anchor = nativeComparisonAnchor(panel?.view);
  const anchorKey = findNativeComparisonAnchorGroup(
    chatItems as unknown as TimelineItem[],
    anchor,
    deleted,
  );
  const renderPanel = () =>
    panel
      ? html`<laolao-side-by-side-panel
          .view=${panel}
          .handlers=${props.sideBySidePanelHandlers ?? null}
        ></laolao-side-by-side-panel>`
      : nothing;
  const latestToolActivityKey =
    chatItems.findLast(
      (item) =>
        item.kind === "group" &&
        item.role === "tool" &&
        item.messages.length > 1 &&
        !deleted.has(item.key),
    )?.key ?? "";
  const precedingUsers = new Map<unknown, string>();
  let precedingUser = "";
  for (const message of props.messages) {
    const role = (message as { role?: unknown } | null)?.role;
    if (role === "user") {
      precedingUser = entryIdOf(message);
    } else if (role === "assistant") {
      precedingUsers.set(message, precedingUser);
    }
  }
  syncToolCardExpansionState(props.sessionKey, chatItems, Boolean(props.autoExpandToolCalls));
  const expandedToolCards = getExpandedToolCards(props.sessionKey);
  const toggleToolCardExpanded = (toolCardId: string) => {
    expandedToolCards.set(toolCardId, !expandedToolCards.get(toolCardId));
    requestUpdate();
  };
  const hasRealtimeTalkConversation = (props.realtimeTalkConversation?.length ?? 0) > 0;
  const isEmpty = chatItems.length === 0 && !props.loading && !hasRealtimeTalkConversation;
  const showLoadingSkeleton = props.loading && chatItems.length === 0;
  const threadContextWindow =
    activeSession?.contextTokens ?? props.sessions?.defaults?.contextTokens ?? null;
  // K6-7c: derive the deep-think tier badge straight from the live session row.
  const threadDeepThinkTier = sessionDeepThinkTier(activeSession);
  // The process shell and its clock change independently from its rows.
  // Use the same presentation inputs for both the outer and row guards.
  const rowContext = [
    i18n.getLocale(),
    props.onOpenSidebar,
    props.onRequestUpdate,
    stableBooleanMapSignature(expandedToolCards),
    getAssistantAttachmentAvailabilityRenderVersion(),
    props.sessionKey,
    props.isPaneBusy,
    props.messageActionsVersion,
    ...(props.messageActions ? messageActionsSideBySideRenderKey() : []),
    props.checkpointVersion,
    props.messageActionModels,
    editingMessageSignature(props.sessionKey),
    props.fullMessageAgentId,
    showReasoning,
    props.showToolCalls,
    Boolean(props.autoExpandToolCalls),
    props.assistantName,
    assistantIdentity.avatar,
    props.userName,
    props.userAvatar,
    props.basePath,
    (props.localMediaPreviewRoots ?? []).join("\u0000"),
    props.assistantAttachmentAuthToken,
    props.canvasPluginSurfaceUrl,
    props.embedSandboxMode ?? "scripts",
    props.allowExternalEmbedUrls ?? false,
    threadContextWindow,
    threadDeepThinkTier,
  ];
  const handleChatThreadScroll = (event: Event) => {
    maybeExpandChatHistoryRenderWindow(state, event, requestUpdate);
    props.onChatScroll?.(event);
  };

  return html`
    <div
      class="chat-thread"
      role="log"
      aria-live="polite"
      ${ref((element) => {
        const threadElement = element instanceof HTMLElement ? element : null;
        // On Windows a ref runs on every delta. Read geometry once the stream
        // settles; appending text cannot require more history to fill the view.
        if (
          (props.stream || (props.toolMessages.length && props.streamSegments.length)) &&
          (threadElement?.ownerDocument.documentElement.dataset.pinkiePlatform === "windows" ||
            threadElement?.ownerDocument.documentElement.dataset.pinkiePlatform === "macos")
        ) {
          // A cached prompt can schedule this just before its live text returns.
          if (state.historyRenderExpansionFrame !== null) {
            cancelAnimationFrame(state.historyRenderExpansionFrame);
            state.historyRenderExpansionFrame = null;
          }
          return;
        }
        scheduleChatHistoryRenderWindowFill(
          state,
          threadElement,
          requestUpdate,
          props.onScrollToBottom ?? (() => {}),
        );
      })}
      @scroll=${handleChatThreadScroll}
      @click=${(event: Event) => {
        handleMarkdownCodeBlockCopy(event);
        const target = markdownFileLinkFromEvent(event);
        if (target) {
          props.onOpenWorkspaceFile?.(target);
        }
      }}
      @contextmenu=${(event: MouseEvent) => handleChatContextMenu(event, props)}
    >
      <div class="chat-thread-inner">
        ${pinkieEarlierHistory(props)} ${showLoadingSkeleton ? renderLoadingSkeleton() : nothing}
        ${isEmpty && !state.searchOpen ? renderWelcomeState(props) : nothing}
        ${isEmpty && state.searchOpen
          ? html` <div class="agent-chat__empty">No matching messages</div> `
          : nothing}
        ${guard(
          [
            chatItems,
            deletedChatItemsSignature(deleted, chatItems),
            ...rowContext,
            props.processCardRenderVersion,
            pinkieTimelineViewVersion(),
            anchorKey,
            anchorKey ? panel : null,
            anchorKey ? props.sideBySidePanelHandlers : null,
          ],
          () =>
            repeat(
              coalesceStreamRuns(chatItems),
              // Prepending earlier turns must not remount the long reply at the tail.
              timelineDomKey(props.sessionKey),
              (item) => {
                if (item.kind === "divider") {
                  return html`
                    <div class="chat-divider" data-ts=${String(item.timestamp)}>
                      <div class="chat-divider__rule" role="separator" aria-label=${item.label}>
                        <span class="chat-divider__line"></span>
                        <span class="chat-divider__label">${item.label}</span>
                        <span class="chat-divider__line"></span>
                      </div>
                      ${item.description || item.action
                        ? html`
                            <div class="chat-divider__details">
                              ${item.description
                                ? html`<span class="chat-divider__description">
                                    ${item.description}
                                  </span>`
                                : nothing}
                              ${item.action?.kind === "session-checkpoints" &&
                              props.onOpenSessionCheckpoints
                                ? html`
                                    <button
                                      type="button"
                                      class="btn btn--subtle btn--sm chat-divider__action"
                                      @click=${() => props.onOpenSessionCheckpoints?.()}
                                    >
                                      ${item.action.label}
                                    </button>
                                  `
                                : nothing}
                            </div>
                          `
                        : nothing}
                    </div>
                  `;
                }
                if (item.kind === "stream-run") {
                  const renderReply = () =>
                    renderStreamGroup(item.parts, {
                      onOpenSidebar: props.onOpenSidebar,
                      assistant: assistantIdentity,
                      basePath: props.basePath,
                      authToken: props.assistantAttachmentAuthToken ?? null,
                    });
                  // A tool-only update must not reparse the live answer.
                  // As in renderStreamingText, allow async math to finish.
                  const inputs: unknown[] = [
                    props.sessionKey,
                    i18n.getLocale(),
                    props.onOpenSidebar,
                    assistantIdentity.name,
                    assistantIdentity.avatar,
                    props.basePath,
                    props.assistantAttachmentAuthToken,
                    getAssistantAttachmentAvailabilityRenderVersion(),
                  ];
                  for (const part of item.parts) {
                    inputs.push(part.kind, part.key);
                    if (part.kind === "stream") {
                      if (/\$|\\[([]/.test(part.text)) {
                        return renderReply();
                      }
                      inputs.push(part.text, part.startedAt, part.isStreaming);
                    }
                  }
                  return guard(inputs, renderReply);
                }
                if (item.kind === "group") {
                  if (deleted.has(item.key)) {
                    return nothing;
                  }
                  const row = renderTimelineGroup(
                    item as unknown as TimelineItem,
                    props.sessionKey,
                    (group) =>
                      guard(
                        messageRowInputs(group, rowContext, latestToolActivityKey, precedingUsers),
                        () =>
                          renderTimelineMessageGroup(group as unknown as MessageGroup, {
                            onOpenSidebar: props.onOpenSidebar,
                            sessionKey: props.sessionKey,
                            agentId: props.fullMessageAgentId,
                            showReasoning,
                            showToolCalls: props.showToolCalls,
                            autoExpandToolCalls: Boolean(props.autoExpandToolCalls),
                            latestToolActivityKey,
                            isToolMessageExpanded: (messageId: string) =>
                              expandedToolCards.get(messageId),
                            onToggleToolMessageExpanded: (
                              messageId: string,
                              expanded?: boolean,
                            ) => {
                              expandedToolCards.set(
                                messageId,
                                !(expanded ?? expandedToolCards.get(messageId) ?? false),
                              );
                              requestUpdate();
                            },
                            isToolExpanded: (toolCardId: string) =>
                              expandedToolCards.get(toolCardId) ?? false,
                            onToggleToolExpanded: toggleToolCardExpanded,
                            onRequestUpdate: requestUpdate,
                            onAssistantAttachmentLoaded: props.onAssistantAttachmentLoaded,
                            assistantName: props.assistantName,
                            assistantAvatar: assistantIdentity.avatar,
                            userName: props.userName ?? null,
                            userAvatar: props.userAvatar ?? null,
                            basePath: props.basePath,
                            localMediaPreviewRoots: props.localMediaPreviewRoots ?? [],
                            assistantAttachmentAuthToken:
                              props.assistantAttachmentAuthToken ?? null,
                            canvasPluginSurfaceUrl: props.canvasPluginSurfaceUrl,
                            embedSandboxMode: props.embedSandboxMode ?? "scripts",
                            allowExternalEmbedUrls: props.allowExternalEmbedUrls ?? false,
                            contextWindow: threadContextWindow,
                            deepThinkTier: threadDeepThinkTier,
                            onDelete: () => {
                              deleted.delete(item.key);
                              requestUpdate();
                            },
                            isPaneBusy: props.isPaneBusy,
                            onEditMessage: props.onEditMessage,
                            messageActions: props.messageActions,
                            messageActionModels: props.messageActionModels,
                            checkpoint: props.checkpoint,
                            precedingUserEntryId:
                              precedingUsers.get(
                                (group as unknown as MessageGroup).messages[0]?.message,
                              ) ?? "",
                          }),
                      ),
                    props.getProcessSnapshot,
                  );
                  // Keep the row's Lit part stable as an anchor appears or disappears.
                  return html`${row}${item.key === anchorKey ? renderPanel() : nothing}`;
                }
                return nothing;
              },
            ),
        )}
        ${renderThreadNoticesHost(props.sessionKey)} ${renderRealtimeTalkConversation(props)}
        ${anchorKey ? nothing : renderPanel()}
      </div>
    </div>
  `;
}
