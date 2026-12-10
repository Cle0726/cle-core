// Control UI tests cover the pure process-card helpers (K6-12).
// Migrated from super-pinkie ui/injections/laolao-process-card.js and its
// tests/process-card-*.test.cjs hotspot locks (sticker path, typing window,
// reading hold, segmented thought storage, run-state mapping).
import { describe, expect, it } from "vitest";
import {
  adoptPriorRecord,
  appendThoughtBurst,
  carryProcessRecord,
  clipProcessText,
  computeThoughtHoldMs,
  computeTypeDurationMs,
  computeTypeOutWindow,
  computeTypedLength,
  findProcessRecord,
  formatProcessDuration,
  hasProcessThinking,
  joinProcessEpisodes,
  parseProcessStore,
  PROCESS_DEFAULTS,
  PROCESS_PHRASES,
  PROCESS_STICKER_STATES,
  PROCESS_STORE_KEY,
  processCardKey,
  processEpisodeKey,
  processEpisodesOf,
  processLiveState,
  processStatusLive,
  processStatusPhrase,
  processStatusState,
  processStatusTime,
  processStickerPath,
  processStoppedTypingKey,
  processThoughtLabel,
  processTurnOf,
  processTypingView,
  pruneProcessStore,
  reconcileHistoryAnchors,
  resetTypingDoneAt,
  resolvePendingToolAnchors,
  resolveThoughtSlotSeg,
  RUN_IDLE,
  serializeProcessStore,
  settledTypingKeys,
  shiftTypingWindow,
  shouldAdoptProcessRun,
  startThoughtBurst,
  stopProcessThinking,
  transitionProcessRun,
  trimProcessRecord,
  type ProcessRecord,
  type ProcessRunState,
  type ProcessStore,
  type TypingWindow,
} from "./process-card-helpers.ts";

const record = (over: Partial<ProcessRecord> = {}): ProcessRecord => ({
  text: "",
  ms: 0,
  count: 0,
  at: 0,
  ...over,
});

const window = (over: Partial<TypingWindow> = {}): TypingWindow => ({
  from: 0,
  to: 100,
  start: 1000,
  dur: 1000,
  doneAt: 0,
  ...over,
});

const run = (over: Partial<ProcessRunState> = {}): ProcessRunState => ({ ...RUN_IDLE, ...over });

// ---------- constants ----------

describe("constants", () => {
  it("keeps the storage key and default limits verbatim", () => {
    expect(PROCESS_STORE_KEY).toBe("laolao:process-thinking:v1");
    expect(PROCESS_DEFAULTS).toEqual({
      MAX_CARDS: 80,
      MAX_TEXT: 32000,
      TYPE_CPS: 120,
      TYPE_MIN: 500,
      TYPE_MAX: 2500,
      TYPE_HOLD: 1800,
    });
  });

  it("lists the six sticker states in preload order", () => {
    expect(PROCESS_STICKER_STATES).toEqual([
      "thinking",
      "working",
      "writing",
      "asking",
      "done",
      "oops",
    ]);
  });

  it("builds sticker paths from the site root", () => {
    // b9b58ad0: a relative "./" 404s under /settings/….
    for (const state of PROCESS_STICKER_STATES) {
      expect(processStickerPath(state)).toBe(`/laolao-pinkie-status-${state}.png`);
    }
  });

  it("keeps every phrase verbatim", () => {
    expect(PROCESS_PHRASES).toEqual({
      thinking: "碧琪在动小脑瓜…",
      working: "碧琪在抛气球干活…",
      writing: "碧琪在比划着回你…",
      asking: "碧琪在等你点头…",
      done: "完成啦！",
      oops: "这一轮停下来了，做到一半的记录都留着",
    });
  });
});

// ---------- duration ----------

describe("formatProcessDuration", () => {
  it("never shows zero seconds", () => {
    expect(formatProcessDuration(0)).toBe("1 秒");
    expect(formatProcessDuration(-500)).toBe("1 秒");
    expect(formatProcessDuration(499)).toBe("1 秒");
  });

  it("rounds to whole seconds under a minute", () => {
    expect(formatProcessDuration(500)).toBe("1 秒");
    expect(formatProcessDuration(1500)).toBe("2 秒");
    expect(formatProcessDuration(59_499)).toBe("59 秒");
  });

  it("switches to minutes at exactly 60 seconds", () => {
    expect(formatProcessDuration(59_500)).toBe("1 分钟");
    expect(formatProcessDuration(60_000)).toBe("1 分钟");
    expect(formatProcessDuration(120_000)).toBe("2 分钟");
  });

  it("shows minutes and seconds when there is a remainder", () => {
    expect(formatProcessDuration(61_000)).toBe("1 分 1 秒");
    expect(formatProcessDuration(90_000)).toBe("1 分 30 秒");
    expect(formatProcessDuration(359_000)).toBe("5 分 59 秒");
  });
});

