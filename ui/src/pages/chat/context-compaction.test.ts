// Control UI tests cover context usage estimation and compaction state machines.
import { describe, expect, it } from "vitest";
import {
  applyLiveMessage,
  beginCompactionState,
  COMPACTION_COMPLETE_MS,
  COMPACTION_MAX_AGE_MS,
  COMPACTION_STATE_PREFIX,
  compactionNoticeCopy,
  compactionStorageKey,
  contextCapacity,
  contextRows,
  contextViewerAmountText,
  contextViewerAria,
  contextViewerCompactButton,
  contextViewerHeadTitle,
  contextViewerLevel,
  contextViewerNotes,
  contextViewerPercentText,
  contextViewerSourceText,
  contextViewerUsedText,
  describeThreshold,
  estimateTokens,
  finishCompactionState,
  formatTokens,
  isCompactableSessionKey,
  mergeCompactionAfterTokens,
  mergeCompactionBaseline,
  metreRows,
  promptTokensOf,
  readCompactionState,
  reconcileCompactionState,
  reduceCompactionEvent,
  resolveCapacityWithLiveUsage,
  saveCompactionState,
  sharePercent,
  shortTokens,
  type CompactionState,
  type CompactionStorage,
  type ContextCapacity,
} from "./context-compaction.ts";

function makeStorage(
  seed: Record<string, string> = {},
): CompactionStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

const KEY = "agent:main:main";

describe("constants", () => {
  it("keeps the persisted state prefix and expiry windows", () => {
    expect(COMPACTION_STATE_PREFIX).toBe("laolao.context-compaction.v1:");
    expect(COMPACTION_COMPLETE_MS).toBe(10_000);
    expect(COMPACTION_MAX_AGE_MS).toBe(15 * 60_000);
    expect(COMPACTION_MAX_AGE_MS).toBe(900_000);
  });

  it("builds the storage key from the encoded session key", () => {
    expect(compactionStorageKey(KEY)).toBe(`${COMPACTION_STATE_PREFIX}agent%3Amain%3Amain`);
    expect(compactionStorageKey("agent:main:main")).toBe(
      "laolao.context-compaction.v1:agent%3Amain%3Amain",
    );
  });
});

describe("isCompactableSessionKey", () => {
  it.each([
    "agent:main:main",
    "agent:project:x",
    "agent:thinking:x",
    "agent:learning:x",
    "agent:unrestricted:x",
    "agent:metre:x",
  ])("accepts %s", (key) => {
    expect(isCompactableSessionKey(key)).toBe(true);
  });

  it.each(["", "main", "agent:work:main", "global", "agent:subagent:x"])("rejects %s", (key) => {
    expect(isCompactableSessionKey(key)).toBe(false);
  });
});

