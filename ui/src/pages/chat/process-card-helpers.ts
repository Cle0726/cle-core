// Control UI pure process-card helpers (K6-12).
// The process card ("碧琪的工作过程") keeps a per-card thought record, types a
// received thought out over a short window, holds the finished burst briefly
// before folding, and maps the live run state onto a sticker phrase.
// Everything that decides those numbers, words or record shapes lives here as
// a pure function: the same input always produces the same output.
// No DOM, no CSS, no localStorage, no window globals, no Node dependencies.

// ---------- constants ----------

/** localStorage key of the recorded thinking store. */
export const PROCESS_STORE_KEY = "laolao:process-thinking:v1";

export const PROCESS_DEFAULTS = {
  /** Most recent cards kept in the store. */
  MAX_CARDS: 80,
  /** Longest text kept per card (older bursts give up their text first). */
  MAX_TEXT: 32000,
  /** Typewriter speed, characters per second. */
  TYPE_CPS: 120,
  /** Shortest type-out duration, so a single new chunk is still readable. */
  TYPE_MIN: 500,
  /** Longest type-out duration; a huge burst never takes longer than this. */
  TYPE_MAX: 2500,
  /** Reading hold after the burst finished drawing, before it folds. */
  TYPE_HOLD: 1800,
} as const;

export type ProcessState = "thinking" | "working" | "writing" | "asking" | "done" | "oops";

/** Status sticker states, in preload order. */
export const PROCESS_STICKER_STATES = [
  "thinking",
  "working",
  "writing",
  "asking",
  "done",
  "oops",
] as const satisfies readonly ProcessState[];

/** Sticker image path. Absolute: under /settings/… a relative `./` would 404. */
export function processStickerPath(state: ProcessState): string {
  return `/laolao-pinkie-status-${state}.png`;
}

export const PROCESS_PHRASES: Readonly<Record<ProcessState, string>> = {
  thinking: "碧琪在动小脑瓜…",
  working: "碧琪在抛气球干活…",
  writing: "碧琪在比划着回你…",
  asking: "碧琪在等你点头…",
  done: "完成啦！",
  oops: "这一轮停下来了，做到一半的记录都留着",
};

/** Upper bound of the extra hold that long thoughts earn (ms). */
const HOLD_EXTRA_MAX = 1800;
/** Text length a burst can reach before the hold starts growing. */
const HOLD_FREE_CHARS = 300;
/** Characters of extra text that earn one extra millisecond of hold. */
const HOLD_CHARS_PER_MS = 3;
/** The done pill is kept this long after the run ended. */
export const DONE_PILL_MS = 2800;
/** A page that opened mid-run adopts content only after this quiet period. */
const ADOPT_QUIET_MS = 3000;

// ---------- time and text ----------

/**
 * Human duration: rounds to whole seconds (at least 1).
 * Under a minute it reads "N 秒"; whole minutes "N 分钟"; otherwise "M 分 S 秒".
 */
export function formatProcessDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const rest = seconds % 60;
  return rest ? `${Math.floor(seconds / 60)} 分 ${rest} 秒` : `${Math.floor(seconds / 60)} 分钟`;
}

/**
 * How long a finished burst stays readable before it folds:
 * the base hold plus 1 ms per 3 characters beyond 300, capped at +1800 ms.
 */
export function computeThoughtHoldMs(textLength: number): number {
  return (
    PROCESS_DEFAULTS.TYPE_HOLD +
    Math.min(HOLD_EXTRA_MAX, Math.max(0, textLength - HOLD_FREE_CHARS) / HOLD_CHARS_PER_MS)
  );
}

export type TypingWindow = {
  /** Text length already on screen when this burst started. */
  from: number;
  /** Target text length of this burst. */
  to: number;
  /** performance.now() when the burst started. */
  start: number;
  /** Draw duration; 0 means "already fully drawn" (reduced motion). */
  dur: number;
  /** When the burst finished drawing; 0 while still typing. */
  doneAt: number;
};