// ---------- reading hold ----------

describe("computeThoughtHoldMs", () => {
  it("uses the flat base hold up to 300 characters", () => {
    expect(computeThoughtHoldMs(0)).toBe(1800);
    expect(computeThoughtHoldMs(300)).toBe(1800);
  });

  it("grows by one ms per three extra characters", () => {
    expect(computeThoughtHoldMs(303)).toBe(1801);
    expect(computeThoughtHoldMs(600)).toBe(1900);
    expect(computeThoughtHoldMs(1200)).toBe(2100);
  });

  it("caps the extra hold at 1800 ms (3600 ms total)", () => {
    // 300 + 1800*3 = 5700 characters is where the cap is reached.
    expect(computeThoughtHoldMs(5700)).toBe(3600);
    expect(computeThoughtHoldMs(100_000)).toBe(3600);
  });
});

// ---------- typing ----------

describe("computeTypedLength", () => {
  it("returns the start length at the beginning of the window", () => {
    expect(computeTypedLength(window({ from: 10, to: 110, start: 1000, dur: 1000 }), 1000)).toBe(
      10,
    );
  });

  it("interpolates linearly through the middle", () => {
    const w = window({ from: 0, to: 100, start: 1000, dur: 1000 });
    expect(computeTypedLength(w, 1250)).toBe(25);
    expect(computeTypedLength(w, 1500)).toBe(50);
    expect(computeTypedLength(w, 1999)).toBeCloseTo(99.9, 5);
  });

  it("clamps to the target after the duration", () => {
    expect(computeTypedLength(window(), 5000)).toBe(100);
  });

  it("clamps to the start before the window began", () => {
    expect(computeTypedLength(window({ from: 20 }), 0)).toBe(20);
  });

  it("treats dur = 0 as one ms, so a same-instant sample sits at from", () => {
    const reduced = window({ from: 100, to: 100, dur: 0, start: 1000 });
    expect(computeTypedLength(reduced, 1000)).toBe(100);
    expect(computeTypedLength(reduced, 1001)).toBe(100);
  });
});

describe("computeTypeDurationMs", () => {
  it("clamps to the minimum for short bursts", () => {
    expect(computeTypeDurationMs(0)).toBe(500);
    expect(computeTypeDurationMs(12)).toBe(500); // 100 ms at 120 cps
  });

  it("scales with the character count at 120 cps", () => {
    expect(computeTypeDurationMs(60)).toBe(500); // exactly the minimum
    expect(computeTypeDurationMs(120)).toBe(1000);
    expect(computeTypeDurationMs(180)).toBe(1500);
  });

  it("clamps to the maximum for huge bursts", () => {
    expect(computeTypeDurationMs(300)).toBe(2500); // exactly the maximum
    expect(computeTypeDurationMs(5000)).toBe(2500);
  });
});

describe("computeTypeOutWindow", () => {
  it("starts a fresh burst from the previous length", () => {
    const w = computeTypeOutWindow({ nowMs: 2000, before: 0, length: 120 });
    expect(w).toEqual({ from: 0, to: 120, start: 2000, dur: 1000, doneAt: 0 });
  });

  it("resumes from the characters already drawn mid-burst", () => {
    const current = window({ from: 0, to: 60, start: 1000, dur: 1000 });
    // At 1500 ms exactly half of the first 60 chars are drawn.
    const w = computeTypeOutWindow({ nowMs: 1500, before: 60, length: 180, current });
    expect(w.from).toBe(30);
    expect(w.to).toBe(180);
    expect(w.dur).toBe(1250); // 150 new chars / 120 cps = 1250 ms
  });

  it("never starts ahead of the text that was already there", () => {
    const current = window({ from: 0, to: 100, start: 1000, dur: 1000 });
    // Drawn (100) is past `before` (40); start from the before length.
    const w = computeTypeOutWindow({ nowMs: 5000, before: 40, length: 200, current });
    expect(w.from).toBe(40);
  });

  it("jumps straight to the end for reduced motion", () => {
    const current = window({ from: 0, to: 60, start: 1000, dur: 1000 });
    const w = computeTypeOutWindow({
      nowMs: 1200,
      before: 60,
      length: 180,
      current,
      reduced: true,
    });
    expect(w).toEqual({ from: 180, to: 180, start: 1200, dur: 0, doneAt: 0 });
  });
});

