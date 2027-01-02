// Control UI chat module: legacy history paging and per-card view state for
// the 碧琪 chat timeline (live-message hooks are in chat-timeline-live.ts).
import { html, nothing, type TemplateResult } from "lit";
import {
  asLoose,
  isInternalUserMessage,
  isToolCallPart,
  isToolResultPart,
  lowerRole,
  partCallId,
  pinkieHistoryMessageKey,
  pinkieHistoryMessageWeight,
  textParts,
} from "./chat-timeline.ts";

const PAGE_ROWS = 100;
const PAGE_CHARS = 240000;

type MessageFilter = (message: unknown) => boolean;
type AnchorRef = { index: number; key: string };

export type LegacyHistoryView = {
  browsing: boolean;
  endKey: string | null;
  sessionId?: string;
  userAnchor?: (AnchorRef & { start: number }) | null;
  toolAnchors?: Map<string, AnchorRef>;
  startIndex?: number;
  endIndex?: number;
  source?: unknown[];
  rawLength?: number;
  lastRawKey?: string;
  shouldSkip?: MessageFilter;
  hasPrevious?: boolean;
  hasNext?: boolean;
  revision?: number;
};

export type HistoryOptions = {
  sessionKey?: unknown;
  paneId?: unknown;
  messages?: unknown;
  historyRenderLimit?: number;
  searchOpen?: boolean;
};

type PaneState = {
  sessionKey?: unknown;
  currentSessionId?: unknown;
  chatMessages?: unknown;
  chatLoading?: unknown;
  chatHistoryPagination?: { hasMore?: unknown } | null;
  chatFollowLocked?: boolean;
  chatUserNearBottom?: boolean;
  requestUpdate?: () => void;
  scrollToBottom?: (options: { smooth: boolean }) => void;
};

type HistoryPane = {
  state?: PaneState;
  paneId?: unknown;
  id?: unknown;
  loadingOlder?: unknown;
  updateComplete?: unknown;
  requestUpdate?: () => void;
  querySelector?: (selector: string) => { scrollTop: number } | null;
  __pinkieHistoryBrowsing?: boolean;
  __pinkieLegacyHistoryPaged?: boolean;
};

type LoadEarlier = (pane: HistoryPane) => unknown;
type ViewportPreserve = (pane: unknown, render: () => unknown) => unknown;

// Existing page registries shared with ui/injections (laolao-resume.js reads
// the legacy views and the pane flags); this module adds none of its own.
type PinkieGlobals = {
  __pinkieLegacyHistoryViews?: unknown;
  __pinkieTimelineViews?: unknown;
  __laolaoLoadEarlierHistory?: unknown;
  __pinkieChatViewport?: { preserve?: ViewportPreserve };
};
const pinkieGlobals = globalThis as unknown as PinkieGlobals;

function globalMap<V>(
  name: "__pinkieLegacyHistoryViews" | "__pinkieTimelineViews",
): Map<string, V> {
  const current = pinkieGlobals[name];
  if (current instanceof Map) {
    return current as Map<string, V>;
  }
  const created = new Map<string, V>();
  pinkieGlobals[name] = created;
  return created;
}

// Only this module reads the earlier-history fetch state, so it stays local.
const earlierHistoryLoads = new WeakSet<HistoryPane>();
const earlierHistoryFailures = new WeakSet<HistoryPane>();

function evictOldest<K, V>(map: Map<K, V>, limit: number): void {
  if (map.size < limit) {
    return;
  }
  const oldest = map.keys().next();
  if (!oldest.done) {
    map.delete(oldest.value);
  }
}

function boundedEntry<V>(map: Map<string, V>, key: string, limit: number, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    evictOldest(map, limit);
    value = create();
    map.set(key, value);
  }
  return value;
}

function visibleWith(shouldSkip: MessageFilter): MessageFilter {
  return (message) =>
    !shouldSkip(message) &&
    !(lowerRole(asLoose(message).role) === "user" && isInternalUserMessage(message));
}

/** The legacy renderer has no virtual list. Its retained data stays complete;
 * only an explicit, navigable page is passed into Lit. Without pane options,
 * installed callers retain all loaded history instead of a silent hard tail. */