/**
 * Characters drawn so far by the typewriter.
 * Clamped to [from, to]; a zero duration is treated as 1 ms, so a window
 * started and sampled at the same instant still sits at `from`
 * (reduced motion sets `from === to`, so that case shows everything).
 */
export function computeTypedLength(state: TypingWindow, nowMs: number): number {
  const progress = Math.min(1, Math.max(0, (nowMs - state.start) / (state.dur || 1)));
  return state.from + (state.to - state.from) * progress;
}

/** How long a burst of `count` new characters takes to draw (clamped). */
export function computeTypeDurationMs(count: number): number {
  return Math.min(
    PROCESS_DEFAULTS.TYPE_MAX,
    Math.max(PROCESS_DEFAULTS.TYPE_MIN, (count / PROCESS_DEFAULTS.TYPE_CPS) * 1000),
  );
}

/**
 * The window a new burst starts with. A chunk that arrives mid-draw resumes
 * from the characters already on screen, so only the new text is typed out.
 * `reduced` jumps straight to the end with a zero duration.
 */
export function computeTypeOutWindow(input: {
  nowMs: number;
  before: number;
  length: number;
  current?: TypingWindow | null;
  reduced?: boolean;
}): TypingWindow {
  const from = input.current
    ? Math.min(computeTypedLength(input.current, input.nowMs), input.before)
    : input.before;
  const reduced = input.reduced === true;
  return {
    from: reduced ? input.length : from,
    to: input.length,
    start: input.nowMs,
    dur: reduced ? 0 : computeTypeDurationMs(input.length - from),
    doneAt: 0,
  };
}

/**
 * Slide a window's bounds back after the oldest text was dropped, so the
 * draw continues over the surviving text instead of skipping ahead.
 */
export function shiftTypingWindow(window: TypingWindow, dropped: number): TypingWindow {
  if (!dropped) {
    return window;
  }
  return {
    ...window,
    from: Math.max(0, window.from - dropped),
    to: Math.max(0, window.to - dropped),
  };
}

/** Reset the "finished drawing" stamp so the reading hold starts over. */
export function resetTypingDoneAt(window: TypingWindow): TypingWindow {
  return window.doneAt ? { ...window, doneAt: 0 } : window;
}

/**
 * Windows of one card that finished drawing (they were only holding).
 * The run is over, so settle them now or the label stays 正在思考.
 */
export function settledTypingKeys(
  typing: ReadonlyMap<string, TypingWindow>,
  cardKey: string,
  nowMs: number,
): string[] {
  const prefix = `${cardKey}#`;
  const keys: string[] = [];
  for (const [id, window] of typing) {
    if (id.startsWith(prefix) && computeTypedLength(window, nowMs) >= window.to) {
      keys.push(id);
    }
  }
  return keys;
}

export type ProcessTypingView = {
  /** Characters on screen now. */
  typed: number;
  isTyping: boolean;
  /** Finished drawing, still inside its reading hold. */
  holding: boolean;
  /** Label should read 正在思考 (live burst or still drawing/holding). */
  live: boolean;
  /** doneAt to store back (now when this sample finished the draw). */
  finishedAt: number;
  /** The finished window can be forgotten (hold over, no live thinking). */
  dropTyping: boolean;
};

/**
 * One frame of the typewriter: how much text to show, whether it is still
 * typing or holding, and whether the window is spent.
 */
export function processTypingView(input: {
  window?: TypingWindow | null;
  textLength: number;
  holdMs: number;
  thinking: boolean;
  nowMs: number;
}): ProcessTypingView {
  const window = input.window;
  const typed = window
    ? Math.min(input.textLength, Math.floor(computeTypedLength(window, input.nowMs)))
    : input.textLength;
  const isTyping = typed < input.textLength;
  const finishedAt = window && !isTyping && !window.doneAt ? input.nowMs : (window?.doneAt ?? 0);
  const holding = Boolean(window && !isTyping && input.nowMs - finishedAt < input.holdMs);
  const live = input.thinking || isTyping || holding;
  return {
    typed,
    isTyping,
    holding,
    live,
    finishedAt,
    dropTyping: Boolean(window && !isTyping && !holding && !input.thinking),
  };
}