describe("shiftTypingWindow", () => {
  it("is a no-op without dropped characters", () => {
    const w = window();
    expect(shiftTypingWindow(w, 0)).toBe(w);
  });

  it("slides both bounds back, never below zero", () => {
    const w = window({ from: 10, to: 110 });
    expect(shiftTypingWindow(w, 5)).toEqual({ ...w, from: 5, to: 105 });
    expect(shiftTypingWindow(w, 50)).toEqual({ ...w, from: 0, to: 60 });
  });
});

describe("resetTypingDoneAt", () => {
  it("clears a finished stamp so the reading hold restarts", () => {
    const w = window({ doneAt: 5000 });
    expect(resetTypingDoneAt(w).doneAt).toBe(0);
  });

  it("returns the same object when it was not finished", () => {
    const w = window({ doneAt: 0 });
    expect(resetTypingDoneAt(w)).toBe(w);
  });
});

describe("processTypingView", () => {
  it("shows everything when there is no window", () => {
    const view = processTypingView({
      window: null,
      textLength: 42,
      holdMs: 1800,
      thinking: false,
      nowMs: 0,
    });
    expect(view).toMatchObject({ typed: 42, isTyping: false, holding: false, live: false });
  });

  it("is typing while the draw is in progress", () => {
    const w = window({ from: 0, to: 100, start: 1000, dur: 1000 });
    const view = processTypingView({
      window: w,
      textLength: 100,
      holdMs: 1800,
      thinking: false,
      nowMs: 1500,
    });
    expect(view).toMatchObject({
      typed: 50,
      isTyping: true,
      holding: false,
      live: true,
      finishedAt: 0,
    });
    expect(view.dropTyping).toBe(false);
  });

  it("stamps finishedAt and holds the finished burst", () => {
    const w = window({ start: 1000, dur: 1000 });
    const view = processTypingView({
      window: w,
      textLength: 100,
      holdMs: 1800,
      thinking: false,
      nowMs: 2000,
    });
    expect(view).toMatchObject({
      typed: 100,
      isTyping: false,
      holding: true,
      live: true,
      finishedAt: 2000,
    });
    expect(view.dropTyping).toBe(false);
  });

  it("drops the window after the hold, unless thinking is live", () => {
    const finished = processTypingView({
      window: window({ doneAt: 2000 }),
      textLength: 100,
      holdMs: 1800,
      thinking: false,
      nowMs: 5000,
    });
    expect(finished).toMatchObject({ holding: false, live: false, dropTyping: true });

    const thinking = processTypingView({
      window: window({ doneAt: 2000 }),
      textLength: 100,
      holdMs: 1800,
      thinking: true,
      nowMs: 5000,
    });
    expect(thinking).toMatchObject({ live: true, dropTyping: false });
  });
});

describe("settledTypingKeys", () => {
  it("collects only this card's finished windows", () => {
    const typing = new Map<string, TypingWindow>([
      [`card#0`, window({ start: 1000, dur: 1000 })],
      [`card#1`, window({ start: 4500, dur: 1000 })],
      [`other#0`, window({ start: 1000, dur: 1000 })],
    ]);
    expect(settledTypingKeys(typing, "card", 5000)).toEqual(["card#0"]);
  });
});

// ---------- records ----------

describe("record keys and episodes", () => {
  it("builds card, episode and turn keys", () => {
    expect(processCardKey("agent:main:test", "run-1")).toBe("pinkie:process:agent:main:test:run-1");
    expect(processEpisodeKey("pinkie:process:s:r", 2)).toBe("pinkie:process:s:r#2");
    expect(processTurnOf("agent:main:test", "pinkie:process:agent:main:test:run-1")).toEqual({
      session: "agent:main:test",
      id: "run-1",
    });
  });

  it("turns an older combined record into one legacy episode", () => {
    expect(processEpisodesOf(record({ text: "old", ms: 700 }))).toEqual([
      { text: "old", ms: 700, anchor: 0, legacy: true },
    ]);
  });

  it("prefers stored episodes over the combined text", () => {
    const eps = [{ text: "a", ms: 0, anchor: 0 }];
    expect(processEpisodesOf(record({ text: "a", eps }))).toBe(eps);
  });

  it("returns nothing for an empty record", () => {
    expect(processEpisodesOf(null)).toEqual([]);
    expect(processEpisodesOf(record())).toEqual([]);
  });

  it("joins episodes with a blank line", () => {
    expect(
      joinProcessEpisodes([
        { text: "first idea", ms: 0, anchor: 0 },
        { text: "second idea", ms: 0, anchor: 2 },
      ]),
    ).toBe("first idea\n\nsecond idea");
  });
});

