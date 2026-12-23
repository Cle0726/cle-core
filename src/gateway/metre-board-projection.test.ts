import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  createAdapterEvent,
  createAgentsBridge,
  type AdapterEvent,
  type SessionRuntime,
} from "./agents-bridge/index.js";
import {
  countPendingQuestionsFromEvents,
  estimateLineDelta,
  isInfraErrorEvent,
  projectExternalVoicesFromEvents,
  projectMetreBoardFromEvents,
  type BoardPendingInput,
  type BoardThreadMeta,
  type ProjectMetreBoardInput,
} from "./metre-board-projection.js";
import { createThreadEventStore, type ThreadEventEnvelope } from "./thread-events.js";

function ev(
  overrides: Partial<ThreadEventEnvelope> & { sequence: number; threadId: string; kind: string },
): ThreadEventEnvelope {
  return {
    id: `event-${overrides.sequence}`,
    at: 1000 + overrides.sequence,
    payload: null,
    ...overrides,
  };
}

function forbiddenBrandWords(): string[] {
  // 逐段拼接，避免这些竞品字样本身出现在源码里。
  const parts = [
    ["open", "ai"],
    ["chat", "gpt"],
    ["gem", "ini"],
    ["anth", "ropic"],
    ["mis", "tral"],
    ["lla", "ma"],
    ["code", "max"],
    ["t", "3"],
  ];
  return parts.map(([first, second]) => `${first}${second}`);
}

function sourceText(): string {
  return readFileSync(new URL("./metre-board-projection.ts", import.meta.url), "utf8");
}

describe("estimateLineDelta", () => {
  it("完全相同的内容没有增删", () => {
    expect(estimateLineDelta("a\nb\nc", "a\nb\nc")).toEqual({ added: 0, removed: 0 });
  });

  it("纯追加只算新增行", () => {
    expect(estimateLineDelta("a\nb", "a\nb\nc\nd")).toEqual({ added: 2, removed: 0 });
  });

  it("纯删除只算删除行", () => {
    expect(estimateLineDelta("a\nb\nc", "a")).toEqual({ added: 0, removed: 2 });
  });

  it("替换中间行同时算增删", () => {
    expect(estimateLineDelta("head\nold\ntail", "head\nnew\ntail")).toEqual({
      added: 1,
      removed: 1,
    });
  });

  it("空值与缺失值按空文本处理", () => {
    expect(estimateLineDelta(null, "x")).toEqual({ added: 1, removed: 0 });
    expect(estimateLineDelta(undefined, undefined)).toEqual({ added: 0, removed: 0 });
    expect(estimateLineDelta("x", "")).toEqual({ added: 0, removed: 1 });
  });
});

describe("projectMetreBoardFromEvents 空输入", () => {
  it("无输入返回零占位空快照", () => {
    const snapshot = projectMetreBoardFromEvents({ now: 42 });
    expect(snapshot).toEqual({
      generatedAt: 42,
      voices: [],
      plan: [],
      pending: [],
      changes: [],
      measures: [],
      errors: [],
      infraErrors: [],
      startedAt: null,
      counts: { total: 0, running: 0, done: 0, failed: 0, waiting: 0, returned: 0 },
      phase: "before",
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
      rawCount: 0,
      lastSequence: 0,
      staleVoiceCount: 0,
      stale: false,
    });
  });

  it("空事件数组与 null 输入都返回空快照", () => {
    expect(projectMetreBoardFromEvents({ events: [], now: 1 }).rawCount).toBe(0);
    expect(projectMetreBoardFromEvents(null).voices).toEqual([]);
  });

  it("只用 threads 元数据且无事件时依然为空快照", () => {
    const meta: BoardThreadMeta[] = [{ threadId: "t1", title: "标题" }];
    const snapshot = projectMetreBoardFromEvents({ threads: meta, now: 7 });
    expect(snapshot.voices).toEqual([]);
    expect(snapshot.rawCount).toBe(0);
  });
});

describe("五问逐项投影", () => {
  const flow = [
    ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: { title: "主声部" } }),
    ev({ sequence: 2, threadId: "t1", kind: "tool.call", payload: { tool: "read", path: "a.ts" } }),
    ev({
      sequence: 3,
      threadId: "t1",
      kind: "plan.updated",
      payload: { steps: [{ id: "s1", text: "步一" }] },
    }),
    ev({
      sequence: 4,
      threadId: "t1",
      kind: "agent_patch",
      payload: { path: "a.ts", before: "a\nb", after: "a\nb\nc" },
    }),
    ev({
      sequence: 5,
      threadId: "t1",
      kind: "ask_user",
      payload: { id: "q1", question: "继续吗？" },
    }),
    ev({
      sequence: 6,
      threadId: "t1",
      kind: "llm_output",
      payload: { usage: { inputTokens: 8, outputTokens: 4 } },
    }),
  ];

  it("声部来自派发事件", () => {
    const voice = projectMetreBoardFromEvents({ events: flow }).voices[0];
    expect(voice.threadId).toBe("t1");
    expect(voice.title).toBe("主声部");
    expect(voice.external).toBe(false);
  });

  it("计划来自最近一次 plan.updated", () => {
    expect(projectMetreBoardFromEvents({ events: flow }).plan).toEqual([
      { id: "s1", text: "步一", state: "pending" },
    ]);
  });

  it("待答来自 ask_user", () => {
    expect(projectMetreBoardFromEvents({ events: flow }).pending).toEqual([
      { id: "q1", threadId: "t1", source: "user_question", summary: "继续吗？", createdAt: 1005 },
    ]);
  });

  it("文件变更来自 agent_patch", () => {
    expect(projectMetreBoardFromEvents({ events: flow }).changes).toEqual([
      { threadId: "t1", path: "a.ts", added: 1, removed: 0, at: 1004 },
    ]);
  });

  it("小节时间轴包含关键事件且跳过未知事件", () => {
    const withUnknown = [
      ev({ sequence: 99, threadId: "t1", kind: "totally.unknown", payload: {} }),
      ...flow,
    ];
    const measures = projectMetreBoardFromEvents({ events: withUnknown }).measures;
    const labels = measures.map((m) => m.label);
    expect(labels).toContain("派发");
    expect(labels).toContain("工具调用");
    expect(labels).toContain("提问");
    expect(labels).toContain("文件变更");
    expect(measures.some((m) => m.kind === "totally.unknown")).toBe(false);
  });

  it("用量只来自事件流", () => {
    expect(projectMetreBoardFromEvents({ events: flow }).usage).toEqual({
      inputTokens: 8,
      outputTokens: 4,
      totalTokens: 12,
      points: 0,
    });
  });
});

describe("排序与确定性", () => {
  const events = [
    ev({ sequence: 5, threadId: "t2", kind: "agent_error", payload: { error: "失败" } }),
    ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {} }),
    ev({
      sequence: 3,
      threadId: "t1",
      kind: "plan.updated",
      payload: { steps: [{ id: "old", text: "旧" }] },
    }),
    ev({
      sequence: 4,
      threadId: "t1",
      kind: "plan.updated",
      payload: { steps: [{ id: "new", text: "新" }] },
    }),
    ev({
      sequence: 2,
      threadId: "t1",
      kind: "tool.call",
      payload: { tool: "write", path: "x.ts" },
    }),
  ];

  it("乱序输入按 sequence 升序投影得到同样的快照", () => {
    const forward = projectMetreBoardFromEvents({ events: [...events].toReversed(), now: 10 });
    const backward = projectMetreBoardFromEvents({ events, now: 10 });
    expect(forward).toEqual(backward);
    expect(forward.lastSequence).toBe(5);
    expect(forward.rawCount).toBe(5);
  });

  it("同 sequence 的事件保持输入相对顺序（稳定排序）", () => {
    const tied = [
      ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {} }),
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "plan.updated",
        payload: { steps: [{ text: "先" }] },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events: tied }).plan[0].text).toBe("先");
  });
});