// ---------- thought records ----------

/** One thinking burst. `anchor` = work rows that existed when it started. */
export type ProcessEpisode = {
  text: string;
  ms: number;
  anchor: number;
  /** Combined pre-segmentation record, rendered as a single episode. */
  legacy?: boolean;
  /** The burst started right after this tool result, whose row was not drawn yet. */
  afterTool?: string;
  pendingTool?: boolean;
};

export type ProcessTurn = {
  session: string;
  id: string;
};

/** Stored per card. Extra keys (e.g. `run`, `fromHistory`) ride along. */
export type ProcessRecord = {
  text: string;
  ms: number;
  count: number;
  at: number;
  eps?: ProcessEpisode[];
  turn?: ProcessTurn;
  run?: string;
  fromHistory?: boolean;
};

/** A record as parsed back from storage: untrusted shape, possibly incomplete. */
export type ProcessStore = Record<string, ProcessRecord>;

/** Build the key of a card's thought record. */
export function processCardKey(session: string, id: string): string {
  return `pinkie:process:${session}:${id}`;
}

/** The product gateway uses the short main alias for some replayed events. */
export function normalizeProcessSessionKey(key: string): string {
  return key === "main" ? "agent:main:main" : key;
}

/** Stable id of one episode inside a card ("<card key>#<index>"). */
export function processEpisodeKey(cardKey: string, index: number): string {
  return `${cardKey}#${index}`;
}

/** Turn metadata derived from a card key. */
export function processTurnOf(session: string, cardKey: string): ProcessTurn {
  return { session, id: cardKey.slice(processCardKey(session, "").length) };
}

/** Segments of a record; an older combined record becomes one legacy episode. */
export function processEpisodesOf(record: ProcessRecord | null | undefined): ProcessEpisode[] {
  if (Array.isArray(record?.eps) && record.eps.length) {
    return record.eps;
  }
  if (record?.text) {
    return [{ text: record.text, ms: record.ms || 0, anchor: 0, legacy: true }];
  }
  return [];
}

/** Combined text of a record's episodes, separated by a blank line. */
export function joinProcessEpisodes(episodes: readonly ProcessEpisode[]): string {
  return episodes.map((episode) => episode.text).join("\n\n");
}

/** Drop the oldest characters of a text, keeping at most `maxText`. */
export function clipProcessText(text: string, maxText: number = PROCESS_DEFAULTS.MAX_TEXT): string {
  return text.slice(-maxText);
}

/**
 * Trim a record's text to `maxText`. The oldest bursts give up their text
 * first; the live burst is trimmed last. Returns the clipped combined text and
 * how many characters were dropped from the live burst (for the typing window).
 */
export function trimProcessRecord(
  record: ProcessRecord,
  maxText: number = PROCESS_DEFAULTS.MAX_TEXT,
): { text: string; dropped: number } {
  if (!Array.isArray(record.eps) || !record.eps.length) {
    const text = clipProcessText(record.text, maxText);
    return { text, dropped: record.text.length - text.length };
  }
  const live = record.eps[record.eps.length - 1];
  let over = record.eps.reduce((sum, episode) => sum + episode.text.length, 0) - maxText;
  for (const episode of record.eps) {
    if (over <= 0 || episode === live) {
      break;
    }
    const cut = Math.min(over, episode.text.length);
    episode.text = episode.text.slice(cut);
    over -= cut;
  }
  const dropped = Math.max(0, over);
  if (dropped) {
    live.text = live.text.slice(dropped);
  }
  return { text: clipProcessText(record.text, maxText), dropped };
}

/** Parse the stored JSON; anything unusable becomes an empty store. */
export function parseProcessStore(raw: string | null | undefined): ProcessStore {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? (parsed as ProcessStore) : {};
  } catch {
    return {};
  }
}

