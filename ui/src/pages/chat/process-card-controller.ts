/**
 * K6-12c: wires the pure process-card engine (process-card-helpers.ts,
 * cle-core#42) into live Control UI behavior.
 *
 * Scope of this module (cle-core side only, per the lane brief):
 *   gateway events -> run-state transitions -> a persisted per-card thought
 *   store -> typing-window bookkeeping -> a pure, render-ready snapshot per
 *   card key.
 *
 * Deliberately NOT in scope here (left as a documented follow-up, the same
 * way K6-1's chat-resume.ts left `__pinkieChatViewport` reads optional):
 *   - Filling the `[data-pinkie-thinking]` / `[data-pinkie-status]` DOM slots
 *     that `components/chat-timeline-render.ts` already renders empty, and
 *     the CSS that animates them. That is a separate, visually-verifiable
 *     commit.
 *   - Resolving *which* card is "the live one" from the DOM, the way the
 *     retired `laolao-process-card.js` injection did (it queried
 *     `.chat-group--process[data-pinkie-process][data-live="1"]` elements).
 *     cle-core already computes each turn's process-card key purely, from
 *     message history, in `chat-timeline-project.ts` (`pinkieProcessTurnKey`)
 *     — so the live key belongs there, not in a DOM query. This module takes
 *     that key through the injected `resolveCardKey()` callback instead of
 *     ever touching `document`. Wiring `resolveCardKey` to the real
 *     projection is the next step, once it can be checked against the
 *     actual render tree.
 *
 * No DOM, no CSS, no `window.__*` globals: every external dependency (clock,
 * storage, animation scheduling, the live card key) is injected, exactly
 * like `chat-resume.ts`'s `ChatResumeOptions`.
 */
import {
  computeThoughtHoldMs,
  computeTypeOutWindow,
  appendThoughtBurst,
  parseProcessStore,
  processCardKey,
  processEpisodeKey,
  PROCESS_DEFAULTS,
  processStatusLive,
  processStatusPhrase,
  processStatusState,
  processStatusTime,
  processStickerPath,
  processThoughtLabel,
  processTurnOf,
  processTypingView,
  pruneProcessStore,
  PROCESS_STORE_KEY,
  RUN_IDLE,
  serializeProcessStore,
  shiftTypingWindow,
  startThoughtBurst,
  stopProcessThinking,
  transitionProcessRun,
  shouldAdoptProcessRun,
  type GatewayEventPayload,
  type ProcessRecord,
  type ProcessRunState,
  type ProcessState,
  type ProcessStore,
  type ProcessTransition,
  type TypingWindow,
} from "./process-card-helpers.ts";

export { processCardKey };

export interface ProcessCardOptions {
  /** Current page/pane session key. */
  getSessionKey: () => string;
  /**
   * The key of the process card that should receive live thinking text and
   * the live status pill right now, or "" when none is resolvable yet (e.g.
   * the very first event of a run, before the page's own turn projection has
   * a card for it). Must be pure w.r.t. the caller's own state — never a DOM
   * query. Thinking text received while this returns "" is buffered and
   * flushed into the card as soon as it starts returning a real key.
   */
  resolveCardKey: () => string;
  /** Clock override for tests. */
  now?: () => number;
  /** Storage override; pass `null` to disable persistence entirely. */
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** Called whenever rendered state (store text, run state, typing progress) changes. */
  requestUpdate?: () => void;
  /** Typing-animation frame scheduler override for tests. */
  scheduleFrame?: (callback: () => void) => unknown;
  cancelFrame?: (handle: unknown) => void;
  /** Debounce/hold-expiry timer override for tests. */
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  maxCards?: number;
  maxText?: number;
  /** True while the user prefers reduced motion (typing jumps to the end). */
  reducedMotion?: () => boolean;
}

export type ProcessCardThoughtView = {
  key: string;
  text: string;
  isTyping: boolean;
  live: boolean;
  label: string;
};

export type ProcessCardView = {
  live: boolean;
  state: ProcessState | "";
  phrase: string;
  time: string;
  stickerPath: string;
  thoughts: ProcessCardThoughtView[];
};

export interface ProcessCardController {
  /** Feed one gateway event ("agent" | "session.tool" | "chat" | exec/plugin approval events) through the engine. */
  handleEvent: (event: string, payload: GatewayEventPayload | null | undefined) => void;
  /** Pure snapshot for rendering one card, as of now. */
  getCardView: (cardKey: string) => ProcessCardView;
  /** Cancel pending frame/save/hold timers. Safe to call more than once. */
  dispose: () => void;
}

function parseEpisodeId(id: string): { cardKey: string; index: number } | null {
  const hashIndex = id.lastIndexOf("#");
  if (hashIndex < 0) {
    return null;
  }
  const index = Number(id.slice(hashIndex + 1));
  if (!Number.isFinite(index)) {
    return null;
  }
  return { cardKey: id.slice(0, hashIndex), index };
}