describe("VoiceMark 优先级", () => {
  const marks: Array<["done" | "run" | "fail" | "wait", string]> = [
    ["done", "turn.end"],
    ["run", "dispatch"],
    ["fail", "agent_error"],
    ["wait", "ask_user"],
  ];

  function applyAll(order: number[]): string {
    const events = order.map((index, position) =>
      ev({
        sequence: position + 1,
        threadId: "t1",
        kind: marks[index][1],
        payload: { id: `q${position}` },
      }),
    );
    return projectMetreBoardFromEvents({ events }).voices[0].mark;
  }

  it("wait 覆盖 fail / run / done", () => {
    expect(applyAll([3, 2, 1, 0])).toBe("wait");
  });

  it("fail 覆盖 run / done 但不覆盖 wait", () => {
    expect(applyAll([2, 1, 0])).toBe("fail");
    expect(applyAll([2, 3])).toBe("wait");
  });

  it("run 覆盖 done 但不覆盖更高优先级", () => {
    expect(applyAll([1, 0])).toBe("run");
    expect(applyAll([1, 2])).toBe("fail");
  });

  it("只有结束事件时为 done 且 doing=false", () => {
    const voice = projectMetreBoardFromEvents({
      events: [ev({ sequence: 1, threadId: "t1", kind: "turn.end", payload: {} })],
    }).voices[0];
    expect(voice.mark).toBe("done");
    expect(voice.doing).toBe(false);
  });

  it("run 状态时 doing=true", () => {
    const voice = projectMetreBoardFromEvents({
      events: [ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {} })],
    }).voices[0];
    expect(voice.doing).toBe(true);
  });
});

describe("plan.updated 全量替换", () => {
  it("只取最大 sequence 的计划，兼容 title/status 字段", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "plan.updated",
        payload: {
          steps: [
            { id: "a", title: "旧甲", status: "done" },
            { id: "b", text: "旧乙" },
          ],
        },
      }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "plan.updated",
        payload: { steps: [{ id: "c", text: "新丙", state: "active" }] },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).plan).toEqual([
      { id: "c", text: "新丙", state: "active" },
    ]);
  });

  it("保留 plan 中的 step、状态和纯文字步骤，跳过空项", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "plan.updated",
        payload: {
          turnId: "turn1",
          plan: [
            { step: " 读取配置 ", status: "completed" },
            { step: "校验结果", status: "inProgress" },
            "  整理记录  ",
            "   ",
            { step: 42 },
            { id: "last", text: "交付", step: "备用标题", status: "pending" },
          ],
        },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).plan).toEqual([
      { id: "读取配置", text: "读取配置", state: "done" },
      { id: "校验结果", text: "校验结果", state: "active" },
      { id: "整理记录", text: "整理记录", state: "pending" },
      { id: "last", text: "交付", state: "pending" },
    ]);
  });

  it("无 steps 数组时计划为空", () => {
    expect(
      projectMetreBoardFromEvents({
        events: [ev({ sequence: 1, threadId: "t1", kind: "plan.updated", payload: {} })],
      }).plan,
    ).toEqual([]);
  });
});