/** Deterministic serialization of the store (insertion order preserved). */
export function serializeProcessStore(store: ProcessStore): string {
  return JSON.stringify(store);
}

/**
 * Keep only the `maxCards` most recently touched records (by `at`, descending)
 * and drop everything else, including from the keep set.
 */
export function pruneProcessStore(
  store: ProcessStore,
  keep: Set<string>,
  maxCards: number = PROCESS_DEFAULTS.MAX_CARDS,
): ProcessStore {
  const keys = Object.keys(store).toSorted((a, b) => (store[b]?.at || 0) - (store[a]?.at || 0));
  for (const key of keys.slice(maxCards)) {
    delete store[key];
    keep.delete(key);
  }
  return store;
}

/**
 * Open a new burst on the record: count it, separate the combined text from
 * the previous burst, and push an empty episode anchored to the current row.
 * A burst that started right after a tool result remembers that call id until
 * the renderer reports where its row landed.
 */
export function startThoughtBurst(input: {
  record: ProcessRecord;
  anchor: number;
  afterTool?: string;
}): number {
  const record = input.record;
  if (!Array.isArray(record.eps)) {
    record.eps = record.text
      ? [{ text: record.text, ms: record.ms || 0, anchor: 0, legacy: true }]
      : [];
  }
  record.count += 1;
  if (record.text) {
    record.text += "\n\n";
  }
  record.eps.push({
    text: "",
    ms: 0,
    anchor: input.anchor,
    ...(input.afterTool ? { afterTool: input.afterTool, pendingTool: true } : {}),
  });
  return record.eps.length - 1;
}

/**
 * Append received text to the current (last) burst and trim to `maxText`.
 * Older bursts give up their text first; the live one is trimmed last.
 * Returns the burst index and how many live characters were dropped.
 */
export function appendThoughtBurst(input: {
  record: ProcessRecord;
  text: string;
  maxText?: number;
}): { index: number; dropped: number } {
  const maxText = input.maxText ?? PROCESS_DEFAULTS.MAX_TEXT;
  const record = input.record;
  if (!Array.isArray(record.eps) || !record.eps.length) {
    startThoughtBurst({ record, anchor: 0 });
  }
  const episodes = record.eps as ProcessEpisode[];
  const index = episodes.length - 1;
  episodes[index].text += input.text;
  record.text = clipProcessText(record.text + input.text, maxText);
  const trimmed = trimProcessRecord(record, maxText);
  record.text = trimmed.text;
  return { index, dropped: trimmed.dropped };
}

/**
 * The burst is over: charge the time spent thinking to the record and its
 * last episode. Returns the new record total.
 */
export function stopProcessThinking(
  record: ProcessRecord | null | undefined,
  spentMs: number,
): number {
  if (!record) {
    return 0;
  }
  const spent = Math.max(0, spentMs);
  record.ms += spent;
  const episode =
    Array.isArray(record.eps) && record.eps.length ? record.eps[record.eps.length - 1] : null;
  if (episode) {
    episode.ms += spent;
  }
  return record.ms;
}

/**
 * Episode key of the burst a stopped stream finished drawing, or null.
 * Its one-second reading hold only starts once thinking stops.
 */
export function processStoppedTypingKey(
  record: ProcessRecord | null | undefined,
  cardKey: string,
): string | null {
  if (!record) {
    return null;
  }
  const index = Array.isArray(record.eps) && record.eps.length ? record.eps.length - 1 : 0;
  return processEpisodeKey(cardKey, index);
}

/**
 * Move a record to a new card key (optimistic → durable swap of one run).
 * Returns the moved record, or null when there is nothing to carry.
 */