describe("clipProcessText / trimProcessRecord", () => {
  it("keeps the newest characters", () => {
    expect(clipProcessText("abcdef", 3)).toBe("def");
    expect(clipProcessText("abc", 10)).toBe("abc");
  });

  it("trims the combined text of a legacy record", () => {
    const result = trimProcessRecord(record({ text: "abcdef" }), 3);
    expect(result).toEqual({ text: "def", dropped: 3 });
  });

  it("takes text from older bursts before the live one", () => {
    const r = record({
      text: "0123456789",
      eps: [
        { text: "0123", ms: 0, anchor: 0 },
        { text: "456789", ms: 0, anchor: 1 },
      ],
    });
    const result = trimProcessRecord(r, 6);
    // 10 total, keep 6: drop 4 from the older burst, live burst untouched.
    expect(result).toEqual({ text: "456789", dropped: 0 });
    expect(r.eps?.map((ep) => ep.text)).toEqual(["", "456789"]);
  });

  it("trims the live burst last when the older bursts are spent", () => {
    const r = record({
      text: "0123456789",
      eps: [
        { text: "012", ms: 0, anchor: 0 },
        { text: "3456789", ms: 0, anchor: 1 },
      ],
    });
    const result = trimProcessRecord(r, 5);
    // 10 total, keep 5: drop 3 from the old burst, then 2 from the live one.
    expect(result).toEqual({ text: "56789", dropped: 2 });
    expect(r.eps?.map((ep) => ep.text)).toEqual(["", "56789"]);
  });
});

describe("store parse / serialize / prune", () => {
  it("parses valid JSON and tolerates junk", () => {
    expect(parseProcessStore('{"a":{"text":"x"}}')).toEqual({ a: { text: "x" } });
    expect(parseProcessStore("")).toEqual({});
    expect(parseProcessStore(null)).toEqual({});
    expect(parseProcessStore("not json")).toEqual({});
    expect(parseProcessStore("42")).toEqual({});
  });

  it("round-trips through serialize", () => {
    const store: ProcessStore = { a: record({ text: "x", at: 1 }) };
    expect(parseProcessStore(serializeProcessStore(store))).toEqual(store);
  });

  it("keeps the most recently touched cards and drops the rest", () => {
    const store: ProcessStore = {
      old: record({ at: 100 }),
      newest: record({ at: 300 }),
      middle: record({ at: 200 }),
    };
    const keep = new Set(Object.keys(store));
    pruneProcessStore(store, keep, 2);
    expect(Object.keys(store).toSorted()).toEqual(["middle", "newest"]);
    expect(keep).toEqual(new Set(["middle", "newest"]));
  });

  it("treats a missing timestamp as the oldest", () => {
    const store: ProcessStore = {
      untimed: record({ at: 0 }),
      timed: record({ at: 5 }),
    };
    pruneProcessStore(store, new Set(), 1);
    expect(Object.keys(store)).toEqual(["timed"]);
  });
});

describe("bursts", () => {
  it("counts a new burst, separates the combined text and pushes an episode", () => {
    const r = record({
      text: "first",
      ms: 10,
      count: 1,
      eps: [{ text: "first", ms: 10, anchor: 0 }],
    });
    const index = startThoughtBurst({ record: r, anchor: 2 });
    expect(index).toBe(1);
    expect(r.count).toBe(2);
    expect(r.text).toBe("first\n\n");
    expect(r.eps?.[1]).toEqual({ text: "", ms: 0, anchor: 2 });
  });

  it("seeds episodes from a legacy combined record", () => {
    const r = record({ text: "legacy", ms: 5, count: 1 });
    startThoughtBurst({ record: r, anchor: 0 });
    expect(r.eps?.[0]).toEqual({ text: "legacy", ms: 5, anchor: 0, legacy: true });
  });

  it("remembers a pending tool anchor", () => {
    const r = record();
    startThoughtBurst({ record: r, anchor: 0, afterTool: "call-1" });
    expect(r.eps?.[0]).toEqual({
      text: "",
      ms: 0,
      anchor: 0,
      afterTool: "call-1",
      pendingTool: true,
    });
  });

  it("appends text to the current burst and the combined text", () => {
    const r = record();
    startThoughtBurst({ record: r, anchor: 0 });
    const result = appendThoughtBurst({ record: r, text: "hello" });
    expect(result).toEqual({ index: 0, dropped: 0 });
    expect(r.eps?.[0].text).toBe("hello");
    expect(r.text).toBe("hello");
  });

  it("trims over the text limit and reports the live drop", () => {
    const r = record({ text: "abcdef", eps: [{ text: "abcdef", ms: 0, anchor: 0 }] });
    const result = appendThoughtBurst({ record: r, text: "ghij", maxText: 6 });
    // 10 total, keep 6: drop 4 from the live burst.
    expect(result).toEqual({ index: 0, dropped: 4 });
    expect(r.eps?.[0].text).toBe("efghij");
    expect(r.text).toBe("efghij");
  });
});