export function pinkieSelectMessageWindow(
  messages: unknown = [],
  shouldSkip: MessageFilter = () => false,
  options?: unknown,
): unknown[] {
  const source: unknown[] = Array.isArray(messages) ? messages : [];
  const visible = visibleWith(shouldSkip);
  if (!options || typeof options !== "object") {
    return source.filter(visible);
  }
  const view = pinkieLegacyHistoryView(options);
  const history = options as HistoryOptions;
  const pane = pinkieHistoryPane(history);
  const sessionId = String(pane?.state?.currentSessionId || "");
  if (view.sessionId !== sessionId) {
    view.sessionId = sessionId;
    view.browsing = false;
    view.endKey = null;
    view.userAnchor = null;
    view.toolAnchors = new Map();
  }
  let end = source.length;
  if (view.browsing && view.endKey) {
    const cached = (view.endIndex ?? 0) - 1;
    const at =
      cached >= 0 && pinkieHistoryMessageKey(source[cached]) === view.endKey
        ? cached
        : source.findIndex((message) => pinkieHistoryMessageKey(message) === view.endKey);
    if (at >= 0) {
      end = at + 1;
    } else {
      view.browsing = false;
      view.endKey = null;
    }
  }
  if (pane) {
    pane["__pinkieHistoryBrowsing"] = view.browsing === true;
    pane["__pinkieLegacyHistoryPaged"] = true;
  }
  // WebView2 still recalculates styles on parked history. Use the thread's
  // existing incremental window (expand on scroll-up / underfill) only on
  // the live, navigable page. Keep all history, search and explicit browsing.
  const limit = history.historyRenderLimit;
  const platform = globalThis.document?.documentElement?.dataset.pinkiePlatform;
  const pageRows =
    pane?.state &&
    !view.browsing &&
    !history.searchOpen &&
    (platform === "windows" || platform === "macos") &&
    typeof limit === "number" &&
    Number.isSafeInteger(limit) &&
    limit > 0
      ? Math.min(PAGE_ROWS, limit)
      : PAGE_ROWS;
  const selected: unknown[] = [];
  let start = end;
  let chars = 0;
  while (start > 0 && selected.length < pageRows) {
    const message = source[start - 1];
    if (!visible(message)) {
      start -= 1;
      continue;
    }
    const weight = pinkieHistoryMessageWeight(message);
    if (selected.length && chars + weight > PAGE_CHARS) {
      break;
    }
    start -= 1;
    selected.unshift(message);
    chars += weight;
  }
  // If the first row is a tool result, keep its nearby call card as page
  // context as well. Parallel calls can share one assistant row.
  const first = asLoose(selected[0]);
  const result = textParts(first).find(isToolResultPart);
  const resultId = String(
    first.toolCallId || first.tool_call_id || (result ? partCallId(result, first) : ""),
  );
  let toolContextIndex = -1;
  if (resultId) {
    const cache = view.toolAnchors || (view.toolAnchors = new Map());
    const cached = cache.get(resultId);
    let at =
      cached && cached.index < start && pinkieHistoryMessageKey(source[cached.index]) === cached.key
        ? cached.index
        : -1;
    if (at < 0) {
      for (let index = start - 1; index >= 0; index -= 1) {
        const candidate = asLoose(source[index]);
        if (
          textParts(candidate).some(
            (part) => isToolCallPart(part) && partCallId(part, candidate) === resultId,
          )
        ) {
          at = index;
          break;
        }
      }
    }
    if (at >= 0) {
      evictOldest(cache, 256);
      cache.set(resultId, { index: at, key: pinkieHistoryMessageKey(source[at]) });
      toolContextIndex = at;
      selected.unshift(source[at]);
    }
  }
  const realUser = (message: unknown) =>
    lowerRole(asLoose(message).role) === "user" && visible(message);
  // A page may start halfway through a long tool run. Retain its user prompt
  // as context, while every intervening step remains reachable by paging.
  if (selected.length && !realUser(selected[0])) {
    const cached = view.userAnchor;
    const rawLength = view.rawLength ?? 0;
    const appended = source.length - (view.rawLength ?? source.length);
    const appendOnly =
      appended >= 0 &&
      appended <= end - start &&
      rawLength > 0 &&
      pinkieHistoryMessageKey(source[rawLength - 1]) === view.lastRawKey;
    let at =
      cached &&
      (cached.start === start || appendOnly) &&
      cached.index < start &&
      pinkieHistoryMessageKey(source[cached.index]) === cached.key
        ? cached.index
        : -1;
    if (at < 0) {
      for (let index = start - 1; index >= 0; index -= 1) {
        if (realUser(source[index])) {
          at = index;
          break;
        }
      }
    }
    if (at >= 0) {
      view.userAnchor = { start, index: at, key: pinkieHistoryMessageKey(source[at]) };
      if (toolContextIndex >= 0 && toolContextIndex < at) {
        selected.splice(1, 0, source[at]);
      } else {
        selected.unshift(source[at]);
      }
    }
  }
  view.startIndex = start;
  view.endIndex = end;
  view.source = source;
  view.rawLength = source.length;
  view.lastRawKey = pinkieHistoryMessageKey(source.at(-1));
  view.shouldSkip = shouldSkip;
  view.hasPrevious = start > 0;
  view.hasNext = end < source.length;
  return selected;
}