export function carryProcessRecord(input: {
  store: ProcessStore;
  from: string;
  to: string;
  session: string;
}): ProcessRecord | null {
  const { store, from, to, session } = input;
  const previous = from ? store[from] : undefined;
  if (!previous?.text || store[to]?.text) {
    return null;
  }
  const moved: ProcessRecord = {
    ...previous,
    eps: previous.eps?.map((episode) => Object.assign({}, episode)),
    turn: processTurnOf(session, to),
  };
  store[to] = moved;
  return moved;
}

/**
 * A run-keyed card adopts the record of its prior position key. No-op when
 * either key is missing, equal, or the new key already has a record.
 */
export function adoptPriorRecord(input: {
  store: ProcessStore;
  prior: string;
  key: string;
  run?: string;
}): ProcessRecord | null {
  const { store, prior, key } = input;
  if (!prior || prior === key || !store[prior] || store[key]) {
    return null;
  }
  const adopted: ProcessRecord = {
    ...store[prior],
    eps: store[prior].eps?.map((episode) => Object.assign({}, episode)),
  };
  if (input.run !== undefined) {
    adopted.run = input.run;
  }
  store[key] = adopted;
  delete store[prior];
  return adopted;
}

/**
 * Look up the record for a card: its own key first, then the key written by an
 * older build (re-keyed into the current session), then any record whose turn
 * metadata names this card. Used to dedupe the same thought across key shapes.
 */
export function findProcessRecord(input: {
  store: ProcessStore;
  key: string;
  legacyKey?: string;
  session: string;
}): ProcessRecord | null {
  const { store, key, legacyKey, session } = input;
  const own = store[key];
  if (own?.text) {
    return own;
  }
  const legacy = legacyKey || "";
  const byLegacy =
    store[legacy] || store[legacy.replace("pinkie:process:", `pinkie:process:${session}:`)];
  if (byLegacy?.text) {
    return byLegacy;
  }
  const byTurn = Object.values(store).find(
    (record) =>
      record.turn?.id && key === `pinkie:process:${record.turn.session}:${record.turn.id}`,
  );
  return byTurn?.text ? byTurn : null;
}

/**
 * Fill in the row position of every burst that was waiting for its tool row.
 * Returns whether anything changed (so the caller can persist).
 */
export function resolvePendingToolAnchors(
  record: ProcessRecord | null | undefined,
  anchors: Readonly<Record<string, number>>,
): boolean {
  let resolved = false;
  for (const episode of record?.eps || []) {
    if (
      episode.pendingTool &&
      episode.afterTool !== undefined &&
      Object.hasOwn(anchors, episode.afterTool)
    ) {
      episode.anchor = anchors[episode.afterTool as string];
      episode.pendingTool = false;
      resolved = true;
    }
  }
  return resolved;
}

/**
 * The final history knows row positions more accurately than a live DOM
 * snapshot. Match every episode (never an old combined entry) and adopt the
 * history anchors. Returns whether anything changed.
 */
export function reconcileHistoryAnchors(
  record: ProcessRecord | null | undefined,
  history: readonly { text: string; anchor: number }[],
  live: boolean,
): boolean {
  if (live || !history.length || !Array.isArray(record?.eps)) {
    return false;
  }
  const episodes = record.eps;
  if (
    history.length !== episodes.length ||
    !history.every(
      (entry, index) =>
        !episodes[index].legacy &&
        String(entry.text).trim() === String(episodes[index].text).trim(),
    )
  ) {
    return false;
  }
  let changed = false;
  history.forEach((entry, index) => {
    if (episodes[index].anchor !== entry.anchor) {
      episodes[index].anchor = entry.anchor;
      changed = true;
    }
  });
  return changed;
}

/** Whether a record still has visible thinking text (episodes or combined). */
export function hasProcessThinking(record: ProcessRecord | null | undefined): boolean {
  if (!record) {
    return false;
  }
  if (String(record.text || "").trim().length > 0) {
    return true;
  }
  return (
    Array.isArray(record.eps) &&
    record.eps.some((episode) => String(episode?.text || "").trim().length > 0)
  );
}

// ---------- gateway events ----------