describe("stopProcessThinking", () => {
  it("charges the spent time to the record and the last episode", () => {
    const r = record({ ms: 100, eps: [{ text: "a", ms: 100, anchor: 0 }] });
    expect(stopProcessThinking(r, 250)).toBe(350);
    expect(r.eps?.[0].ms).toBe(350);
  });

  it("tolerates a missing record and negative time", () => {
    expect(stopProcessThinking(null, 500)).toBe(0);
    expect(stopProcessThinking(record(), -10)).toBe(0);
  });

  it("points at the burst whose reading hold must restart", () => {
    expect(
      processStoppedTypingKey(record({ eps: [{ text: "a", ms: 0, anchor: 0 }] }), "card"),
    ).toBe("card#0");
    expect(processStoppedTypingKey(record({ text: "legacy" }), "card")).toBe("card#0");
    expect(processStoppedTypingKey(null, "card")).toBeNull();
  });
});

describe("record migration", () => {
  it("carries a record to the durable key of the same run", () => {
    const store: ProcessStore = {
      optimistic: record({ text: "thought", eps: [{ text: "thought", ms: 0, anchor: 0 }] }),
    };
    const moved = carryProcessRecord({ store, from: "optimistic", to: "durable", session: "s" });
    expect(moved?.text).toBe("thought");
    expect(store.durable.turn).toEqual(processTurnOf("s", "durable"));
    // Episodes are cloned, not shared.
    expect(store.durable.eps).not.toBe(store.optimistic.eps);
  });

  it("refuses to overwrite a key that already has text", () => {
    const store: ProcessStore = { from: record({ text: "a" }), to: record({ text: "b" }) };
    expect(carryProcessRecord({ store, from: "from", to: "to", session: "s" })).toBeNull();
    expect(store.to.text).toBe("b");
  });

  it("refuses to carry an empty or missing record", () => {
    expect(carryProcessRecord({ store: {}, from: "x", to: "y", session: "s" })).toBeNull();
    const store: ProcessStore = { x: record() };
    expect(carryProcessRecord({ store, from: "x", to: "y", session: "s" })).toBeNull();
  });

  it("adopts a prior position key once", () => {
    const store: ProcessStore = {
      prior: record({ text: "moved", eps: [{ text: "moved", ms: 0, anchor: 0 }] }),
    };
    const adopted = adoptPriorRecord({ store, prior: "prior", key: "run-1", run: "run-1" });
    expect(adopted?.text).toBe("moved");
    expect(adopted?.run).toBe("run-1");
    expect(store.prior).toBeUndefined();
    expect(store["run-1"].text).toBe("moved");
  });

  it("does not adopt when a key already has a record or the keys match", () => {
    const store: ProcessStore = { prior: record({ text: "a" }), key: record({ text: "b" }) };
    expect(adoptPriorRecord({ store, prior: "prior", key: "key" })).toBeNull();
    expect(adoptPriorRecord({ store, prior: "prior", key: "prior" })).toBeNull();
    expect(adoptPriorRecord({ store, prior: "", key: "key" })).toBeNull();
  });
});

describe("findProcessRecord", () => {
  it("prefers the card's own record", () => {
    const store: ProcessStore = { own: record({ text: "own" }) };
    expect(findProcessRecord({ store, key: "own", session: "s" })?.text).toBe("own");
  });

  it("falls back to the legacy key re-keyed into this session", () => {
    const store: ProcessStore = {
      "pinkie:process:s:run-1": record({ text: "rekeyed" }),
    };
    const found = findProcessRecord({
      store,
      key: "pinkie:process:s:run-1",
      legacyKey: "pinkie:process:run-1",
      session: "s",
    });
    expect(found?.text).toBe("rekeyed");
  });

  it("falls back to a record whose turn names this card", () => {
    const store: ProcessStore = {
      elsewhere: record({ text: "turned", turn: { session: "s", id: "run-1" } }),
    };
    const found = findProcessRecord({ store, key: "pinkie:process:s:run-1", session: "s" });
    expect(found?.text).toBe("turned");
  });

  it("returns null when nothing matches", () => {
    expect(findProcessRecord({ store: {}, key: "k", session: "s" })).toBeNull();
  });
});