export function createProcessCardController(options: ProcessCardOptions): ProcessCardController {
  const now = options.now ?? (() => Date.now());
  const storage = options.storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  const maxCards = options.maxCards ?? PROCESS_DEFAULTS.MAX_CARDS;
  const maxText = options.maxText ?? PROCESS_DEFAULTS.MAX_TEXT;
  const reducedMotion = options.reducedMotion ?? (() => false);
  const scheduleFrame =
    options.scheduleFrame ??
    ((callback: () => void) =>
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(callback)
        : setTimeout(callback, 16));
  const cancelFrame =
    options.cancelFrame ??
    ((handle: unknown) => {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(handle as number);
      } else {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      }
    });
  const setTimer =
    options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer =
    options.clearTimer ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let disposed = false;
  const run: ProcessRunState = { ...RUN_IDLE };
  const store: ProcessStore = loadStore();
  const keep = new Set<string>();
  const oops = new Set<string>();
  const typing = new Map<string, TypingWindow>();
  const holdTimers = new Map<string, unknown>();
  let doneKey = "";
  let thinkingSince = 0;
  let buffer = "";
  let saveTimer: unknown = null;
  let frameHandle: unknown = null;

  function loadStore(): ProcessStore {
    if (!storage) {
      return {};
    }
    try {
      return parseProcessStore(storage.getItem(PROCESS_STORE_KEY));
    } catch {
      return {};
    }
  }

  function persist(): void {
    if (!storage) {
      return;
    }
    if (saveTimer != null) {
      clearTimer(saveTimer);
    }
    saveTimer = setTimer(() => {
      saveTimer = null;
      pruneProcessStore(store, keep, maxCards);
      try {
        storage.setItem(PROCESS_STORE_KEY, serializeProcessStore(store));
      } catch {
        // Storage full or unavailable: keep the in-memory store, drop persistence silently.
      }
    }, 400);
  }

  function emitUpdate(): void {
    options.requestUpdate?.();
  }

  function recordFor(key: string): ProcessRecord {
    const existing = store[key];
    if (existing) {
      return existing;
    }
    const created: ProcessRecord = { text: "", ms: 0, count: 0, at: now() };
    store[key] = created;
    return created;
  }

  function armFrame(): void {
    if (frameHandle != null) {
      return;
    }
    frameHandle = scheduleFrame(() => {
      frameHandle = null;
      tick();
    });
  }

  function armHoldExpiry(id: string, textLength: number): void {
    if (holdTimers.has(id)) {
      return;
    }
    const handle = setTimer(
      () => {
        holdTimers.delete(id);
        const parsed = parseEpisodeId(id);
        const liveKey = options.resolveCardKey();
        const stillLiveEpisode =
          Boolean(thinkingSince) && parsed !== null && liveKey === parsed.cardKey;
        if (!stillLiveEpisode) {
          typing.delete(id);
        }
        emitUpdate();
      },
      computeThoughtHoldMs(textLength) + 20,
    );
    holdTimers.set(id, handle);
  }

  function tick(): void {
    const nowMs = now();
    const liveKey = options.resolveCardKey();
    let typingNow = false;
    for (const [id, typingWindow] of typing) {
      const parsed = parseEpisodeId(id);
      if (!parsed) {
        typing.delete(id);
        continue;
      }
      const record = store[parsed.cardKey];
      const episode = record?.eps?.[parsed.index];
      if (!episode) {
        typing.delete(id);
        continue;
      }
      const isLastEpisode = parsed.index === record!.eps!.length - 1;
      const thinkingNow = Boolean(thinkingSince) && liveKey === parsed.cardKey && isLastEpisode;
      const view = processTypingView({
        window: typingWindow,
        textLength: episode.text.length,
        holdMs: computeThoughtHoldMs(episode.text.length),
        thinking: thinkingNow,
        nowMs,
      });
      if (view.isTyping) {
        typingNow = true;
        continue;
      }
      if (view.finishedAt && view.finishedAt !== typingWindow.doneAt) {
        typing.set(id, { ...typingWindow, doneAt: view.finishedAt });
        armHoldExpiry(id, episode.text.length);
      } else if (view.dropTyping) {
        typing.delete(id);
      }
    }
    if (typingNow) {
      armFrame();
    }
    emitUpdate();
  }

  function stopThinking(key: string): void {
    if (!thinkingSince) {
      return;
    }
    const record = store[key];
    const spent = Math.max(0, now() - thinkingSince);
    if (record) {
      stopProcessThinking(record, spent);
    }
    thinkingSince = 0;
    persist();
  }

  function appendText(key: string, text: string): void {
    const record = recordFor(key);
    record.turn = processTurnOf(options.getSessionKey(), key);
    const startingNewBurst = !thinkingSince || !record.eps?.length;
    if (startingNewBurst) {
      thinkingSince = run.boundaryAt || now();
      startThoughtBurst({
        record,
        anchor: 0,
        ...(run.boundaryToolId ? { afterTool: run.boundaryToolId } : {}),
      });
    }
    const episodes = record.eps!;
    const index = episodes.length - 1;
    const before = episodes[index].text.length;
    const nowMs = now();
    const existingWindow = typing.get(processEpisodeKey(key, index));
    const { dropped } = appendThoughtBurst({ record, text, maxText });
    const id = processEpisodeKey(key, index);
    const newWindow = computeTypeOutWindow({
      nowMs,
      before: Math.max(0, before - dropped),
      length: episodes[index].text.length,
      current: existingWindow ? shiftTypingWindow(existingWindow, dropped) : null,
      reduced: reducedMotion(),
    });
    typing.set(id, newWindow);
    record.at = nowMs;
    keep.add(key);
    persist();
    armFrame();
  }

  function flushBuffer(): void {
    if (!buffer) {
      return;
    }
    const key = options.resolveCardKey();
    if (!key) {
      return;
    }
    const text = buffer;
    buffer = "";
    appendText(key, text);
  }

  function applyTransition(transition: ProcessTransition, nowMs: number): void {
    switch (transition.kind) {
      case "run-start": {
        run.session = options.getSessionKey();
        run.state = "thinking";
        run.startedAt = nowMs;
        run.boundaryAt = nowMs;
        run.boundaryToolId = "";
        run.doneAt = 0;
        oops.clear();
        emitUpdate();
        return;
      }
      case "finish": {
        const key = options.resolveCardKey();
        if (key) {
          stopThinking(key);
          doneKey = key;
          if (transition.state === "oops") {
            oops.add(key);
          }
        }
        run.state = transition.state;
        run.doneAt = nowMs;
        run.startedAt = 0;
        emitUpdate();
        return;
      }
      case "thinking": {
        if (run.state !== "thinking") {
          run.state = "thinking";
        }
        flushBuffer();
        const key = options.resolveCardKey();
        if (key) {
          appendText(key, transition.text);
        } else {
          buffer += transition.text;
        }
        emitUpdate();
        return;
      }
      case "writing": {
        run.state = "writing";
        emitUpdate();
        return;
      }
      case "tool-start": {
        const key = options.resolveCardKey();
        if (key) {
          stopThinking(key);
        }
        run.state = transition.name === "ask_user" ? "asking" : "working";
        emitUpdate();
        return;
      }
      case "tool-result": {
        run.boundaryAt = nowMs;
        run.boundaryToolId = transition.toolId;
        if (run.state === "working") {
          run.state = "thinking";
        }
        emitUpdate();
        return;
      }
      case "set-state": {
        run.state = transition.state;
        emitUpdate();
        return;
      }
      default:
        break;
    }
  }

  function handleEvent(event: string, payload: GatewayEventPayload | null | undefined): void {
    if (disposed) {
      return;
    }
    flushBuffer();
    const nowMs = now();
    if (shouldAdoptProcessRun({ stream: payload?.stream, run, nowMs })) {
      run.session = options.getSessionKey();
      run.startedAt = nowMs;
      run.boundaryAt = nowMs;
      run.boundaryToolId = "";
    }
    const transition = transitionProcessRun({
      event,
      payload,
      session: options.getSessionKey(),
      run,
    });
    applyTransition(transition, nowMs);
  }

  function getCardView(cardKey: string): ProcessCardView {
    const nowMs = now();
    const record = store[cardKey];
    const liveKey = options.resolveCardKey();
    const isLiveCard = Boolean(run.startedAt) && liveKey === cardKey;
    const live = processStatusLive({
      slotLive: isLiveCard,
      runStartedAt: run.startedAt,
      runKey: liveKey,
      key: cardKey,
    });
    const state = processStatusState({
      key: cardKey,
      live,
      state: run.state,
      doneKey,
      doneAt: run.doneAt,
      oops,
      restoredState: "",
      nowMs,
    });
    const phrase = processStatusPhrase(state);
    const time = processStatusTime({ state, startedAt: run.startedAt, nowMs });
    const stickerPath = state ? processStickerPath(state) : "";
    const episodes = record?.eps ?? [];
    const thoughts: ProcessCardThoughtView[] = episodes.map((episode, index) => {
      const id = processEpisodeKey(cardKey, index);
      const cardTypingWindow = typing.get(id) ?? null;
      const isLastEpisode = index === episodes.length - 1;
      const thinkingNow = Boolean(thinkingSince) && isLiveCard && isLastEpisode;
      const view = processTypingView({
        window: cardTypingWindow,
        textLength: episode.text.length,
        holdMs: computeThoughtHoldMs(episode.text.length),
        thinking: thinkingNow,
        nowMs,
      });
      const label = processThoughtLabel({
        episode,
        recordMs: record?.ms ?? 0,
        recordCount: record?.count ?? 0,
        thinking: thinkingNow,
        thinkingSince,
        nowMs,
      });
      return {
        key: id,
        text: episode.text.slice(0, view.typed),
        isTyping: view.isTyping,
        live: view.live,
        label,
      };
    });
    return { live, state, phrase, time, stickerPath, thoughts };
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (frameHandle != null) {
      cancelFrame(frameHandle);
      frameHandle = null;
    }
    if (saveTimer != null) {
      clearTimer(saveTimer);
      saveTimer = null;
    }
    for (const handle of holdTimers.values()) {
      clearTimer(handle);
    }
    holdTimers.clear();
  }

  return { handleEvent, getCardView, dispose };
}