describe("pending 待答投影", () => {
  it("ask_user 创建 user_question，message_received 清除对应线程待答", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "ask_user",
        payload: { id: "q1", question: "确认？" },
      }),
      ev({
        sequence: 2,
        threadId: "t2",
        kind: "ask_user",
        payload: { id: "q2", question: "保留？" },
      }),
      ev({ sequence: 3, threadId: "t1", kind: "message_received", payload: { text: "好的" } }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.pending.map((p) => p.id)).toEqual(["q2"]);
  });

  it("pending_request.created/resolved/cancelled 驱动待答生命周期", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "pending_request.created",
        payload: { id: "a1", source: "approval", summary: "授权？" },
      }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "pending_request.created",
        payload: { id: "a2", source: "user_question", summary: "选择？" },
      }),
      ev({ sequence: 3, threadId: "t1", kind: "pending_request.resolved", payload: { id: "a1" } }),
      ev({ sequence: 4, threadId: "t1", kind: "pending_request.cancelled", payload: { id: "a2" } }),
    ];
    expect(projectMetreBoardFromEvents({ events }).pending).toEqual([]);
    expect(
      projectMetreBoardFromEvents({ events: events.filter((e) => e.sequence < 4) }).pending.map(
        (p) => p.id,
      ),
    ).toEqual(["a2"]);
  });

  it("pendingRecords 已定型记录合并去重", () => {
    const records: BoardPendingInput[] = [
      { id: "r1", threadId: "t1", source: "approval", summary: "审批" },
      { id: "r2", threadId: "t1", source: "user_question", summary: "问询" },
      { id: "r1", threadId: "t1", source: "approval", summary: "重复" },
    ];
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "pending_request.created",
        payload: { id: "r1", source: "approval" },
      }),
    ];
    const pending = projectMetreBoardFromEvents({ events, pendingRecords: records }).pending;
    expect(pending.map((p) => p.id)).toEqual(["r1", "r2"]);
    expect(pending[0].summary).toBe("审批");
  });

  it("已解决/已取消的定型记录不进入待答", () => {
    const records: BoardPendingInput[] = [
      { id: "r1", threadId: "t1", state: "resolved" },
      { id: "r2", threadId: "t1", state: "cancelled" },
    ];
    expect(projectMetreBoardFromEvents({ events: [], pendingRecords: records }).pending).toEqual(
      [],
    );
  });

  it("pending_request 按 state 建单并在 resolved/cancelled 时准确清零", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "pending_request",
        payload: { id: "p1", state: "pending", source: "approval", summary: "请授权" },
      }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "pending_request",
        payload: { id: "p2", state: "pending", source: "exec_approval", summary: "再授权" },
      }),
    ];
    const pending = projectMetreBoardFromEvents({ events }).pending;
    expect(pending.map((p) => p.id)).toEqual(["p1", "p2"]);

    const resolved = projectMetreBoardFromEvents({
      events: [
        ...events,
        ev({
          sequence: 3,
          threadId: "t1",
          kind: "pending_request",
          payload: { id: "p1", state: "resolved" },
        }),
      ],
    });
    expect(resolved.pending.map((p) => p.id)).toEqual(["p2"]);

    const cancelled = projectMetreBoardFromEvents({
      events: [
        ...events,
        ev({
          sequence: 3,
          threadId: "t1",
          kind: "pending_request",
          payload: { id: "p1", state: "resolved" },
        }),
        ev({
          sequence: 4,
          threadId: "t1",
          kind: "pending_request",
          payload: { id: "p2", state: "cancelled" },
        }),
      ],
    });
    expect(cancelled.pending).toEqual([]);
  });

  it("pending_request 非 pending 事件不会把声部拉回 wait", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "pending_request",
        payload: { id: "p1", state: "pending", summary: "等待" },
      }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "turn_completed",
        payload: {},
      }),
      ev({
        sequence: 3,
        threadId: "t1",
        kind: "pending_request",
        payload: { id: "p1", state: "resolved", summary: "等待" },
      }),
      ev({
        sequence: 4,
        threadId: "t1",
        kind: "pending_request",
        payload: { id: "p2", state: "cancelled", summary: "取消" },
      }),
      ev({
        sequence: 5,
        threadId: "t1",
        kind: "pending_request",
        payload: { id: "p3", state: "completed", summary: "完成" },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.pending).toEqual([]);
    // The pending event legitimately raised wait; resolved/cancelled/completed
    // events must not raise it again after a terminal mark.
    expect(snapshot.voices[0].requestAt).toBe(1001);
    const withoutPending = projectMetreBoardFromEvents({ events: events.slice(1) });
    expect(withoutPending.voices[0].mark).toBe("done");
  });

  it("approval_request 按 requestId 建单，completed/cancelled 清零且与 pendingRecords 同键不重复", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "approval_request",
        payload: {
          provider: "codex",
          requestId: "claude:t1:raw-1",
          id: "unrelated-payload-id",
          status: "pending",
          tool: "shell",
        },
      }),
    ];
    const records: BoardPendingInput[] = [
      { id: "claude:t1:raw-1", threadId: "t1", source: "approval", summary: "审批" },
    ];
    const pending = projectMetreBoardFromEvents({ events, pendingRecords: records }).pending;
    expect(pending.map((p) => p.id)).toEqual(["claude:t1:raw-1"]);
    expect(pending[0].summary).toBe("审批");

    const withoutRecords = projectMetreBoardFromEvents({ events }).pending;
    expect(withoutRecords.map((p) => p.id)).toEqual(["claude:t1:raw-1"]);
    expect(withoutRecords[0].summary).toBe("shell");

    const done = projectMetreBoardFromEvents({
      events: [
        ...events,
        ev({
          sequence: 2,
          threadId: "t1",
          kind: "approval_request",
          payload: { provider: "codex", requestId: "claude:t1:raw-1", status: "completed" },
        }),
      ],
      pendingRecords: records,
    });
    expect(done.pending).toEqual([]);
    // A completed approval must not raise wait again; the pending event already did.
    expect(done.voices[0].requestAt).toBe(1001);
    expect(
      projectMetreBoardFromEvents({
        events: [
          ev({
            sequence: 1,
            threadId: "t1",
            kind: "approval_request",
            payload: { provider: "codex", requestId: "req-z", status: "completed" },
          }),
        ],
      }).voices[0].mark,
    ).toBe("done");

    const cancelled = projectMetreBoardFromEvents({
      events: [
        ...events,
        ev({
          sequence: 2,
          threadId: "t1",
          kind: "approval_request",
          payload: { provider: "codex", requestId: "claude:t1:raw-1", status: "cancelled" },
        }),
      ],
      pendingRecords: records,
    });
    expect(cancelled.pending).toEqual([]);
  });

  it("approval_request 无摘要时回退等待审批文案", () => {
    const pending = projectMetreBoardFromEvents({
      events: [
        ev({
          sequence: 1,
          threadId: "t1",
          kind: "approval_request",
          payload: { requestId: "req-1", status: "pending" },
        }),
      ],
    }).pending;
    expect(pending).toEqual([
      {
        id: "req-1",
        threadId: "t1",
        source: "approval",
        summary: "等待审批",
        createdAt: 1001,
      },
    ]);
  });

  it("countPendingQuestionsFromEvents 与总谱 user_question 严格同数", () => {
    const events = [
      ev({ sequence: 1, threadId: "t1", kind: "ask_user", payload: { id: "q1" } }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "pending_request.created",
        payload: { id: "a1", source: "approval" },
      }),
      ev({
        sequence: 3,
        threadId: "t2",
        kind: "pending_request.created",
        payload: { id: "q2", source: "user_question" },
      }),
      ev({ sequence: 4, threadId: "t2", kind: "message_received", payload: {} }),
      ev({
        sequence: 5,
        threadId: "t1",
        kind: "pending_request.cancelled",
        payload: { id: "a1" },
      }),
    ];
    const records: BoardPendingInput[] = [
      { id: "r1", threadId: "x3", source: "user_question", summary: "外部" },
    ];
    const snapshotPending = projectMetreBoardFromEvents({
      events,
      pendingRecords: records,
    }).pending.filter((p) => p.source === "user_question");
    expect(countPendingQuestionsFromEvents(events, records)).toBe(snapshotPending.length);
    expect(countPendingQuestionsFromEvents(events, records)).toBe(2);
  });

  it("定型待答记录也会计入徽标（即使没有事件流）", () => {
    expect(
      countPendingQuestionsFromEvents([], [{ id: "x", threadId: "t1", source: "user_question" }]),
    ).toBe(1);
    expect(countPendingQuestionsFromEvents([])).toBe(0);
  });
});

describe("文件变更与行数估算", () => {
  it("tool.call 写文件事件带 before/after 时估算行数", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "tool.call",
        payload: {
          tool: "write_file",
          path: "src/a.ts",
          before: "a\nb",
          after: "a\nb\nc",
        },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).changes).toEqual([
      { threadId: "t1", path: "src/a.ts", added: 1, removed: 0, at: 1001 },
    ]);
  });

  it("tool.result 的 diff 文本也能产出变更", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "tool.result",
        payload: { tool: "apply_patch", diff: "--- a\nx\n-y\n+z\n" },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).changes[0]).toMatchObject({
      added: 1,
      removed: 1,
    });
  });

  it("读文件工具不产生变更记录", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "tool.call",
        payload: { tool: "read_file", path: "a.ts" },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).changes).toEqual([]);
  });

  it("缺少路径时变更记录为空", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "agent_patch",
        payload: { before: "a", after: "b" },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).changes).toEqual([]);
  });
});