describe("anchors", () => {
  it("resolves pending tool anchors and reports the change", () => {
    const r = record({
      eps: [{ text: "a", ms: 0, anchor: 0, afterTool: "c1", pendingTool: true }],
    });
    expect(resolvePendingToolAnchors(r, { c1: 3 })).toBe(true);
    expect(r.eps?.[0]).toMatchObject({ anchor: 3, pendingTool: false });
    expect(resolvePendingToolAnchors(r, { c1: 3 })).toBe(false);
  });

  it("leaves anchors that are still unknown pending", () => {
    const r = record({
      eps: [{ text: "a", ms: 0, anchor: 0, afterTool: "c1", pendingTool: true }],
    });
    expect(resolvePendingToolAnchors(r, {})).toBe(false);
    expect(r.eps?.[0].pendingTool).toBe(true);
  });

  it("adopts history anchors when every episode matches", () => {
    const r = record({
      eps: [
        { text: "first", ms: 0, anchor: 0 },
        { text: "second", ms: 0, anchor: 1 },
      ],
    });
    const changed = reconcileHistoryAnchors(
      r,
      [
        { text: "first", anchor: 0 },
        { text: "second", anchor: 2 },
      ],
      false,
    );
    expect(changed).toBe(true);
    expect(r.eps?.[1].anchor).toBe(2);
  });

  it("does not touch a live run or mismatched history", () => {
    const r = record({ eps: [{ text: "first", ms: 0, anchor: 0 }] });
    expect(reconcileHistoryAnchors(r, [{ text: "first", anchor: 5 }], true)).toBe(false);
    expect(reconcileHistoryAnchors(r, [{ text: "other", anchor: 5 }], false)).toBe(false);
    expect(reconcileHistoryAnchors(r, [], false)).toBe(false);
  });
});

describe("hasProcessThinking", () => {
  it("detects combined or episode text, ignoring whitespace", () => {
    expect(hasProcessThinking(record({ text: "x" }))).toBe(true);
    expect(hasProcessThinking(record({ eps: [{ text: "x", ms: 0, anchor: 0 }] }))).toBe(true);
    expect(hasProcessThinking(record({ text: "   " }))).toBe(false);
    expect(hasProcessThinking(null)).toBe(false);
  });
});

// ---------- run state ----------