export type GatewayEventPayload = {
  runId?: unknown;
  stream?: string;
  sessionKey?: string;
  state?: unknown;
  data?: {
    phase?: string;
    delta?: unknown;
    text?: unknown;
    name?: unknown;
    toolCallId?: unknown;
    tool_call_id?: unknown;
    callId?: unknown;
    aborted?: unknown;
    stopReason?: unknown;
  };
};

export type ProcessRunState = {
  /** Current state, "" before the first event. */
  state: ProcessState | "";
  session: string;
  /** Started at (epoch ms); 0 when no run is live. */
  startedAt: number;
  /** When the model last started a new call (turn start, tool result). */
  boundaryAt: number;
  boundaryToolId: string;
  /** When the run finished (epoch ms); 0 before the first finish. */
  doneAt: number;
};

export type ProcessTransition =
  | { kind: "none" }
  | { kind: "run-start" }
  | { kind: "finish"; state: "done" | "oops" }
  | { kind: "thinking"; text: string }
  | { kind: "writing" }
  | { kind: "tool-start"; name: string }
  | { kind: "tool-result"; toolId: string }
  | { kind: "set-state"; state: "asking" | "working" };

export const RUN_IDLE: ProcessRunState = {
  state: "",
  session: "",
  startedAt: 0,
  boundaryAt: 0,
  boundaryToolId: "",
  doneAt: 0,
};

/**
 * Whether a content/tool event should adopt a run whose lifecycle.start the
 * page missed (opened mid-run). Only after a quiet period so the tail of a
 * just-finished run is not mistaken for a new one.
 */
export function shouldAdoptProcessRun(input: {
  stream: string | undefined;
  run: Pick<ProcessRunState, "startedAt" | "doneAt">;
  nowMs: number;
}): boolean {
  return (
    !input.run.startedAt &&
    input.nowMs - input.run.doneAt > ADOPT_QUIET_MS &&
    ["thinking", "assistant", "tool"].includes(String(input.stream))
  );
}

/**
 * The transition one gateway event asks for. Pure: the caller applies it.
 * `session` is the page's session; `run` is the current run bookkeeping.
 */
export function transitionProcessRun(input: {
  event: string;
  payload: GatewayEventPayload | null | undefined;
  session: string;
  run: ProcessRunState;
}): ProcessTransition {
  const { event, payload, session, run } = input;
  if (!payload) {
    return { kind: "none" };
  }
  const own =
    !payload.sessionKey ||
    normalizeProcessSessionKey(payload.sessionKey) === normalizeProcessSessionKey(session);

  if (event === "agent" || event === "session.tool") {
    if (!own) {
      return { kind: "none" };
    }
    const data = payload.data || {};
    if (payload.stream === "lifecycle") {
      if (data.phase === "start") {
        // A follow-up while waiting for confirmation keeps the same run.
        if (
          run.state !== "asking" ||
          normalizeProcessSessionKey(run.session) !== normalizeProcessSessionKey(session)
        ) {
          return { kind: "run-start" };
        }
        return { kind: "none" };
      }
      if (data.phase === "end" || data.phase === "error") {
        const aborted = data.aborted === true || /abort|error/i.test(String(data.stopReason || ""));
        return { kind: "finish", state: aborted || data.phase === "error" ? "oops" : "done" };
      }
      return { kind: "none" };
    }
    if (payload.stream === "thinking") {
      const text = String(data.delta ?? data.text ?? "");
      return text ? { kind: "thinking", text } : { kind: "none" };
    }
    if (payload.stream === "assistant") {
      return run.state === "asking" ? { kind: "none" } : { kind: "writing" };
    }
    if (payload.stream === "tool") {
      if (data.phase === "start") {
        return { kind: "tool-start", name: String(data.name ?? "") };
      }
      if (data.phase === "result") {
        return {
          kind: "tool-result",
          toolId: String(data.toolCallId || data.tool_call_id || data.callId || ""),
        };
      }
    }
    return { kind: "none" };
  }

  if (/^(?:exec|plugin)\.approval\.requested$/.test(event)) {
    return own ? { kind: "set-state", state: "asking" } : { kind: "none" };
  }
  if (/^(?:exec|plugin)\.approval\.resolved$/.test(event)) {
    return own && run.state === "asking"
      ? { kind: "set-state", state: "working" }
      : { kind: "none" };
  }
  if (event === "chat" && own && ["aborted", "error"].includes(String(payload.state))) {
    return { kind: "finish", state: "oops" };
  }
  return { kind: "none" };
}