describe("业务错误与基础设施错误隔离", () => {
  const infraEvents = [
    ev({
      sequence: 1,
      threadId: "t1",
      kind: "gateway.disconnect",
      payload: { reason: "网络中断" },
    }),
    ev({ sequence: 2, threadId: "t1", kind: "storage.error", payload: {} }),
    ev({ sequence: 3, threadId: "t1", kind: "agent_error", payload: { error: "存储错误" } }),
  ];

  it("isInfraErrorEvent 明确识别网关与存储类事件", () => {
    expect(infraEvents.every((event) => isInfraErrorEvent(event))).toBe(true);
  });

  it("基础设施错误不进入 errors 也不把声部标失败", () => {
    const snapshot = projectMetreBoardFromEvents({ events: infraEvents });
    expect(snapshot.errors).toEqual([]);
    expect(snapshot.voices).toEqual([]);
  });

  it("业务态声部错误进入 errors 并标 fail", () => {
    const events = [
      ev({ sequence: 1, threadId: "t1", kind: "agent_error", payload: { error: "模型调用失败" } }),
      ev({
        sequence: 2,
        threadId: "t2",
        kind: "tool.result",
        payload: { tool: "write", isError: true, error: "写入失败" },
      }),
      ev({ sequence: 3, threadId: "x3", kind: "turn.failed", payload: { reason: "回合失败" } }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.errors).toHaveLength(3);
    expect(snapshot.errors.map((e) => e.kind)).toEqual([
      "agent_error",
      "tool.result",
      "turn.failed",
    ]);
    expect(snapshot.voices.map((v) => v.mark)).toEqual(["fail", "fail", "fail"]);
  });

  it("业务错误不会伪装成基础设施错误", () => {
    const event = ev({
      sequence: 1,
      threadId: "t1",
      kind: "agent_error",
      payload: { error: "模型调用失败" },
    });
    expect(isInfraErrorEvent(event)).toBe(false);
  });
});

describe("用量严格来自事件流", () => {
  it("外部 threads 行的 tokens 不被计入", () => {
    const meta: BoardThreadMeta[] = [{ threadId: "t1", model: "m", provider: "p" }];
    const events = [
      ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {} }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "usage",
        payload: { input_tokens: 5, output_tokens: 2, points: 3 },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events, threads: meta });
    expect(snapshot.usage).toEqual({ inputTokens: 5, outputTokens: 2, totalTokens: 7, points: 3 });
    expect(snapshot.voices[0].usage).toEqual(snapshot.usage);
  });

  it("没有 usage/llm_output 事件时即使有外部行 usage 也为零", () => {
    const meta: BoardThreadMeta[] = [{ threadId: "t1", title: "标题" }];
    const events = [ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {} })];
    expect(projectMetreBoardFromEvents({ events, threads: meta }).usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      points: 0,
    });
  });

  it("counts explicit usage on successful and failed terminals, but not telemetry or infra", () => {
    const threadId = "turn-usage";
    const events = [
      ev({ sequence: 1, threadId, kind: "usage", payload: { inputTokens: 2, outputTokens: 1 } }),
      ev({
        sequence: 2,
        threadId,
        kind: "turn_completed",
        payload: { usage: { inputTokens: 8, outputTokens: 4 } },
      }),
      ev({
        sequence: 3,
        threadId,
        kind: "turn_failed",
        payload: { usage: { inputTokens: 3, outputTokens: 2, totalTokens: 7 } },
      }),
      ev({
        sequence: 4,
        threadId,
        kind: "provider_turn.updated",
        payload: { usage: { totalTokens: 100 } },
      }),
      ev({
        sequence: 5,
        threadId,
        kind: "turn_failed",
        payload: { infra: true, usage: { totalTokens: 100 } },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.usage).toEqual({
      inputTokens: 13,
      outputTokens: 7,
      totalTokens: 22,
      points: 0,
    });
    expect(snapshot.voices[0]?.usage).toEqual(snapshot.usage);
    expect(snapshot.errors).toHaveLength(1);
    expect(snapshot.infraErrors).toHaveLength(1);
  });

  it("does not infer usage from a terminal without a usage record", () => {
    const threadId = "no-usage";
    const snapshot = projectMetreBoardFromEvents({
      events: [
        ev({ sequence: 1, threadId, kind: "turn_completed", payload: { totalTokens: 150 } }),
        ev({ sequence: 2, threadId, kind: "turn_failed", payload: { usage: 500 } }),
      ],
      threads: [{ threadId, usage: { totalTokens: 999 } } as unknown as BoardThreadMeta],
    });
    expect(snapshot.usage).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 });
    expect(snapshot.voices[0]?.usage).toEqual(snapshot.usage);
  });

  it("projects terminal usage through the bridge for each external provider", async () => {
    const cases = [
      { provider: "claude", status: "completed", inputTokens: 8, outputTokens: 4 },
      { provider: "codex", status: "failed", inputTokens: 3, outputTokens: 2 },
      { provider: "antigravity", status: "interrupted", inputTokens: 5, outputTokens: 1 },
    ] as const;
    const noop = () => undefined;
    const store = createThreadEventStore();
    const adapters = Object.fromEntries(
      cases.map(({ provider, status, inputTokens, outputTokens }) => {
        const terminal = Promise.withResolvers<AdapterEvent | null>();
        const runtime = {
          ensureThread: () => ({ providerThreadId: provider + "-fixture" }),
          resumeThread: noop,
          startTurn: () =>
            terminal.resolve(
              createAdapterEvent("turn.terminal", {
                threadId: provider + "-voice",
                turnId: provider + "-turn",
                status,
                threadDisposition: "reusable",
                ...(status === "failed"
                  ? { failure: { class: "usage_limit" }, retry: { attempts: 0 } }
                  : {}),
                usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
              }),
            ),
          steerTurn: noop,
          interruptTurn: noop,
          respondToRuntimeRequest: noop,
          readThreadSnapshot: () => ({}),
          rollbackThread: noop,
          forkThread: noop,
          close: () => terminal.resolve(null),
          async *events() {
            const event = await terminal.promise;
            if (event) {
              yield event;
            }
          },
        } satisfies SessionRuntime & { close(): void };
        return [provider, runtime];
      }),
    );
    const bridge = createAgentsBridge({ adapters, threadEventStore: store });
    try {
      for (const { provider } of cases) {
        const threadId = provider + "-voice";
        await bridge.startSession({ threadId, provider });
        await bridge.sendTurn({ threadId, turnId: provider + "-turn", input: "合成输入" });
      }
      const replayedEvents = () =>
        cases.flatMap(({ provider }) => store.replayAfter(provider + "-voice").events);
      await vi.waitFor(() => {
        const terminals = replayedEvents().filter(
          ({ kind }) => kind === "turn_completed" || kind === "turn_failed",
        );
        expect(terminals).toHaveLength(3);
      });

      const snapshot = projectMetreBoardFromEvents({ events: replayedEvents() });
      expect(snapshot.voices).toHaveLength(3);
      for (const { provider, inputTokens, outputTokens } of cases) {
        expect(
          snapshot.voices.find(({ threadId }) => threadId === provider + "-voice"),
        ).toMatchObject({
          provider,
          external: true,
          usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, points: 0 },
        });
      }
      expect(snapshot.usage).toEqual({
        inputTokens: 16,
        outputTokens: 7,
        totalTokens: 23,
        points: 0,
      });
    } finally {
      await bridge.closeAll();
    }
  });

  it("多个 usage 事件累加", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "llm_output",
        payload: { usage: { inputTokens: 3, outputTokens: 1 } },
      }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "usage",
        payload: { inputTokens: 2, outputTokens: 4, totalTokens: 10, points: 1 },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).usage).toEqual({
      inputTokens: 5,
      outputTokens: 5,
      totalTokens: 14,
      points: 1,
    });
  });
});

describe("声部元数据与默认文案", () => {
  it("title 缺失时默认新会话", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {} })],
    });
    expect(snapshot.voices[0].title).toBe("新会话");
    expect(snapshot.voices[0].provider).toBeNull();
  });

  it("threads 元数据补充标题与模型", () => {
    const meta: BoardThreadMeta[] = [
      {
        threadId: "t1",
        title: "声部甲",
        model: "model-x",
        provider: "provider-y",
        parentThreadId: "root",
      },
    ];
    const snapshot = projectMetreBoardFromEvents({
      events: [ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {} })],
      threads: meta,
    });
    expect(snapshot.voices[0]).toMatchObject({
      title: "声部甲",
      model: "model-x",
      provider: "provider-y",
      parentThreadId: "root",
    });
  });

  it("外部回复事件标记 external", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "external_agent.reply",
        payload: { provider: "ext", text: "回复" },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).voices[0].external).toBe(true);
  });
});