describe("transitionProcessRun", () => {
  const session = "agent:main:test";

  it("ignores events without a payload", () => {
    expect(transitionProcessRun({ event: "agent", payload: null, session, run: run() })).toEqual({
      kind: "none",
    });
  });

  it("ignores events of another session", () => {
    const result = transitionProcessRun({
      event: "agent",
      payload: { sessionKey: "other", stream: "thinking", data: { delta: "x" } },
      session,
      run: run(),
    });
    expect(result).toEqual({ kind: "none" });
  });

  it("starts a run on lifecycle.start", () => {
    expect(
      transitionProcessRun({
        event: "agent",
        payload: { stream: "lifecycle", data: { phase: "start" } },
        session,
        run: run(),
      }),
    ).toEqual({ kind: "run-start" });
  });

  it("keeps the same run when a follow-up arrives while asking", () => {
    expect(
      transitionProcessRun({
        event: "agent",
        payload: { stream: "lifecycle", data: { phase: "start" } },
        session,
        run: run({ state: "asking", session }),
      }),
    ).toEqual({ kind: "none" });
  });

  it("finishes done on lifecycle.end", () => {
    expect(
      transitionProcessRun({
        event: "agent",
        payload: { stream: "lifecycle", data: { phase: "end" } },
        session,
        run: run({ startedAt: 1 }),
      }),
    ).toEqual({ kind: "finish", state: "done" });
  });

  it("finishes oops on error, abort flag or abort stop reason", () => {
    const finish = (data: Record<string, unknown>) =>
      transitionProcessRun({
        event: "agent",
        payload: { stream: "lifecycle", data },
        session,
        run: run(),
      });
    expect(finish({ phase: "error" })).toEqual({ kind: "finish", state: "oops" });
    expect(finish({ phase: "end", aborted: true })).toEqual({ kind: "finish", state: "oops" });
    expect(finish({ phase: "end", stopReason: "This operation was aborted" })).toEqual({
      kind: "finish",
      state: "oops",
    });
    expect(finish({ phase: "end", stopReason: "error" })).toEqual({
      kind: "finish",
      state: "oops",
    });
  });

  it("emits thinking text from delta, then from text", () => {
    const emit = (data: Record<string, unknown>) =>
      transitionProcessRun({
        event: "agent",
        payload: { stream: "thinking", data },
        session,
        run: run(),
      });
    expect(emit({ delta: "abc" })).toEqual({ kind: "thinking", text: "abc" });
    expect(emit({ text: "xyz" })).toEqual({ kind: "thinking", text: "xyz" });
    expect(emit({})).toEqual({ kind: "none" });
  });

  it("maps assistant and tool events", () => {
    const send = (stream: string, data: Record<string, unknown>) =>
      transitionProcessRun({
        event: "agent",
        payload: { stream, data },
        session,
        run: run(),
      });
    expect(send("assistant", { delta: "x" })).toEqual({ kind: "writing" });
    expect(send("tool", { phase: "start", name: "read" })).toEqual({
      kind: "tool-start",
      name: "read",
    });
    expect(send("tool", { phase: "start", name: "ask_user" })).toEqual({
      kind: "tool-start",
      name: "ask_user",
    });
    expect(send("tool", { phase: "result", toolCallId: "c1" })).toEqual({
      kind: "tool-result",
      toolId: "c1",
    });
    expect(send("tool", { phase: "result", tool_call_id: "c2" })).toEqual({
      kind: "tool-result",
      toolId: "c2",
    });
    expect(send("tool", { phase: "result", callId: "c3" })).toEqual({
      kind: "tool-result",
      toolId: "c3",
    });
    expect(send("tool", {})).toEqual({ kind: "none" });
  });

  it("suppresses assistant writing transition while asking", () => {
    expect(
      transitionProcessRun({
        event: "agent",
        payload: { stream: "assistant", data: { delta: "x" } },
        session,
        run: run({ state: "asking", session }),
      }),
    ).toEqual({ kind: "none" });
  });

  it("maps approval events", () => {
    const send = (event: string, runState: ProcessRunState = run()) =>
      transitionProcessRun({
        event,
        payload: { sessionKey: session },
        session,
        run: runState,
      });
    expect(send("exec.approval.requested")).toEqual({ kind: "set-state", state: "asking" });
    expect(send("plugin.approval.requested")).toEqual({ kind: "set-state", state: "asking" });
    expect(send("exec.approval.resolved", run({ state: "asking" }))).toEqual({
      kind: "set-state",
      state: "working",
    });
    expect(send("exec.approval.resolved", run({ state: "working" }))).toEqual({ kind: "none" });
  });

  it("finishes oops on an aborted or errored chat event", () => {
    const send = (state: unknown) =>
      transitionProcessRun({
        event: "chat",
        payload: { sessionKey: session, state },
        session,
        run: run(),
      });
    expect(send("aborted")).toEqual({ kind: "finish", state: "oops" });
    expect(send("error")).toEqual({ kind: "finish", state: "oops" });
    expect(send("done")).toEqual({ kind: "none" });
  });

  it("ignores unknown events", () => {
    expect(
      transitionProcessRun({
        event: "something",
        payload: { sessionKey: session },
        session,
        run: run(),
      }),
    ).toEqual({ kind: "none" });
  });
});

describe("shouldAdoptProcessRun", () => {
  it("adopts the first content event after the quiet period", () => {
    expect(
      shouldAdoptProcessRun({
        stream: "thinking",
        run: { startedAt: 0, doneAt: 1000 },
        nowMs: 5000,
      }),
    ).toBe(true);
    expect(
      shouldAdoptProcessRun({ stream: "assistant", run: { startedAt: 0, doneAt: 0 }, nowMs: 5000 }),
    ).toBe(true);
    expect(
      shouldAdoptProcessRun({ stream: "tool", run: { startedAt: 0, doneAt: 0 }, nowMs: 5000 }),
    ).toBe(true);
  });

  it("does not adopt a live run, a recent finish or an unrelated stream", () => {
    expect(
      shouldAdoptProcessRun({ stream: "thinking", run: { startedAt: 1, doneAt: 0 }, nowMs: 5000 }),
    ).toBe(false);
    // Exactly 3000 ms after finishing is not yet quiet enough.
    expect(
      shouldAdoptProcessRun({
        stream: "thinking",
        run: { startedAt: 0, doneAt: 2000 },
        nowMs: 5000,
      }),
    ).toBe(false);
    expect(
      shouldAdoptProcessRun({ stream: "lifecycle", run: { startedAt: 0, doneAt: 0 }, nowMs: 5000 }),
    ).toBe(false);
  });
});

describe("processLiveState", () => {
  it("defaults to thinking before the first event", () => {
    expect(processLiveState("")).toBe("thinking");
    expect(processLiveState("working")).toBe("working");
  });
});