describe("formatTokens", () => {
  it("returns an empty string for nullish or empty values", () => {
    expect(formatTokens(null)).toBe("");
    expect(formatTokens(undefined)).toBe("");
    expect(formatTokens("")).toBe("");
  });

  it("rounds and groups numbers", () => {
    expect(formatTokens(1234.6)).toBe("1,235");
    expect(formatTokens("42")).toBe("42");
    expect(formatTokens(0)).toBe("0");
  });

  it("returns an empty string for non-finite values", () => {
    expect(formatTokens("nope")).toBe("");
    expect(formatTokens(Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("estimateTokens", () => {
  it("uses OpenClaw's chars / 4 estimate", () => {
    expect(estimateTokens(400)).toBe(100);
    expect(estimateTokens(401)).toBe(100);
    expect(estimateTokens(402)).toBe(101);
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens("400")).toBe(100);
    expect(estimateTokens(null)).toBe(0);
    expect(estimateTokens("nope")).toBe(0);
  });
});

describe("shortTokens", () => {
  it("formats small values as rounded integers", () => {
    expect(shortTokens(0)).toBe("0");
    expect(shortTokens(999)).toBe("999");
    expect(shortTokens(999.6)).toBe("1000");
    expect(shortTokens(-5)).toBe("0");
    expect(shortTokens("nope")).toBe("0");
  });

  it("formats thousands with a k suffix and strips .0", () => {
    expect(shortTokens(1000)).toBe("1k");
    expect(shortTokens(1500)).toBe("1.5k");
    expect(shortTokens(12_300)).toBe("12.3k");
    expect(shortTokens(999_999)).toBe("1000k");
  });

  it("formats millions with an M suffix", () => {
    expect(shortTokens(1_000_000)).toBe("1M");
    expect(shortTokens(1_500_000)).toBe("1.5M");
    expect(shortTokens(2_000_000)).toBe("2M");
    expect(shortTokens(1_234_567)).toBe("1.23M");
  });
});

describe("sharePercent", () => {
  it("shows a floor marker for tiny non-zero shares", () => {
    expect(sharePercent(1, 1_000_000)).toBe("<0.1%");
  });

  it("formats normal shares to one decimal", () => {
    expect(sharePercent(50, 100)).toBe("50.0%");
    expect(sharePercent(1, 3)).toBe("33.3%");
  });

  it("returns 0.0% for zero share or a non-positive limit", () => {
    expect(sharePercent(0, 100)).toBe("0.0%");
    expect(sharePercent(5, 0)).toBe("0.0%");
  });
});

describe("contextCapacity", () => {
  it("returns null without a total", () => {
    expect(contextCapacity(null)).toBeNull();
    expect(contextCapacity({})).toBeNull();
    expect(contextCapacity({ totalTokens: null })).toBeNull();
  });

  it("falls back to defaults for the limit", () => {
    expect(contextCapacity({ totalTokens: 50 }, { contextTokens: 200 })).toEqual({
      used: 50,
      limit: 200,
      percent: 25,
      approximate: false,
      compactionBudget: null,
    });
  });

  it("clamps the percentage at 100 and flags stale totals", () => {
    const capacity = contextCapacity({
      totalTokens: 300,
      contextTokens: 200,
      totalTokensFresh: false,
    });
    expect(capacity?.percent).toBe(100);
    expect(capacity?.approximate).toBe(true);
  });

  it("rejects invalid limits and negative usage", () => {
    expect(contextCapacity({ totalTokens: 10, contextTokens: 0 })).toBeNull();
    expect(contextCapacity({ totalTokens: -1, contextTokens: 100 })).toBeNull();
    expect(contextCapacity({ totalTokens: Number.NaN, contextTokens: 100 })).toBeNull();
  });

  it("accepts a matching compaction budget and rejects a mismatched window", () => {
    const matching = contextCapacity({
      totalTokens: 10,
      contextTokens: 100,
      pinkieCompactionBudget: { window: 100, threshold: 80, triggerRatio: 0.8 },
    });
    expect(matching?.compactionBudget).toEqual({ window: 100, threshold: 80, triggerRatio: 0.8 });

    const mismatched = contextCapacity({
      totalTokens: 10,
      contextTokens: 100,
      pinkieCompactionBudget: { window: 200, threshold: 80, triggerRatio: 0.8 },
    });
    expect(mismatched?.compactionBudget).toBeNull();

    const invalid = contextCapacity({
      totalTokens: 10,
      contextTokens: 100,
      pinkieCompactionBudget: { window: 100, threshold: "x", triggerRatio: 0.8 },
    });
    expect(invalid?.compactionBudget).toBeNull();
  });
});

describe("promptTokensOf", () => {
  it("returns 0 for missing or non-object usage", () => {
    expect(promptTokensOf(null)).toBe(0);
    expect(promptTokensOf("x")).toBe(0);
    expect(promptTokensOf({})).toBe(0);
  });

  it("sums input and cache tokens across alias names", () => {
    expect(promptTokensOf({ input: 100, cacheRead: 20, cacheWrite: 5 })).toBe(125);
    expect(promptTokensOf({ inputTokens: 10, cache_read_input_tokens: 3 })).toBe(13);
    expect(promptTokensOf({ prompt_tokens: 7, cache_creation_input_tokens: 2 })).toBe(9);
  });

  it("falls back to total minus output", () => {
    expect(promptTokensOf({ totalTokens: 100, outputTokens: 40 })).toBe(60);
    expect(promptTokensOf({ total: 100, output: 100 })).toBe(0);
    expect(promptTokensOf({ total: 10, output: 20 })).toBe(0);
  });

  it("ignores non-positive and non-finite values", () => {
    expect(promptTokensOf({ input: -5, cacheRead: 4 })).toBe(4);
    expect(promptTokensOf({ input: "x", totalTokens: 50, outputTokens: 10 })).toBe(40);
  });
});

describe("resolveCapacityWithLiveUsage", () => {
  const session = { totalTokens: 900, contextTokens: 1000, hasActiveRun: true };

  it("uses live usage while the run is active", () => {
    const result = resolveCapacityWithLiveUsage({
      key: KEY,
      session,
      liveUsage: { key: KEY, used: 300, at: 1 },
    });
    expect(result.capacity).toMatchObject({ used: 300, limit: 1000, approximate: false });
    expect(result.liveUsage).not.toBeNull();
  });

  it("drops live usage once the run is no longer active", () => {
    const result = resolveCapacityWithLiveUsage({
      key: KEY,
      session: { ...session, hasActiveRun: false },
      liveUsage: { key: KEY, used: 300, at: 1 },
    });
    expect(result.liveUsage).toBeNull();
    expect(result.capacity).toMatchObject({ used: 900 });
  });

  it("ignores live usage from a different session", () => {
    const result = resolveCapacityWithLiveUsage({
      key: KEY,
      session,
      liveUsage: { key: "agent:other:x", used: 300, at: 1 },
    });
    expect(result.capacity).toMatchObject({ used: 900 });
  });

  it("falls back to the stored capacity when live usage cannot form a capacity", () => {
    const result = resolveCapacityWithLiveUsage({
      key: KEY,
      session: { totalTokens: 900, contextTokens: 1000, hasActiveRun: true },
      liveUsage: { key: KEY, used: 300, at: 1 },
    });
    expect(result.capacity?.used).toBe(300);
  });
});

describe("applyLiveMessage", () => {
  const base = {
    currentSessionKey: KEY,
    liveUsage: null,
    usageKey: KEY,
    sessionInfo: null,
    usage: null as ContextCapacity | null,
    now: 1000,
  };

  it("ignores messages from another session or non-assistant roles", () => {
    expect(
      applyLiveMessage({
        ...base,
        payload: { sessionKey: "other", message: { role: "assistant" } },
      }).handled,
    ).toBe(false);
    expect(
      applyLiveMessage({
        ...base,
        payload: { sessionKey: KEY, message: { role: "user", usage: { input: 5 } } },
      }).handled,
    ).toBe(false);
  });

  it("ignores messages without usable usage", () => {
    expect(
      applyLiveMessage({
        ...base,
        payload: { sessionKey: KEY, message: { role: "assistant", usage: {} } },
      }).handled,
    ).toBe(false);
  });

  it("records live usage and resets the cache when the key changes", () => {
    const result = applyLiveMessage({
      ...base,
      usageKey: "old",
      usage: { used: 5, limit: 1000, percent: 1, approximate: false, compactionBudget: null },
      payload: {
        sessionKey: KEY,
        message: { role: "assistant", usage: { input: 250, cacheRead: 50 } },
        session: { contextTokens: 1000 },
      },
    });
    expect(result.handled).toBe(true);
    expect(result.resetFetchedAt).toBe(true);
    expect(result.usageKey).toBe(KEY);
    expect(result.sessionInfo).toBeNull();
    expect(result.liveUsage).toEqual({ key: KEY, used: 300, at: 1000 });
    expect(result.usage).toMatchObject({ used: 300, limit: 1000 });
  });

  it("keeps an existing session context limit when the payload omits one", () => {
    const result = applyLiveMessage({
      ...base,
      usage: { used: 5, limit: 2000, percent: 1, approximate: false, compactionBudget: null },
      payload: {
        sessionKey: KEY,
        message: { role: "assistant", usage: { input: 100 } },
        session: {},
      },
    });
    expect(result.usage).toMatchObject({ used: 100, limit: 2000 });
    expect(result.resetFetchedAt).toBe(false);
  });
});

describe("contextRows", () => {
  const capacity: ContextCapacity = {
    used: 500,
    limit: 1000,
    percent: 50,
    approximate: false,
    compactionBudget: null,
  };

  it("returns only used and free rows without a breakdown", () => {
    expect(contextRows(capacity)).toEqual([
      { id: "messages", label: "已使用", tokens: 500 },
      { id: "free", label: "剩余空间", tokens: 500 },
    ]);
  });

  it("splits the fixed parts out of the conversation total", () => {
    const rows = contextRows(capacity, { tools: 400, rules: 200, files: 0, skills: 0 });
    expect(rows.map((row) => row.id)).toEqual([
      "messages",
      "tools",
      "rules",
      "files",
      "skills",
      "free",
    ]);
    expect(rows.find((row) => row.id === "tools")).toMatchObject({
      label: "工具定义",
      tokens: 100,
    });
    expect(rows.find((row) => row.id === "rules")).toMatchObject({ label: "系统规则", tokens: 50 });
    expect(rows.find((row) => row.id === "messages")?.tokens).toBe(350);
  });

  it("scales fixed parts down when they exceed the stale total", () => {
    const rows = contextRows(
      { ...capacity, used: 50 },
      { tools: 400, rules: 400, files: 0, skills: 0 },
    );
    const tools = rows.find((row) => row.id === "tools");
    const rules = rows.find((row) => row.id === "rules");
    expect((tools?.tokens ?? 0) + (rules?.tokens ?? 0)).toBe(50);
    expect(rows.find((row) => row.id === "messages")?.tokens).toBe(0);
  });

  it("includes counts and the compaction reserve", () => {
    const rows = contextRows(
      {
        ...capacity,
        used: 900,
        compactionBudget: { window: 1000, threshold: 800, triggerRatio: 0.8 },
      },
      { tools: 400, rules: 0, files: 40, skills: 40, toolCount: 3, fileCount: 2, skillCount: 5 },
    );
    expect(rows.find((row) => row.id === "tools")?.count).toBe("3 个");
    expect(rows.find((row) => row.id === "files")?.count).toBe("2 个");
    expect(rows.find((row) => row.id === "skills")?.count).toBe("5 个");
    expect(rows.find((row) => row.id === "reserve")).toEqual({
      id: "reserve",
      label: "自动整理预留",
      tokens: 100,
    });
    expect(rows.find((row) => row.id === "free")?.tokens).toBe(0);
  });

  it("never shows a negative free row", () => {
    const rows = contextRows({ ...capacity, used: 1200 });
    expect(rows.find((row) => row.id === "free")?.tokens).toBe(0);
  });
});

describe("metreRows", () => {
  it("relabels every known row for metre and maps 已使用 to 已写", () => {
    const rows = metreRows([
      { id: "messages", label: "已使用", tokens: 1 },
      { id: "tools", label: "工具定义", tokens: 1 },
      { id: "reserve", label: "自动整理预留", tokens: 1 },
      { id: "free", label: "剩余空间", tokens: 1 },
      { id: "unknown", label: "其他", tokens: 1 },
    ]);
    expect(rows.map((row) => row.label)).toEqual(["已写", "工具", "誊清前留白", "空白", "其他"]);
  });

  it("keeps 对话消息 untouched when it is the conversation row", () => {
    const rows = metreRows([{ id: "messages", label: "对话消息", tokens: 1 }]);
    expect(rows[0]?.label).toBe("对话");
  });
});

describe("viewer copy", () => {
  const capacity: ContextCapacity = {
    used: 300,
    limit: 1000,
    percent: 30,
    approximate: true,
    compactionBudget: { window: 1000, threshold: 800, triggerRatio: 0.8 },
  };

  it("describes the auto-compaction threshold per mode", () => {
    expect(describeThreshold(capacity, false)).toBe("到约 800 令牌（80%）时自动整理");
    expect(describeThreshold(capacity, true)).toBe("写到 80%（约 800 令牌）会自动誊清");
    expect(describeThreshold(null, false)).toBe("");
  });

  it("builds the summary labels", () => {
    expect(contextViewerHeadTitle(true)).toBe("谱纸");
    expect(contextViewerHeadTitle(false)).toBe("上下文");
    expect(contextViewerPercentText(capacity)).toBe("约 30%");
    expect(contextViewerPercentText(null)).toBe("—");
    expect(contextViewerUsedText(capacity, false)).toBe("已使用 约 30%");
    expect(contextViewerUsedText(null, true)).toBe("还没拿到用量");
    expect(contextViewerAmountText(capacity)).toBe("300 / 1k");
    expect(contextViewerAmountText(null)).toBe("");
  });

  it("describes the breakdown source", () => {
    expect(contextViewerSourceText(capacity, { tools: 1 }, false)).toBe("明细为估算");
    expect(contextViewerSourceText(capacity, { tools: 1 }, true)).toBe("细目是估的");
    expect(contextViewerSourceText(capacity, null, false)).toBe("");
    expect(contextViewerSourceText(null, { tools: 1 }, false)).toBe("");
  });

  it("derives the viewer level", () => {
    expect(contextViewerLevel(null)).toBe("");
    expect(contextViewerLevel({ ...capacity, used: 720 })).toBe("high");
    expect(contextViewerLevel({ ...capacity, used: 600, percent: 60 })).toBe("mid");
    expect(contextViewerLevel({ ...capacity, used: 100, percent: 10 })).toBe("low");
  });

  it("builds the accessible summary", () => {
    expect(contextViewerAria(null, "")).toBe("上下文容量：等待用量数据");
    expect(
      contextViewerAria({ ...capacity, approximate: false }, "到约 800 令牌（80%）时自动整理"),
    ).toBe("上下文容量：已用30%，300 / 1,000 令牌；到约 800 令牌（80%）时自动整理");
  });

  it("joins notes per mode", () => {
    expect(
      contextViewerNotes({ ratio: capacity, breakdown: null, metre: false, thresholdText: "T" }),
    ).toBe("用量为估算 · T · 发一条消息后会显示每一类占多少");
    expect(
      contextViewerNotes({
        ratio: capacity,
        breakdown: { tools: 1 },
        metre: true,
        thresholdText: "T",
      }),
    ).toBe("用量是估的\nT\n誊清：把前面的对话浓缩成一页摘要，接着写");
    expect(
      contextViewerNotes({ ratio: null, breakdown: null, metre: false, thresholdText: "" }),
    ).toBe("有用量数据后会自动更新");
    expect(
      contextViewerNotes({ ratio: null, breakdown: null, metre: true, thresholdText: "" }),
    ).toBe("拿到用量后会自己更新");
  });

  it("derives the compact button text and disabled state", () => {
    expect(
      contextViewerCompactButton({
        ratio: capacity,
        metre: false,
        compacting: false,
        streaming: false,
      }),
    ).toEqual({
      text: "现在整理上下文",
      disabled: false,
    });
    expect(
      contextViewerCompactButton({
        ratio: capacity,
        metre: false,
        compacting: true,
        streaming: false,
      }).text,
    ).toBe("正在整理上下文…");
    expect(
      contextViewerCompactButton({
        ratio: capacity,
        metre: false,
        compacting: false,
        streaming: true,
      }).text,
    ).toBe("回复结束后可以整理");
    expect(
      contextViewerCompactButton({
        ratio: null,
        metre: false,
        compacting: false,
        streaming: false,
      }),
    ).toEqual({
      text: "现在整理上下文",
      disabled: true,
    });
    expect(
      contextViewerCompactButton({
        ratio: capacity,
        metre: true,
        compacting: false,
        streaming: false,
      }).text,
    ).toBe("现在誊清");
    expect(
      contextViewerCompactButton({
        ratio: capacity,
        metre: true,
        compacting: true,
        streaming: false,
      }).text,
    ).toBe("正在誊清…");
    expect(
      contextViewerCompactButton({
        ratio: capacity,
        metre: true,
        compacting: false,
        streaming: true,
      }).text,
    ).toBe("这一段奏完再誊清");
  });
});

describe("compactionNoticeCopy", () => {
  const startedAt = 1_000_000;

  it("shows the active copy with an elapsed timer", () => {
    const copy = compactionNoticeCopy(
      { phase: "active", startedAt },
      { metre: false, now: startedAt + 65_000 },
    );
    expect(copy).toEqual({
      message: "正在整理上下文",
      description: "最近内容会保留，历史记录仍可回看。",
      elapsed: "已用时 1:05",
    });
  });

  it("clamps a negative elapsed time to zero", () => {
    const copy = compactionNoticeCopy(
      { phase: "active", startedAt },
      { metre: false, now: startedAt - 5_000 },
    );
    expect(copy.elapsed).toBe("已用时 0:00");
  });

  it("uses the continuation copy for retrying", () => {
    expect(
      compactionNoticeCopy(
        { phase: "retrying", startedAt },
        { metre: false, now: startedAt + 1_000 },
      ),
    ).toEqual({
      message: "整理好了，接着处理～",
      description: "碧琪正在恢复当前任务，工作进度会继续显示。",
      elapsed: "已用时 0:01",
    });
    expect(
      compactionNoticeCopy(
        { phase: "retrying", startedAt },
        { metre: true, now: startedAt + 1_000 },
      ),
    ).toEqual({
      message: "整理好了，接着处理",
      description: "正在恢复当前任务，工作进度会继续显示。",
      elapsed: "已用时 0:01",
    });
  });

  it("summarises a completed compaction with token counts", () => {
    const copy = compactionNoticeCopy(
      { phase: "complete", startedAt, beforeTokens: 12345, afterTokens: 678 },
      { metre: false, now: startedAt + 5_000 },
    );
    expect(copy.message).toBe("对话整理好啦");
    expect(copy.description).toBe("整理前 12,345 → 整理后 678 令牌");
    expect(copy.elapsed).toBe("");
  });

  it("falls back to the retained-content copy when counts are missing", () => {
    const copy = compactionNoticeCopy(
      { phase: "complete", startedAt },
      { metre: false, now: startedAt },
    );
    expect(copy.description).toBe("最近的内容已保留，可以继续当前任务。");
  });

  it("covers the skipped and failed phases", () => {
    expect(
      compactionNoticeCopy({ phase: "skipped", startedAt }, { metre: false, now: startedAt }),
    ).toEqual({
      message: "当前内容暂时不需要整理",
      description: "",
      elapsed: "",
    });
    expect(
      compactionNoticeCopy({ phase: "failed", startedAt }, { metre: false, now: startedAt }),
    ).toEqual({
      message: "这次整理没有完成",
      description: "当前对话仍保留，可以稍后再试。",
      elapsed: "",
    });
  });
});

describe("readCompactionState", () => {
  it("returns null for an empty key or missing state", () => {
    const storage = makeStorage();
    expect(readCompactionState("", storage, 1)).toBeNull();
    expect(readCompactionState(KEY, storage, 1)).toBeNull();
  });

  it("returns null for malformed JSON or a missing startedAt", () => {
    const bad = makeStorage({ [compactionStorageKey(KEY)]: "{not json" });
    expect(readCompactionState(KEY, bad, 1)).toBeNull();
    const noStart = makeStorage({
      [compactionStorageKey(KEY)]: JSON.stringify({ phase: "active" }),
    });
    expect(readCompactionState(KEY, noStart, 1)).toBeNull();
  });

  it("keeps an active state within the max age and drops it after", () => {
    const state: CompactionState = { phase: "active", startedAt: 1_000 };
    const storage = makeStorage({ [compactionStorageKey(KEY)]: JSON.stringify(state) });
    expect(readCompactionState(KEY, storage, 1_000 + COMPACTION_MAX_AGE_MS)).toEqual(state);
    expect(readCompactionState(KEY, storage, 1_000 + COMPACTION_MAX_AGE_MS + 1)).toBeNull();
    expect(storage.data.has(compactionStorageKey(KEY))).toBe(false);
  });

  it("keeps a terminal state within the completion window and drops it after", () => {
    const state: CompactionState = { phase: "complete", startedAt: 1_000, completedAt: 5_000 };
    const storage = makeStorage({ [compactionStorageKey(KEY)]: JSON.stringify(state) });
    expect(readCompactionState(KEY, storage, 5_000 + COMPACTION_COMPLETE_MS)).toEqual(state);
    expect(readCompactionState(KEY, storage, 5_000 + COMPACTION_COMPLETE_MS + 1)).toBeNull();
    expect(storage.data.has(compactionStorageKey(KEY))).toBe(false);
  });

  it("drops a terminal state without a valid completedAt", () => {
    const storage = makeStorage({
      [compactionStorageKey(KEY)]: JSON.stringify({ phase: "failed", startedAt: 1_000 }),
    });
    expect(readCompactionState(KEY, storage, 1_001)).toBeNull();
  });

  it("swallows storage read errors", () => {
    const storage: CompactionStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
      removeItem: () => {},
    };
    expect(readCompactionState(KEY, storage, 1)).toBeNull();
  });
});

describe("saveCompactionState", () => {
  it("serialises the state under the encoded key", () => {
    const storage = makeStorage();
    const state: CompactionState = { phase: "active", startedAt: 1_000 };
    saveCompactionState(KEY, state, storage);
    expect(storage.data.get(compactionStorageKey(KEY))).toBe(JSON.stringify(state));
  });

  it("swallows storage write errors", () => {
    const storage: CompactionStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    expect(() =>
      saveCompactionState(KEY, { phase: "active", startedAt: 1 }, storage),
    ).not.toThrow();
  });
});

describe("beginCompactionState", () => {
  it("returns null without a key", () => {
    expect(beginCompactionState("", { source: "manual", now: 1 })).toBeNull();
  });

  it("starts a fresh manual compaction with a timestamp and captured usage", () => {
    const state = beginCompactionState(KEY, {
      source: "manual",
      now: 5_000,
      usage: { used: 700, limit: 1000, percent: 70, approximate: false, compactionBudget: null },
      usageKey: KEY,
      sessionCompactionCount: 3,
    });
    expect(state).toEqual({
      phase: "active",
      source: "manual",
      runId: "",
      startedAt: 5_000,
      beforeTokens: 700,
      beforeCount: 3,
    });
  });

  it("does not capture usage from another session", () => {
    const state = beginCompactionState(KEY, {
      source: "automatic",
      now: 5_000,
      usage: { used: 700, limit: 1000, percent: 70, approximate: false, compactionBudget: null },
      usageKey: "other",
    });
    expect(state?.beforeTokens).toBeNull();
    expect(state?.beforeCount).toBeNull();
  });

  it("continues an in-flight compaction without resetting its baseline", () => {
    const previous: CompactionState = {
      phase: "retrying",
      source: "automatic",
      runId: "run-1",
      startedAt: 1_000,
      beforeTokens: 600,
      beforeCount: 2,
    };
    const state = beginCompactionState(KEY, { source: "manual", previous, now: 9_000 });
    expect(state).toMatchObject({
      phase: "active",
      source: "automatic",
      runId: "run-1",
      startedAt: 1_000,
      beforeTokens: 600,
      beforeCount: 2,
    });
  });

  it("overrides the runId when a new one is supplied", () => {
    const previous: CompactionState = { phase: "active", runId: "old", startedAt: 1_000 };
    const state = beginCompactionState(KEY, {
      source: "manual",
      previous,
      now: 9_000,
      runId: "new",
    });
    expect(state?.runId).toBe("new");
    expect(state?.startedAt).toBe(1_000);
  });
});

describe("mergeCompactionBaseline", () => {
  const info = {
    key: KEY,
    session: { compactionCount: 4 },
    capacity: { used: 555, limit: 1000, percent: 55, approximate: false, compactionBudget: null },
  };

  it("ignores states for a different start or a terminal phase", () => {
    const state: CompactionState = { phase: "active", startedAt: 1 };
    expect(mergeCompactionBaseline(state, 2, info)).toBe(state);
    expect(mergeCompactionBaseline({ ...state, phase: "complete" }, 1, info)).toEqual({
      phase: "complete",
      startedAt: 1,
    });
    expect(mergeCompactionBaseline(null, 1, info)).toBeNull();
  });

  it("fills missing baselines from the session info", () => {
    const state: CompactionState = {
      phase: "active",
      startedAt: 1,
      beforeTokens: null,
      beforeCount: null,
    };
    expect(mergeCompactionBaseline(state, 1, info)).toMatchObject({
      beforeTokens: 555,
      beforeCount: 4,
    });
  });

  it("does not overwrite an existing baseline", () => {
    const state: CompactionState = {
      phase: "active",
      startedAt: 1,
      beforeTokens: 100,
      beforeCount: 1,
    };
    expect(mergeCompactionBaseline(state, 1, info)).toMatchObject({
      beforeTokens: 100,
      beforeCount: 1,
    });
  });
});

describe("finishCompactionState", () => {
  const previous: CompactionState = { phase: "active", startedAt: 1_000, beforeTokens: 900 };

  it("returns null without a previous state or when already terminal and not final", () => {
    expect(finishCompactionState(null, {}, 5)).toBeNull();
    expect(finishCompactionState({ ...previous, phase: "complete" }, {}, 5)).toBeNull();
    expect(
      finishCompactionState({ ...previous, phase: "failed" }, { completed: true }, 5),
    ).toBeNull();
  });

  it("marks completion with token counts", () => {
    const state = finishCompactionState(
      previous,
      { completed: true, tokensBefore: "800", tokensAfter: 200, message: "done" },
      5_000,
    );
    expect(state).toMatchObject({
      phase: "complete",
      completedAt: 5_000,
      beforeTokens: 800,
      afterTokens: 200,
      message: "done",
    });
  });

  it("marks skipped and failed outcomes", () => {
    expect(finishCompactionState(previous, { outcome: "skipped" }, 5)?.phase).toBe("skipped");
    expect(finishCompactionState(previous, {}, 5)?.phase).toBe("failed");
  });

  it("keeps the previous beforeTokens when no valid new value is given", () => {
    const state = finishCompactionState(
      previous,
      { completed: true, tokensBefore: "nope", tokensAfter: null },
      5,
    );
    expect(state?.beforeTokens).toBe(900);
    expect(state?.afterTokens).toBeNull();
  });

  it("allows a final update over an already terminal state", () => {
    const state = finishCompactionState(
      { ...previous, phase: "complete", completedAt: 1 },
      { outcome: "skipped", final: true },
      9_000,
    );
    expect(state).toMatchObject({ phase: "skipped", completedAt: 9_000 });
  });
});

describe("mergeCompactionAfterTokens", () => {
  it("fills afterTokens only for the matching completion", () => {
    const state: CompactionState = { phase: "complete", startedAt: 1, completedAt: 5 };
    const info = { key: KEY, session: { totalTokens: 321 } };
    expect(mergeCompactionAfterTokens(state, 5, info)).toMatchObject({ afterTokens: 321 });
    expect(mergeCompactionAfterTokens(state, 6, info)).toBeNull();
    expect(mergeCompactionAfterTokens({ ...state, phase: "active" }, 5, info)).toBeNull();
  });

  it("leaves afterTokens untouched without a finite total", () => {
    const state: CompactionState = {
      phase: "complete",
      startedAt: 1,
      completedAt: 5,
      afterTokens: 42,
    };
    expect(mergeCompactionAfterTokens(state, 5, { key: KEY, session: null })?.afterTokens).toBe(42);
  });
});

describe("reconcileCompactionState", () => {
  it("ignores non-active states", () => {
    expect(reconcileCompactionState({ phase: "complete", startedAt: 1 }, null, null)).toBeNull();
    expect(reconcileCompactionState(null, null, null)).toBeNull();
  });

  it("finishes when the compaction count advanced", () => {
    const state: CompactionState = {
      phase: "active",
      startedAt: 1,
      beforeCount: 2,
      beforeTokens: 900,
    };
    const result = reconcileCompactionState(
      state,
      { compactionCount: 3 },
      { used: 900, limit: 1000, percent: 90, approximate: false, compactionBudget: null },
    );
    expect(result).toEqual({ completed: true, tokensBefore: 900, tokensAfter: 900 });
  });

  it("finishes when the used token count dropped", () => {
    const state: CompactionState = {
      phase: "retrying",
      startedAt: 1,
      beforeCount: 2,
      beforeTokens: 900,
    };
    const result = reconcileCompactionState(
      state,
      { compactionCount: 2 },
      { used: 300, limit: 1000, percent: 30, approximate: false, compactionBudget: null },
    );
    expect(result).toEqual({ completed: true, tokensBefore: 900, tokensAfter: 300 });
  });

  it("stays active when neither signal moved", () => {
    const state: CompactionState = {
      phase: "active",
      startedAt: 1,
      beforeCount: 2,
      beforeTokens: 900,
    };
    const result = reconcileCompactionState(
      state,
      { compactionCount: 2 },
      { used: 950, limit: 1000, percent: 95, approximate: false, compactionBudget: null },
    );
    expect(result).toBeNull();
  });
});

describe("reduceCompactionEvent", () => {
  it("ignores events without a compactable session key", () => {
    expect(
      reduceCompactionEvent("agent", { stream: "compaction", data: { phase: "start" } }, null),
    ).toEqual({
      kind: "none",
      refreshUsage: false,
    });
    expect(
      reduceCompactionEvent(
        "agent",
        { sessionKey: "agent:work:main", stream: "compaction", data: { phase: "start" } },
        null,
      ),
    ).toEqual({ kind: "none", refreshUsage: false });
  });

  it("maps session.message to a no-op", () => {
    expect(reduceCompactionEvent("session.message", { sessionKey: KEY }, null)).toEqual({
      kind: "none",
      refreshUsage: false,
    });
  });

  it("finishes a matching retrying run on a terminal event", () => {
    const state: CompactionState = { phase: "retrying", startedAt: 1, runId: "run-1" };
    expect(
      reduceCompactionEvent(
        "agent",
        { sessionKey: KEY, stream: "lifecycle", data: { phase: "end" }, runId: "run-1" },
        state,
      ),
    ).toEqual({ kind: "finish", refreshUsage: true, details: { completed: true } });
  });

  it("only refreshes usage on a terminal event that is not ours", () => {
    const state: CompactionState = { phase: "retrying", startedAt: 1, runId: "run-1" };
    expect(
      reduceCompactionEvent("chat", { sessionKey: KEY, state: "error", runId: "other" }, state),
    ).toEqual({ kind: "none", refreshUsage: true });
  });

  it("begins and finishes a manual session.operation compact", () => {
    expect(
      reduceCompactionEvent(
        "session.operation",
        { sessionKey: KEY, operation: "compact", phase: "start", operationId: "op-1" },
        null,
      ),
    ).toEqual({ kind: "begin", refreshUsage: false, source: "manual", runId: "op-1" });
    expect(
      reduceCompactionEvent(
        "session.operation",
        { sessionKey: KEY, operation: "compact", phase: "end", completed: false, tokensBefore: 10 },
        null,
      ),
    ).toEqual({
      kind: "finish",
      refreshUsage: true,
      details: { completed: false, outcome: "failed", tokensBefore: 10, tokensAfter: undefined },
    });
  });

  it("ignores session.operation phases other than start/end", () => {
    expect(
      reduceCompactionEvent(
        "session.operation",
        { sessionKey: KEY, operation: "compact", phase: "progress" },
        null,
      ),
    ).toEqual({ kind: "none", refreshUsage: false });
  });

  it("ignores agent events that are not the compaction stream", () => {
    expect(
      reduceCompactionEvent("agent", { sessionKey: KEY, stream: "lifecycle", data: {} }, null),
    ).toEqual({
      kind: "none",
      refreshUsage: false,
    });
  });

  it("begins an automatic compaction on the compaction stream", () => {
    expect(
      reduceCompactionEvent(
        "agent",
        { sessionKey: KEY, stream: "compaction", runId: "run-2", data: { phase: "start" } },
        null,
      ),
    ).toEqual({ kind: "begin", refreshUsage: false, source: "automatic", runId: "run-2" });
  });

  it("switches an existing notice to retrying", () => {
    const state: CompactionState = { phase: "active", startedAt: 1, runId: "run-1" };
    expect(
      reduceCompactionEvent(
        "agent",
        {
          sessionKey: KEY,
          stream: "compaction",
          runId: "run-2",
          data: { phase: "end", willRetry: true, completed: true },
        },
        state,
      ),
    ).toEqual({ kind: "retrying", refreshUsage: false, runId: "run-2" });
    expect(
      reduceCompactionEvent(
        "agent",
        {
          sessionKey: KEY,
          stream: "compaction",
          data: { phase: "end", willRetry: true, completed: true },
        },
        null,
      ),
    ).toEqual({ kind: "none", refreshUsage: false });
  });

  it("drops a preflight-skipped notice only while active", () => {
    const active: CompactionState = { phase: "active", startedAt: 1 };
    expect(
      reduceCompactionEvent(
        "agent",
        {
          sessionKey: KEY,
          stream: "compaction",
          data: { phase: "end", preflight: true, skipped: true },
        },
        active,
      ),
    ).toEqual({ kind: "drop", refreshUsage: false });
    expect(
      reduceCompactionEvent(
        "agent",
        {
          sessionKey: KEY,
          stream: "compaction",
          data: { phase: "end", preflight: true, skipped: true },
        },
        { phase: "complete", startedAt: 1 },
      ),
    ).toEqual({ kind: "none", refreshUsage: false });
  });

  it("finishes an automatic compaction on the compaction stream end", () => {
    expect(
      reduceCompactionEvent(
        "agent",
        {
          sessionKey: KEY,
          stream: "compaction",
          data: { phase: "end", completed: true, tokensBefore: 900, tokensAfter: 300 },
        },
        null,
      ),
    ).toEqual({
      kind: "finish",
      refreshUsage: true,
      details: { completed: true, outcome: "", tokensBefore: 900, tokensAfter: 300 },
    });
  });
});