describe("外部声部同源", () => {
  const events = [
    ev({ sequence: 1, threadId: "inner", kind: "dispatch", payload: { title: "内部" } }),
    ev({
      sequence: 2,
      threadId: "outer",
      kind: "external_agent.reply",
      payload: { provider: "ext" },
    }),
    ev({
      sequence: 3,
      threadId: "outer2",
      kind: "lifecycle",
      payload: { external: true, state: "waiting" },
    }),
  ];

  it("projectExternalVoicesFromEvents 与总谱 external 声部同源同数", () => {
    const snapshot = projectMetreBoardFromEvents({ events });
    const external = projectExternalVoicesFromEvents(events);
    expect(external).toEqual(snapshot.voices.filter((v) => v.external));
    expect(external.map((v) => v.threadId)).toEqual(["outer", "outer2"]);
  });

  it("外部声部也支持 threads 元数据补充", () => {
    const meta: BoardThreadMeta[] = [{ threadId: "outer", external: true, title: "外部甲" }];
    const external = projectExternalVoicesFromEvents(events, meta);
    expect(external.find((v) => v.threadId === "outer")?.title).toBe("外部甲");
  });

  it("没有外部事件时返回空数组", () => {
    expect(projectExternalVoicesFromEvents([])).toEqual([]);
  });
});

describe("外部桥接引擎识别", () => {
  const providers = ["claude", "codex", "antigravity"] as const;
  const kinds = ["assistant_message", "provider_turn.updated"] as const;

  it("三引擎通过 assistant_message / provider_turn.updated 均标记为 external 且进入外部声部", () => {
    for (const provider of providers) {
      for (const kind of kinds) {
        const threadId = `${provider}-${kind}`;
        const events = [
          ev({
            sequence: 1,
            threadId,
            kind,
            payload: { provider, status: "running", text: "回复" },
          }),
        ];
        const snapshot = projectMetreBoardFromEvents({ events });
        expect(snapshot.voices[0]).toMatchObject({
          threadId,
          provider,
          external: true,
          mark: "run",
        });
        expect(projectExternalVoicesFromEvents(events).map((v) => v.threadId)).toEqual([threadId]);
      }
    }
  });

  it("threads 元数据 provider 同样触发 external，大小写与空格不敏感", () => {
    const meta: BoardThreadMeta[] = [
      { threadId: "c1", provider: " Claude " },
      { threadId: "c2", provider: "CODEX" },
      { threadId: "c3", provider: "antigravity" },
    ];
    const events = meta.map((entry, index) =>
      ev({ sequence: index + 1, threadId: entry.threadId, kind: "dispatch", payload: {} }),
    );
    const external = projectExternalVoicesFromEvents(events, meta);
    expect(external.map((v) => v.threadId)).toEqual(["c1", "c2", "c3"]);
  });

  it("显式 external: false 覆写 provider 推断", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "assistant_message",
        payload: { provider: "claude", external: false },
      }),
    ];
    const meta: BoardThreadMeta[] = [{ threadId: "t2", provider: "codex", external: false }];
    const allEvents = [
      ...events,
      ev({ sequence: 2, threadId: "t2", kind: "dispatch", payload: {} }),
    ];
    expect(projectMetreBoardFromEvents({ events: allEvents, threads: meta }).voices).toMatchObject([
      { threadId: "t1", provider: "claude", external: false },
      { threadId: "t2", provider: "codex", external: false },
    ]);
    expect(projectExternalVoicesFromEvents(allEvents, meta)).toEqual([]);
  });

  it("普通 provider 字符串不被误判为 external", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "assistant_message",
        payload: { provider: "provider-y" },
      }),
      ev({
        sequence: 2,
        threadId: "t2",
        kind: "provider_turn.updated",
        payload: { provider: "p", status: "running" },
      }),
    ];
    expect(projectMetreBoardFromEvents({ events }).voices.map((v) => v.external)).toEqual([
      false,
      false,
    ]);
    expect(projectExternalVoicesFromEvents(events)).toEqual([]);
  });

  it("approval_request 与后台工作事件建立声部且待批时进入 wait", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "approval_request",
        payload: { provider: "codex", requestId: "req-1", status: "pending" },
      }),
      ev({
        sequence: 2,
        threadId: "t2",
        kind: "background_work",
        payload: { provider: "antigravity", jobId: "job-1", status: "running" },
      }),
      ev({
        sequence: 3,
        threadId: "t-four",
        kind: "provider_thread.updated",
        payload: { provider: "claude", providerThreadId: "remote-1" },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.voices.map((v) => v.threadId)).toEqual(["t1", "t2", "t-four"]);
    expect(snapshot.voices.every((v) => v.external)).toBe(true);
    expect(snapshot.voices[0].mark).toBe("wait");
    expect(snapshot.voices[0].requestAt).toBe(1001);
  });
});