describe("processStatusLive", () => {
  it("only treats a slot as live for the current run", () => {
    expect(processStatusLive({ slotLive: true, runStartedAt: 10, runKey: "k", key: "k" })).toBe(
      true,
    );
    expect(processStatusLive({ slotLive: true, runStartedAt: 10, runKey: "other", key: "k" })).toBe(
      false,
    );
    // No run key yet: the only live card is the live one.
    expect(processStatusLive({ slotLive: true, runStartedAt: 10, runKey: "", key: "k" })).toBe(
      true,
    );
    // Refreshed page: no known start time, but the card is marked live.
    expect(processStatusLive({ slotLive: true, runStartedAt: 0, runKey: "", key: "k" })).toBe(true);
    expect(processStatusLive({ slotLive: false, runStartedAt: 10, runKey: "k", key: "k" })).toBe(
      false,
    );
  });
});

describe("processStatusState", () => {
  const base = {
    key: "k",
    live: false,
    state: "" as const,
    doneKey: "",
    doneAt: 0,
    oops: new Set<string>(),
    restoredState: "",
    nowMs: 10_000,
  };

  it("shows the run state while live", () => {
    expect(processStatusState({ ...base, live: true, state: "working" })).toBe("working");
    expect(processStatusState({ ...base, live: true, state: "" })).toBe("thinking");
  });

  it("keeps the done pill for 2800 ms", () => {
    expect(
      processStatusState({ ...base, state: "done", doneKey: "k", doneAt: 9000, nowMs: 10_000 }),
    ).toBe("done");
    expect(
      processStatusState({ ...base, state: "done", doneKey: "k", doneAt: 7000, nowMs: 10_000 }),
    ).toBe("");
  });

  it("remembers an oops run for its own card", () => {
    expect(processStatusState({ ...base, oops: new Set(["k"]) })).toBe("oops");
    expect(processStatusState({ ...base, restoredState: "oops" })).toBe("oops");
  });

  it("shows nothing for an idle historical card", () => {
    expect(processStatusState(base)).toBe("");
  });
});

describe("phrases and pill time", () => {
  it("returns the phrase of a state, or empty", () => {
    expect(processStatusPhrase("done")).toBe("完成啦！");
    expect(processStatusPhrase("")).toBe("");
  });

  it("shows elapsed seconds only while running", () => {
    expect(processStatusTime({ state: "working", startedAt: 1000, nowMs: 8000 })).toBe("7s");
    expect(processStatusTime({ state: "done", startedAt: 1000, nowMs: 8000 })).toBe("");
    expect(processStatusTime({ state: "oops", startedAt: 1000, nowMs: 8000 })).toBe("");
    // Refreshed page: unknown start, never show a 0s count.
    expect(processStatusTime({ state: "thinking", startedAt: 0, nowMs: 8000 })).toBe("");
  });
});

describe("processThoughtLabel", () => {
  it("counts live seconds while thinking", () => {
    const label = processThoughtLabel({
      episode: { ms: 0, legacy: false },
      recordMs: 0,
      recordCount: 1,
      thinking: true,
      thinkingSince: 2000,
      nowMs: 5500,
    });
    expect(label).toBe("正在思考 · 4s");
  });

  it("shows the settled duration once folded", () => {
    const label = processThoughtLabel({
      episode: { ms: 65_000, legacy: false },
      recordMs: 65_000,
      recordCount: 1,
      thinking: false,
      thinkingSince: 0,
      nowMs: 0,
    });
    expect(label).toBe("思考了 1 分 5 秒");
  });

  it("falls back to one second and appends the legacy repeat count", () => {
    const label = processThoughtLabel({
      episode: { ms: 0, legacy: true },
      recordMs: 0,
      recordCount: 3,
      thinking: false,
      thinkingSince: 0,
      nowMs: 0,
    });
    expect(label).toBe("思考了 1 秒 · 3 次");
  });

  it("does not append a repeat count for a single legacy burst", () => {
    const label = processThoughtLabel({
      episode: { ms: 4000, legacy: true },
      recordMs: 4000,
      recordCount: 1,
      thinking: false,
      thinkingSince: 0,
      nowMs: 0,
    });
    expect(label).toBe("思考了 4 秒");
  });
});

describe("thought slot segment", () => {
  it("holds an unbound tool burst in the tail even with a valid earlier anchor", () => {
    expect(resolveThoughtSlotSeg({ anchor: 1, pendingTool: true }, 4)).toBe(4);
  });
  it("clamps beyond the visible rows, while retaining the last in-range anchor", () => {
    expect(resolveThoughtSlotSeg({ anchor: 3 }, 4)).toBe(3);
    expect(resolveThoughtSlotSeg({ anchor: 4 }, 4)).toBe(4);
    expect(resolveThoughtSlotSeg({ anchor: 7 }, 4)).toBe(4);
  });
});