export function pinkieLegacyHistoryView(options: unknown = {}): LegacyHistoryView {
  const value = asLoose(options);
  const key = `${String(value.sessionKey || "")}:${String(value.paneId || "main")}`;
  return boundedEntry(globalMap<LegacyHistoryView>("__pinkieLegacyHistoryViews"), key, 20, () => ({
    browsing: false,
    endKey: null,
  }));
}

export function pinkieHistoryRenderOptions<T extends object>(options: T): T {
  return pinkieLegacyHistoryView(options).browsing
    ? {
        ...options,
        toolMessages: [],
        streamSegments: [],
        stream: null,
        streamStartedAt: null,
        runId: null,
        loading: false,
        sending: false,
      }
    : options;
}

export function pinkieHistoryPane(options: HistoryOptions = {}): HistoryPane | null {
  const doc = globalThis.document;
  const panes = Array.from(
    (typeof doc?.getElementsByTagName === "function"
      ? doc.getElementsByTagName("openclaw-chat-pane")
      : doc?.querySelectorAll?.("openclaw-chat-pane")) || [],
  ) as unknown as HistoryPane[];
  const sameSession = (pane: HistoryPane) =>
    !options.sessionKey || pane.state?.sessionKey === options.sessionKey;
  const exact = panes.find(
    (pane) =>
      sameSession(pane) &&
      options.paneId != null &&
      String(pane.paneId ?? pane.id ?? "") === String(options.paneId),
  );
  if (exact) {
    return exact;
  }
  const candidates = panes.filter(sameSession);
  const sameMessages = candidates.filter(
    (pane) => Boolean(options.messages) && pane.state?.chatMessages === options.messages,
  );
  if (sameMessages.length === 1) {
    return sameMessages[0];
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function pinkieHistoryRepaint(pane: HistoryPane, state: PaneState, latest = false): void {
  pane["__pinkieHistoryBrowsing"] = !latest;
  state.chatFollowLocked = !latest;
  state.chatUserNearBottom = latest;
  state.requestUpdate?.();
  pane.requestUpdate?.();
  void Promise.resolve(pane.updateComplete).then(() => {
    if (pane.state !== state) {
      return;
    }
    if (latest) {
      state.scrollToBottom?.({ smooth: false });
    } else {
      const thread = pane.querySelector?.(".chat-thread, .chat-messages, .chat-thread-scroll");
      if (thread) {
        thread.scrollTop = 0;
      }
    }
  });
}

function pinkieNavigateHistory(
  pane: HistoryPane | null,
  options: HistoryOptions,
  direction: "previous" | "next" | "latest",
): void {
  const view = pinkieLegacyHistoryView(options);
  const state = pane?.state;
  const source: unknown = state?.chatMessages;
  if (!pane || !state || !Array.isArray(source) || !source.length) {
    return;
  }
  view.revision = (view.revision || 0) + 1;
  if (direction === "latest") {
    view.browsing = false;
    view.endKey = null;
    pinkieHistoryRepaint(pane, state, true);
    return;
  }
  let end = view.endIndex ?? 0;
  if (direction === "previous") {
    end = view.startIndex ?? 0;
  } else {
    const visible = visibleWith(view.shouldSkip || (() => false));
    let count = 0;
    let chars = 0;
    while (end < source.length && count < PAGE_ROWS) {
      const message: unknown = source[end];
      const shown = visible(message);
      const weight = shown ? pinkieHistoryMessageWeight(message) : 0;
      if (shown && count && chars + weight > PAGE_CHARS) {
        break;
      }
      end += 1;
      if (shown) {
        count += 1;
        chars += weight;
      }
    }
  }
  if (end < 1) {
    return;
  }
  view.browsing = true;
  view.endIndex = end;
  view.endKey = pinkieHistoryMessageKey(source[end - 1]);
  view.userAnchor = null;
  pinkieHistoryRepaint(pane, state);
}

/** Legacy paging is explicit and Lit-owned; current native virtual scrolling
 * is never replaced. The earliest loaded page can fetch one more server page. */
export function pinkieEarlierHistory(options: HistoryOptions): TemplateResult | typeof nothing {
  const pane = pinkieHistoryPane(options);
  const state = pane?.state;
  if (!pane || !state) {
    return nothing;
  }
  const view = pinkieLegacyHistoryView(options);
  const canFetch =
    state.chatHistoryPagination?.hasMore === true &&
    typeof pinkieGlobals["__laolaoLoadEarlierHistory"] === "function";
  if (!view.hasPrevious && !view.browsing && !canFetch) {
    return nothing;
  }
  const pending = earlierHistoryLoads;
  const failures = earlierHistoryFailures;
  const loading = Boolean(pending.has(pane) || pane.loadingOlder || state.chatLoading);
  // The server returns 128 rows while the old renderer displays up to 100.
  // At a loaded boundary, fetch before showing a tiny leftover page so a
  // reader does not have to click twice for each chunk. Keep other modes on
  // their existing path and never discard locally available history if the
  // fetch fails.
  const needsBoundaryPage = () => {
    if (
      !canFetch ||
      !view.hasPrevious ||
      !/^agent:(?:main|project|thinking|learning):/u.test(String(options.sessionKey || ""))
    ) {
      return false;
    }
    const visible = visibleWith(view.shouldSkip || (() => false));
    const source = view.source || [];
    let count = 0;
    let chars = 0;
    for (let index = (view.startIndex ?? 0) - 1; index >= 0; index -= 1) {
      const message = source[index];
      if (!visible(message)) {
        continue;
      }
      const weight = pinkieHistoryMessageWeight(message);
      if (count && chars + weight > PAGE_CHARS) {
        return false;
      }
      count += 1;
      chars += weight;
      if (count >= PAGE_ROWS) {
        return false;
      }
    }
    return true;
  };
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const previous = (event: Event) => {
    stop(event);
    if (pending.has(pane) || pane.state !== state || loading) {
      return;
    }
    const prefetchBoundary = needsBoundaryPage();
    if (view.hasPrevious && !prefetchBoundary) {
      pinkieNavigateHistory(pane, options, "previous");
      return;
    }
    if (!canFetch) {
      return;
    }
    const firstKey = pinkieHistoryMessageKey(view.source?.[view.startIndex ?? 0]);
    pending.add(pane);
    failures.delete(pane);
    pane.requestUpdate?.();
    void Promise.resolve()
      .then(() => (pinkieGlobals["__laolaoLoadEarlierHistory"] as LoadEarlier)(pane))
      .then((changed) => {
        if (pane.state !== state) {
          return;
        }
        if (changed === false) {
          if (state.chatHistoryPagination?.hasMore === true) {
            failures.add(pane);
          }
          if (prefetchBoundary && view.hasPrevious) {
            pinkieNavigateHistory(pane, options, "previous");
          }
        } else if (changed) {
          const source: unknown[] = Array.isArray(state.chatMessages) ? state.chatMessages : [];
          const at = source.findIndex((message) => pinkieHistoryMessageKey(message) === firstKey);
          if (at > 0) {
            view.startIndex = at;
            pinkieNavigateHistory(pane, options, "previous");
          }
        }
      })
      .catch(() => {
        failures.add(pane);
        if (prefetchBoundary && pane.state === state && view.hasPrevious) {
          pinkieNavigateHistory(pane, options, "previous");
        }
      })
      .finally(() => {
        pending.delete(pane);
        pane.requestUpdate?.();
      });
  };
  const next = (event: Event) => {
    stop(event);
    if (pane.state === state) {
      pinkieNavigateHistory(pane, options, "next");
    }
  };
  const latest = (event: Event) => {
    stop(event);
    if (pane.state === state) {
      pinkieNavigateHistory(pane, options, "latest");
    }
  };
  const earliest = !view.hasPrevious && !canFetch;
  const buttonStyle =
    "flex:0 0 auto;width:auto;min-width:0;height:24px;min-height:24px;padding:0 8px;font-size:12px;line-height:22px;white-space:nowrap;background:transparent;box-shadow:none";
  const label = loading
    ? "正在加载更早消息…"
    : earliest
      ? "已到最早消息"
      : view.hasPrevious
        ? "上一页"
        : failures.has(pane)
          ? "重试加载更早消息"
          : "加载更早消息";
  return html`<nav
    class="pinkie-history-pagination"
    aria-label="聊天记录分页"
    style="position:static;flex:0 0 auto;display:flex;align-items:center;justify-content:center;align-self:center;gap:4px;width:fit-content;max-width:100%;height:28px;min-height:28px;box-sizing:border-box;padding:2px;margin:0 auto 8px;border:0;background:transparent;box-shadow:none"
  >
    <button
      class="btn btn--sm"
      style=${buttonStyle}
      data-pinkie-load-earlier
      title=${earliest ? "已到最早消息" : "查看更早的聊天记录"}
      ?disabled=${loading || earliest}
      @click=${previous}
    >
      ${label}</button
    >${view.browsing
      ? html`<button
            class="btn btn--sm"
            style=${buttonStyle}
            data-pinkie-history-next
            ?disabled=${!view.hasNext}
            @click=${next}
          >
            下一页</button
          ><button
            class="btn btn--sm"
            style=${buttonStyle}
            data-pinkie-history-latest
            @click=${latest}
          >
            回到最近
          </button>`
      : nothing}
  </nav>`;
}

export type TimelineView = {
  open: boolean;
  count: number;
  processDefault?: boolean;
  processChoice?: boolean;
};

// UI state is separate from persisted messages. Lit alone owns body creation
// and disposal; closing a card never removes native template markers by hand.
export function pinkieTimelineView(key: string): TimelineView {
  return boundedEntry(globalMap<TimelineView>("__pinkieTimelineViews"), key, 512, () => ({
    open: false,
    count: 80,
  }));
}

export function pinkieProcessOpen(
  entry: {
    key: string;
    processLive?: boolean;
    processUnfinished?: boolean;
    processOpen?: boolean;
    processJob?: boolean;
  },
  childRunning = false,
): boolean {
  // User 2026-12-28: the process stays on screen while the job is going and
  // folds once it is really done. A click overrides either.
  const view = pinkieTimelineView(entry.key);
  view.processDefault =
    Boolean(entry.processOpen ?? (entry.processLive || entry.processUnfinished)) ||
    Boolean(entry.processJob && childRunning);
  view.open = view.processChoice ?? view.processDefault;
  return view.open;
}

export function pinkieTimelineRows<T>(entry: { key: string }, rows: T[]): T[] {
  const view = pinkieTimelineView(entry.key);
  return view.open ? rows.slice(-view.count) : [];
}

let timelineViewVersion = 0;

export function pinkieTimelineViewVersion(): number {
  return timelineViewVersion;
}

function pinkieTimelineUpdate(target: EventTarget | null, update: () => void): unknown {
  const pane = (target as Element | null)?.closest?.("openclaw-chat-pane") as unknown as
    | HistoryPane
    | null
    | undefined;
  const render = () => {
    update();
    timelineViewVersion += 1;
    if (pane?.requestUpdate) {
      pane.requestUpdate();
    } else {
      pane?.state?.requestUpdate?.();
    }
    return pane?.updateComplete;
  };
  const viewport = pinkieGlobals["__pinkieChatViewport"];
  return viewport?.preserve ? viewport.preserve(pane, render) : render();
}

export function pinkieTimelineToggle(event: Event, key: string): unknown {
  event.preventDefault();
  event.stopPropagation();
  return pinkieTimelineUpdate(event.currentTarget, () => {
    const view = pinkieTimelineView(key);
    view.open = !(view.processChoice ?? (view.processDefault || view.open));
    if ("processDefault" in view) {
      view.processChoice = view.open;
    }
    if (!view.open) {
      view.count = 80;
    }
  });
}

export function pinkieTimelineMore(event: Event, key: string): unknown {
  event.preventDefault();
  event.stopPropagation();
  return pinkieTimelineUpdate(event.currentTarget, () => {
    pinkieTimelineView(key).count += 80;
  });
}

/* ── Tool-run & process-list virtualization state ─────────────────────────── */
export const VIRTUAL_PROCESS_ROW_THRESHOLD = 20;
export const VIRTUAL_PROCESS_WINDOW_SIZE = 16;
export const VIRTUAL_PROCESS_OVERSCAN = 6;
export const VIRTUAL_PROCESS_ESTIMATED_ROW_PX = 36;

export type VirtualToolRunMember = {
  id: string;
  kind: string;
  failed: boolean;
  detail: string;
};

export type VirtualToolRunMeta = {
  key: string;
  members: VirtualToolRunMember[];
};

const openToolRuns = new Set<string>();
const processVirtualWindows = new Map<string, { start: number; end: number; total: number }>();

export function pinkieToolRunIsOpen(key: string): boolean {
  return Boolean(key) && openToolRuns.has(key);
}

export function pinkieSetToolRunOpen(
  key: string,
  open: boolean,
  target?: EventTarget | null,
): boolean {
  if (!key) {
    return false;
  }
  const changed = open ? !openToolRuns.has(key) : openToolRuns.has(key);
  if (open) {
    openToolRuns.add(key);
  } else {
    openToolRuns.delete(key);
  }
  if (changed && target) {
    pinkieTimelineUpdate(target, () => {});
  } else if (changed) {
    timelineViewVersion += 1;
  }
  return open;
}

export function pinkieToggleToolRun(key: string, target?: EventTarget | null): boolean {
  return pinkieSetToolRunOpen(key, !pinkieToolRunIsOpen(key), target);
}

export function pinkieResetOpenToolRuns(): void {
  if (openToolRuns.size || processVirtualWindows.size) {
    openToolRuns.clear();
    processVirtualWindows.clear();
    timelineViewVersion += 1;
  }
}

export function pinkieProcessVirtualWindow(
  cardKey: string,
  total: number,
): { start: number; end: number } {
  if (total <= VIRTUAL_PROCESS_ROW_THRESHOLD) {
    return { start: 0, end: total };
  }
  const saved = processVirtualWindows.get(cardKey);
  if (!saved) {
    const start = Math.max(0, total - VIRTUAL_PROCESS_WINDOW_SIZE);
    return { start, end: total };
  }
  // If the reader was parked at the live tail, keep following new steps smoothly.
  if (saved.end >= saved.total) {
    const start = Math.max(0, total - VIRTUAL_PROCESS_WINDOW_SIZE);
    saved.start = start;
    saved.end = total;
    saved.total = total;
    return { start, end: total };
  }
  const start = Math.max(0, Math.min(saved.start, total - 1));
  const end = Math.max(start + 1, Math.min(saved.end, total));
  saved.start = start;
  saved.end = end;
  saved.total = total;
  return { start, end };
}

export function pinkieSyncProcessVirtualWindows(
  thread: HTMLElement,
  viewportBox: { top: number; bottom: number },
): void {
  const boxes = thread.querySelectorAll<HTMLElement>(
    ".pinkie-process__rows[data-pinkie-virtual-total]",
  );
  if (!boxes.length) {
    return;
  }
  let changed = false;
  for (const box of boxes) {
    const cardKey = box.dataset.pinkieVirtualCard || "";
    const total = Number(box.dataset.pinkieVirtualTotal || 0);
    if (!cardKey || total <= VIRTUAL_PROCESS_ROW_THRESHOLD) {
      continue;
    }
    const rect = box.getBoundingClientRect();
    if (rect.bottom < viewportBox.top - 400 || rect.top > viewportBox.bottom + 400) {
      continue;
    }
    const rowPx = VIRTUAL_PROCESS_ESTIMATED_ROW_PX;
    const relTop = Math.max(0, viewportBox.top - rect.top);
    const relBottom = Math.max(relTop, viewportBox.bottom - rect.top);
    const nextStart = Math.max(0, Math.floor(relTop / rowPx) - VIRTUAL_PROCESS_OVERSCAN);
    const nextEnd = Math.min(
      total,
      Math.max(
        nextStart + VIRTUAL_PROCESS_WINDOW_SIZE,
        Math.ceil(relBottom / rowPx) + VIRTUAL_PROCESS_OVERSCAN,
      ),
    );
    const prev = processVirtualWindows.get(cardKey) ?? {
      start: Number(box.dataset.pinkieVirtualStart || 0),
      end: Number(box.dataset.pinkieVirtualEnd || total),
      total,
    };
    if (
      Math.abs(nextStart - prev.start) >= 3 ||
      Math.abs(nextEnd - prev.end) >= 3 ||
      (nextEnd === total && prev.end !== total) ||
      (nextStart === 0 && prev.start !== 0)
    ) {
      processVirtualWindows.set(cardKey, { start: nextStart, end: nextEnd, total });
      changed = true;
    }
  }
  if (changed) {
    pinkieTimelineUpdate(thread, () => {});
  }
}