describe("内置网关事件投影补齐", () => {
  it("run.aborted 结束声部、记录 aborted 状态且不算业务错误", () => {
    const standalone = projectMetreBoardFromEvents({
      events: [
        ev({
          sequence: 1,
          threadId: "standalone",
          kind: "run.aborted",
          payload: { state: "aborted", lifecycleState: "aborted", stopReason: "cancelled" },
        }),
      ],
    });
    expect(standalone.voices).toHaveLength(1);
    expect(standalone.voices[0]).toMatchObject({ mark: "done" });
    expect(standalone.errors).toEqual([]);

    const events = [
      ev({ sequence: 1, threadId: "t1", kind: "run.started", payload: { state: "running" } }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "run.aborted",
        payload: { state: "aborted", lifecycleState: "aborted", stopReason: "cancelled" },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.voices).toHaveLength(1);
    expect(snapshot.voices[0]).toMatchObject({
      mark: "run",
      status: "aborted",
      endedAt: 1002,
    });
    expect(snapshot.errors).toEqual([]);
    expect(snapshot.measures.map((m) => m.label)).toEqual(["派发", "结束"]);

    const cancelled = projectMetreBoardFromEvents({
      events: [
        ev({
          sequence: 3,
          threadId: "t2",
          kind: "pending_request.cancelled",
          payload: { state: "cancelled" },
        }),
      ],
    });
    expect(cancelled.voices).toHaveLength(1);
    expect(isInfraErrorEvent(cancelled.voices[0] as never)).toBe(false);
    expect(cancelled.errors).toEqual([]);
  });

  it("agent_lifecycle 的 phase 驱动 run/wait/fail/done 与时间轴标签", () => {
    const threadIds = ["start", "wait", "fail", "end", "abort"];
    const phases = ["start", "waiting", "error", "end", "running"];
    const events = threadIds.map((threadId, index) =>
      ev({
        sequence: index + 1,
        threadId,
        kind: "agent_lifecycle",
        payload: {
          phase: phases[index],
          ...(threadId === "abort" ? { aborted: true } : {}),
        },
      }),
    );
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.voices.map((v) => [v.threadId, v.mark, v.status, v.endedAt])).toEqual([
      ["start", "run", "start", null],
      ["wait", "wait", "waiting", null],
      ["fail", "fail", "error", null],
      ["end", "done", "end", 1004],
      ["abort", "done", "running", 1005],
    ]);
    expect(snapshot.errors.map((e) => e.threadId)).toEqual(["fail"]);
    expect(snapshot.measures.map((m) => m.label)).toEqual(
      ["派发", "等待", "错误", "结束", "结束"].filter((label) => label !== null),
    );
    expect(snapshot.measures.map((m) => m.threadId)).toEqual([
      "start",
      "wait",
      "fail",
      "end",
      "abort",
    ]);
  });

  it("agent_lifecycle 显式 endedAt 与显式 state 优先，error 文本也标失败", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [
        ev({
          sequence: 1,
          threadId: "t1",
          kind: "agent_lifecycle",
          payload: { phase: "end", state: "completed", endedAt: 42 },
        }),
        ev({
          sequence: 2,
          threadId: "t2",
          kind: "agent_lifecycle",
          payload: { phase: "running", state: "failed", error: "代理失败" },
        }),
      ],
    });
    expect(snapshot.voices[0]).toMatchObject({ mark: "done", status: "completed", endedAt: 42 });
    expect(snapshot.voices[1]).toMatchObject({ mark: "fail", status: "failed" });
    expect(snapshot.errors).toHaveLength(1);
    expect(snapshot.errors[0].reason).toBe("代理失败");
  });

  it("agent_thinking / agent_item / command_output.delta 建立运行中的声部", () => {
    const events = [
      ev({ sequence: 1, threadId: "t1", kind: "agent_thinking", payload: { data: {} } }),
      ev({ sequence: 2, threadId: "t2", kind: "agent_item", payload: { data: {} } }),
      ev({ sequence: 3, threadId: "tC", kind: "command_output.delta", payload: { data: {} } }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.voices.map((v) => [v.threadId, v.mark])).toEqual([
      ["t1", "run"],
      ["t2", "run"],
      ["tC", "run"],
    ]);
    expect(snapshot.errors).toEqual([]);
  });

  it("失败的 built-in tool_call 进入 errors，正常的 tool_call 启动事件不报错误", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "tool_call",
        payload: { stream: "tool", data: { name: "read", phase: "start" } },
      }),
      ev({
        sequence: 2,
        threadId: "t2",
        kind: "tool_call",
        payload: {
          stream: "tool",
          data: { name: "write_file", phase: "result", isError: true, error: "写入失败" },
        },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.errors).toHaveLength(1);
    expect(snapshot.errors[0]).toMatchObject({ threadId: "t2", reason: "写入失败" });
    expect(snapshot.voices.map((v) => v.mark)).toEqual(["run", "fail"]);
    expect(snapshot.measures.map((m) => m.label)).toEqual(["工具调用", "错误"]);
  });

  it("agent_patch 在 payload.data 下的计数与 diff 文本都产出文件变更", () => {
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "agent_patch",
        payload: { stream: "patch", data: { path: "src/a.ts", added: 3, removed: 1 } },
      }),
      ev({
        sequence: 2,
        threadId: "t2",
        kind: "agent_patch",
        payload: {
          stream: "patch",
          data: { diff: "--- a/src/b.ts\n+++ b/src/b.ts\n@@ -0,0 +1,2 @@\n+a\n+b" },
        },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.changes).toEqual([
      { threadId: "t1", path: "src/a.ts", added: 3, removed: 1, at: 1001 },
      { threadId: "t2", path: "src/b.ts", added: 2, removed: 0, at: 1002 },
    ]);
  });

  it("审批摘要回退到 command / toolName 且原有字段优先级不变", () => {
    // gateway-bridge 真实发出的 pending_request 信封。
    const events = [
      ev({
        sequence: 1,
        threadId: "t1",
        kind: "pending_request",
        payload: {
          pendingId: "exec-1",
          id: "exec-1",
          state: "pending",
          source: "exec_approval",
          payload: {
            approvalKind: "exec",
            approvalId: "exec-1",
            command: "npm publish",
          },
        },
      }),
      ev({
        sequence: 2,
        threadId: "t2",
        kind: "pending_request",
        payload: {
          pendingId: "plugin-1",
          id: "plugin-1",
          state: "pending",
          source: "session_action_approval",
          payload: {
            approvalKind: "plugin",
            approvalId: "plugin-1",
            toolName: "sessions.compact",
          },
        },
      }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.pending.map((p) => [p.id, p.source, p.summary])).toEqual([
      ["exec-1", "approval", "npm publish"],
      ["plugin-1", "approval", "sessions.compact"],
    ]);

    // pendingRecords 兜底（如定型待答记录只带 command / toolName）。
    const fallback = projectMetreBoardFromEvents({
      events: [],
      pendingRecords: [
        {
          id: "exec-2",
          threadId: "tC",
          source: "exec_approval",
          state: "pending",
          payload: { command: "npm test" },
        },
        {
          id: "plugin-2",
          threadId: "tC",
          source: "session_action_approval",
          payload: { toolName: "sessions.compact" },
        },
      ],
    });
    expect(fallback.pending.map((p) => [p.id, p.summary])).toEqual([
      ["exec-2", "npm test"],
      ["plugin-2", "sessions.compact"],
    ]);

    const withPriority = projectMetreBoardFromEvents({
      events: [
        ev({
          sequence: 3,
          threadId: "tC",
          kind: "pending_request",
          payload: {
            id: "exec-3",
            state: "pending",
            source: "exec_approval",
            summary: "优先摘要",
            question: "优先问题",
            payload: { command: "后备命令" },
          },
        }),
      ],
    });
    expect(withPriority.pending[0].summary).toBe("优先摘要");
  });
});

describe("没动静（stale）判定", () => {
  it("run 状态超过阈值无新事件记为没动静", () => {
    const events = [ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {}, at: 0 })];
    const snapshot = projectMetreBoardFromEvents({ events, now: 90_000 + 1 });
    const voice = snapshot.voices[0];
    expect(voice.mark).toBe("run");
    expect(voice.lastActiveAt).toBe(0);
    expect(voice.stale).toBe(true);
    expect(snapshot.staleVoiceCount).toBe(1);
    expect(snapshot.stale).toBe(true);
  });

  it("未超过阈值不算没动静", () => {
    const events = [ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {}, at: 0 })];
    const snapshot = projectMetreBoardFromEvents({ events, now: 90_000 });
    expect(snapshot.voices[0].stale).toBe(false);
    expect(snapshot.staleVoiceCount).toBe(0);
    expect(snapshot.stale).toBe(false);
  });

  it("done 状态即使长期无事件也不算没动静（mark 非 run 时不判定）", () => {
    const base = [ev({ sequence: 1, threadId: "t1", kind: "turn.end", payload: {}, at: 0 })];
    const snapshot = projectMetreBoardFromEvents({ events: base, now: 90_000 * 10 });
    const voice = snapshot.voices[0];
    expect(voice.mark).toBe("done");
    expect(voice.stale).toBe(false);
    expect(snapshot.staleVoiceCount).toBe(0);
  });

  it("wait 状态即使长期无事件也不算没动静", () => {
    const base = [
      ev({ sequence: 1, threadId: "t1", kind: "ask_user", payload: { id: "q1" }, at: 0 }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events: base, now: 90_000 * 10 });
    const voice = snapshot.voices[0];
    expect(voice.mark).toBe("wait");
    expect(voice.stale).toBe(false);
    expect(snapshot.staleVoiceCount).toBe(0);
  });

  it("lastActiveAt 取事件到达时间与结束时间字段中的较大值", () => {
    const events = [
      ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: {}, at: 0 }),
      ev({
        sequence: 2,
        threadId: "t1",
        kind: "lifecycle",
        payload: { phase: "ended", endedAt: 50_000 },
        at: 10,
      }),
    ];
    const voice = projectMetreBoardFromEvents({ events, now: 50_000 }).voices[0];
    expect(voice.lastActiveAt).toBe(50_000);
  });

  it("多个声部混合时 staleVoiceCount 与 stale 按没动静的 run 声部计数", () => {
    const now = 90_000 + 1;
    const events = [
      ev({ sequence: 1, threadId: "stale-run", kind: "dispatch", payload: {}, at: 0 }),
      ev({ sequence: 2, threadId: "fresh-run", kind: "dispatch", payload: {}, at: now - 1 }),
      ev({ sequence: 3, threadId: "finished", kind: "dispatch", payload: {}, at: 0 }),
      ev({ sequence: 4, threadId: "finished", kind: "turn.end", payload: {}, at: 1 }),
    ];
    const snapshot = projectMetreBoardFromEvents({ events, now });
    const byThread = new Map(snapshot.voices.map((v) => [v.threadId, v]));
    expect(byThread.get("stale-run")?.stale).toBe(true);
    expect(byThread.get("fresh-run")?.stale).toBe(false);
    expect(byThread.get("finished")?.stale).toBe(false);
    expect(snapshot.staleVoiceCount).toBe(1);
    expect(snapshot.stale).toBe(true);
  });

  it("空快照的 staleVoiceCount 与 stale 均为零值", () => {
    const snapshot = projectMetreBoardFromEvents({ now: 1 });
    expect(snapshot.staleVoiceCount).toBe(0);
    expect(snapshot.stale).toBe(false);
  });
});