/** State a live card shows: the run state while live, "thinking" as default. */
export function processLiveState(runState: ProcessState | ""): ProcessState {
  return runState || "thinking";
}

/** Whether a status slot belongs to the live run. */
export function processStatusLive(input: {
  slotLive: boolean;
  runStartedAt: number;
  runKey: string;
  key: string;
}): boolean {
  return input.slotLive && (!input.runStartedAt || input.runKey === input.key || !input.runKey);
}

/** Sticker state a status slot shows for the given run bookkeeping. */
export function processStatusState(input: {
  key: string;
  live: boolean;
  state: ProcessState | "";
  doneKey: string;
  doneAt: number;
  oops: ReadonlySet<string>;
  restoredState: string;
  nowMs: number;
}): ProcessState | "" {
  const { key, live, state, doneKey, doneAt, oops, restoredState, nowMs } = input;
  if (oops.has(key)) {
    return "oops";
  }
  if (doneKey === key && state === "done" && nowMs - doneAt < DONE_PILL_MS) {
    return "done";
  }
  if (live) {
    return processLiveState(state);
  }
  return restoredState === "oops" ? "oops" : "";
}

/** A phrase for a status state ("" when there is nothing to show). */
export function processStatusPhrase(state: ProcessState | ""): string {
  return state ? PROCESS_PHRASES[state] : "";
}

/** Label above a thought: live seconds while typing, settled duration once folded. */
export function processThoughtLabel(input: {
  episode: Pick<ProcessEpisode, "ms" | "legacy">;
  recordMs: number;
  recordCount: number;
  thinking: boolean;
  thinkingSince: number;
  nowMs: number;
}): string {
  const { episode, recordMs, recordCount, thinking, thinkingSince, nowMs } = input;
  const ms = (episode.legacy ? recordMs : episode.ms) + (thinking ? nowMs - thinkingSince : 0);
  if (thinking) {
    return `正在思考 · ${Math.round(ms / 1000)}s`;
  }
  const count = episode.legacy && recordCount > 1 ? ` · ${recordCount} 次` : "";
  return `思考了 ${formatProcessDuration(ms || 1000)}${count}`;
}

/** Elapsed-seconds text of the status pill ("" once the run ended or is unknown). */
export function processStatusTime(input: {
  state: ProcessState | "";
  startedAt: number;
  nowMs: number;
}): string {
  if (input.state === "done" || input.state === "oops" || !input.startedAt) {
    return "";
  }
  return `${Math.round((input.nowMs - input.startedAt) / 1000)}s`;
}

/**
 * Which numbered thinking slot (`data-pinkie-thinking-seg`) an episode
 * should render into, given the card's fixed row count. Ported from the
 * DOM-querying `placeFor()` in the legacy injection, as a pure lookup over
 * the segment numbers the Lit template always creates (0..rowCount, plus a
 * tail slot the caller passes as `rowCount`): a pending-tool burst or one
 * past the last row goes to the tail; a legacy/unanchored burst goes to
 * segment 0; otherwise its own anchor if in range, else the tail.
 */
export function resolveThoughtSlotSeg(
  episode: Pick<ProcessEpisode, "anchor" | "legacy" | "pendingTool">,
  rowCount: number,
): number {
  if (episode.pendingTool) {
    return rowCount;
  }
  if (episode.legacy || !episode.anchor) {
    return 0;
  }
  return episode.anchor >= rowCount ? rowCount : episode.anchor;
}