describe("源码内容红线", () => {
  it("源码不含第三方品牌词或竞品字样", () => {
    const text = sourceText().toLowerCase();
    for (const word of forbiddenBrandWords()) {
      expect(text).not.toContain(word);
    }
  });

  it("源码不含 window.__ 或 globalThis.__", () => {
    const text = sourceText();
    expect(text).not.toContain("window.__");
    expect(text).not.toContain("globalThis.__");
  });

  it("测试用例本身也不含第三方品牌词", () => {
    const text = readFileSync(new URL(import.meta.url), "utf8").toLowerCase();
    for (const word of forbiddenBrandWords()) {
      expect(text).not.toContain(word);
    }
  });
});

describe("容错输入", () => {
  it("奇怪的 payload 不抛异常", () => {
    const events = [
      ev({ sequence: 1, threadId: "t1", kind: "dispatch", payload: "string" }),
      ev({ sequence: 2, threadId: "t1", kind: "plan.updated", payload: 42 }),
      ev({ sequence: 3, threadId: "t1", kind: "agent_patch", payload: [] }),
      ev({ sequence: 4, threadId: "t1", kind: "weird.unknown.kind", payload: { a: 1 } }),
    ];
    expect(() => projectMetreBoardFromEvents({ events })).not.toThrow();
    expect(projectMetreBoardFromEvents({ events }).plan).toEqual([]);
  });

  it("ProjectMetreBoardInput 全部字段缺省时也可调用", () => {
    const input: ProjectMetreBoardInput = {};
    expect(projectMetreBoardFromEvents(input).rawCount).toBe(0);
  });
});

describe("K8-3 B1：总谱快照补齐字段", () => {
  const T = (sequence: number, kind: string, payload: unknown, threadId = "v1") =>
    ev({ sequence, threadId, kind, payload, at: 10_000 + sequence * 1000 });

  it("声部带 lastActiveAt、doingText；结束后 doingText 清空", () => {
    const running = projectMetreBoardFromEvents({
      events: [
        T(1, "agent_lifecycle", { phase: "start" }),
        T(2, "tool_call", { tool: "write_file" }),
      ],
      now: 99_000,
    });
    expect(running.voices[0]).toMatchObject({
      mark: "run",
      lastActiveAt: 12_000,
      doingText: "write_file",
      failReason: null,
    });
    const ended = projectMetreBoardFromEvents({
      events: [
        T(1, "agent_lifecycle", { phase: "start" }),
        T(2, "tool_call", { tool: "write_file" }),
        T(3, "agent_lifecycle", { phase: "end" }),
      ],
    });
    expect(ended.voices[0]?.doingText).toBeNull();
    expect(ended.voices[0]?.doing).toBe(false);
    expect(ended.voices[0]?.endedAt).toBe(13_000);
  });

  function toolFrame(
    seq: number,
    toolCallId: string | undefined,
    name: string,
    phase: "start" | "update" | "result",
  ) {
    return T(seq, "tool_call", {
      runId: "run-fixture",
      stream: "tool",
      data: {
        name,
        phase,
        ...(toolCallId ? { toolCallId } : {}),
        ...(phase === "result" ? { isError: false } : {}),
      },
    });
  }

  it("真实网关工具结果只结束对应工具，不结束声部", () => {
    const start = toolFrame(1, "call-1", "read", "start");
    const result = toolFrame(2, "call-1", "read", "result");
    expect(projectMetreBoardFromEvents({ events: [start] }).voices[0].doingText).toBe("read");
    for (const events of [[start, result], [result]]) {
      expect(projectMetreBoardFromEvents({ events }).voices[0]).toMatchObject({
        mark: "run",
        doing: true,
        doingText: null,
      });
    }
  });

  it("并行工具按调用 ID 收尾，无论完成顺序都显示仍在进行的工具", () => {
    const starts = [toolFrame(1, "a", "read", "start"), toolFrame(2, "b", "search", "start")];
    const textAfter = (...events: ThreadEventEnvelope[]) =>
      projectMetreBoardFromEvents({ events: [...starts, ...events] }).voices[0].doingText;
    const readResult = toolFrame(3, "a", "read", "result");
    const searchResult = toolFrame(4, "b", "search", "result");
    expect(textAfter(readResult)).toBe("search");
    expect(textAfter(searchResult)).toBe("read");
    expect(textAfter(readResult, searchResult)).toBeNull();
    expect(textAfter(toolFrame(3, "unknown", "search", "result"))).toBe("search");
  });

  it("同名工具的不同调用互不收尾，无 ID 的旧格式仍显示最近调用", () => {
    const calls = [
      toolFrame(1, "first", "read", "start"),
      toolFrame(2, "second", "read", "start"),
      toolFrame(3, "first", "read", "result"),
    ];
    expect(projectMetreBoardFromEvents({ events: calls }).voices[0].doingText).toBe("read");
    expect(
      projectMetreBoardFromEvents({ events: [...calls, toolFrame(4, "second", "read", "result")] })
        .voices[0].doingText,
    ).toBeNull();
    const legacy = ["read", "search", "read"].map((tool, i) => T(i + 1, "tool_call", { tool }));
    expect(projectMetreBoardFromEvents({ events: legacy }).voices[0].doingText).toBe("read");
  });

  it("同一轮同名且无 ID 的两个 start 各自需要一个 result", () => {
    const starts = [
      toolFrame(1, undefined, "read", "start"),
      toolFrame(2, undefined, "read", "start"),
    ];
    const afterOne = [...starts, toolFrame(3, undefined, "read", "result")];
    expect(projectMetreBoardFromEvents({ events: afterOne }).voices[0].doingText).toBe("read");
    expect(
      projectMetreBoardFromEvents({
        events: [...afterOne, toolFrame(4, undefined, "read", "result")],
      }).voices[0].doingText,
    ).toBeNull();
  });

  it("迟到的工具 update 不会让已返回的调用复活或抢走并行工具的状态", () => {
    const events = [
      toolFrame(1, "a", "read", "start"),
      toolFrame(2, "b", "search", "start"),
      toolFrame(3, "a", "read", "result"),
      toolFrame(4, "a", "read", "update"),
    ];
    expect(projectMetreBoardFromEvents({ events }).voices[0].doingText).toBe("search");
    expect(
      projectMetreBoardFromEvents({
        events: [...events, toolFrame(5, "b", "search", "result")],
      }).voices[0].doingText,
    ).toBeNull();
  });

  it("基础设施错误的工具 result 仍然结束对应调用，不把声部变成失败", () => {
    const result = T(3, "tool_call", {
      stream: "tool",
      runId: "run-fixture",
      data: {
        phase: "result",
        name: "search",
        toolCallId: "b",
        isError: true,
        result: { message: "network error" },
      },
    });
    expect(isInfraErrorEvent(result)).toBe(true);
    const events = [
      toolFrame(1, "a", "read", "start"),
      toolFrame(2, "b", "search", "start"),
      result,
    ];
    const snapshot = projectMetreBoardFromEvents({ events });
    expect(snapshot.voices[0]).toMatchObject({ doingText: "read", mark: "run", failReason: null });
    expect(snapshot.errors).toEqual([]);
    expect(projectMetreBoardFromEvents({ events: [result] }).voices).toEqual([]);
  });

  it("工具 start 被真实保留窗口挤出后，同一调用的 update 仍能恢复运行状态", () => {
    const store = createThreadEventStore();
    const add = (id: string, name: string, phase: "start" | "update" | "result") =>
      store.append("v1", "tool_call", toolFrame(1, id, name, phase).payload);
    const replay = () => store.replayAfter("v1").events;
    const label = () => projectMetreBoardFromEvents({ events: replay() }).voices[0].doingText;
    add("a", "read", "start");
    for (let i = 0; i < 128; i++) {
      add("a", "read", "update");
    }
    expect(replay()).toHaveLength(128);
    expect(replay()[0].sequence).toBe(2);
    expect(label()).toBe("read");
    add("b", "search", "start");
    add("a", "read", "update");
    expect(label()).toBe("search");
    add("b", "search", "result");
    expect(label()).toBe("read");
  });

  it("只有同线程同轮的已知终态抑制迟到 update，不推断没有 ID 的进度", () => {
    const result = T(1, "tool_call", {
      stream: "tool",
      runId: "run-fixture",
      data: {
        name: "read",
        toolCallId: "a",
        phase: "result",
        isError: true,
        result: { message: "network error" },
      },
    });
    const progress = toolFrame(2, "a", "read", "update");
    const labels = (events: ThreadEventEnvelope[]) =>
      projectMetreBoardFromEvents({ events }).voices;
    expect(labels([result, progress])[0].doingText).toBeNull();
    expect(labels([result, { ...progress, threadId: "another-thread" }])[0].doingText).toBe("read");
    const nextRun = {
      ...progress,
      payload: { ...(progress.payload as Record<string, unknown>), runId: "another-run" },
    };
    expect(labels([result, nextRun])[0].doingText).toBe("read");
    expect(labels([toolFrame(1, undefined, "read", "update")])[0].doingText).toBeNull();
  });

  it("没有任何事件的声部（只有元数据）lastActiveAt 为 null，不造假", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [T(1, "agent_lifecycle", { phase: "start" }, "other")],
      threads: [{ threadId: "meta-only", title: "x" }],
    });
    const meta = snapshot.voices.find((v) => v.threadId === "meta-only");
    expect(meta?.lastActiveAt).toBeNull();
    expect(meta?.doingText).toBeNull();
  });

  it("声部失败原因写在声部上，且不进基建错误列表", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [T(1, "agent_error", { error: "模型调用失败" })],
    });
    expect(snapshot.voices[0]).toMatchObject({ mark: "fail", failReason: "模型调用失败" });
    expect(snapshot.errors).toHaveLength(1);
    expect(snapshot.infraErrors).toEqual([]);
  });

  it("基建错误单独进 infraErrors，不改声部记号也不进 errors", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [
        T(1, "agent_lifecycle", { phase: "start" }),
        T(2, "gateway.disconnect", { reason: "网络中断" }),
      ],
    });
    expect(snapshot.errors).toEqual([]);
    expect(snapshot.infraErrors).toEqual([
      { threadId: "v1", reason: "网络中断", at: 12_000, kind: "gateway.disconnect" },
    ]);
    expect(snapshot.voices[0]?.mark).toBe("run");
  });

  it("提到网关的普通消息不会被当成基建错误", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [T(1, "assistant_message", { text: "gateway 已经配置好" })],
    });
    expect(snapshot.infraErrors).toEqual([]);
  });

  it("startedAt 取第一条派发事件，没有派发为 null", () => {
    const withStart = projectMetreBoardFromEvents({
      events: [
        T(1, "tool_call", { tool: "x" }),
        T(2, "dispatch", {}, "v2"),
        T(3, "dispatch", {}, "v3"),
      ],
    });
    expect(withStart.startedAt).toBe(12_000);
    expect(projectMetreBoardFromEvents({ events: [] }).startedAt).toBeNull();
    expect(
      projectMetreBoardFromEvents({ events: [T(1, "assistant_message", { text: "hi" })] })
        .startedAt,
    ).toBeNull();
  });

  it("counts 与 phase 全部来自声部与待答", () => {
    const run = projectMetreBoardFromEvents({
      events: [
        T(1, "agent_lifecycle", { phase: "start" }, "a"),
        T(2, "agent_lifecycle", { phase: "start" }, "b"),
        T(3, "agent_lifecycle", { phase: "end" }, "b"),
        T(4, "agent_error", { error: "boom" }, "c"),
      ],
    });
    expect(run.counts).toEqual({
      total: 3,
      running: 1,
      done: 1,
      failed: 1,
      waiting: 0,
      returned: 1,
    });
    expect(run.phase).toBe("run");
    const rest = projectMetreBoardFromEvents({
      events: [
        T(1, "agent_lifecycle", { phase: "start" }, "a"),
        T(2, "agent_lifecycle", { phase: "end" }, "a"),
      ],
    });
    expect(rest.phase).toBe("rest");
    expect(projectMetreBoardFromEvents({ events: [] })).toMatchObject({
      phase: "before",
      counts: { total: 0, running: 0, done: 0, failed: 0, waiting: 0, returned: 0 },
    });
  });

  it("打开前就在等的审批（只有待答记录、没有事件）仍让 phase 变 wait", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [],
      pendingRecords: [
        {
          id: "p1",
          threadId: "v1",
          source: "approval",
          state: "pending",
          summary: "跑命令",
          createdAt: 5,
        },
      ],
    });
    expect(snapshot.pending).toHaveLength(1);
    expect(snapshot.phase).toBe("wait");
  });

  it("用量只认事件流：元数据里的用量字段不会补进来", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [T(1, "agent_lifecycle", { phase: "start" })],
      threads: [{ threadId: "v1", usage: { totalTokens: 999 } } as unknown as BoardThreadMeta],
    });
    expect(snapshot.voices[0]?.usage.totalTokens).toBe(0);
    expect(snapshot.usage.totalTokens).toBe(0);
  });
});
