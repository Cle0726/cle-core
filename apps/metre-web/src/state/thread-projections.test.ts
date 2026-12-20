import { describe, expect, it } from "vitest";
import {
  mergeActiveBackgroundJobs,
  projectBackgroundWork,
  projectThreadLifecycle,
  projectThreadLineage,
  projectThreadSnapshot,
  projectTurnItems,
  type EventTurnItem,
} from "./thread-store.js";

const T = "agent:metre:w2";

describe("projectTurnItems: assistant streaming delta merging by run", () => {
  it("merges built-in agent assistant stream envelopes ({ runId, data: { text, delta } }) into one item", () => {
    const items = projectTurnItems([
      {
        sequence: 1,
        threadId: T,
        kind: "assistant_message",
        commandId: "run-1",
        at: 100,
        payload: { runId: "run-1", stream: "assistant", data: { text: "你好", delta: "你好" } },
      },
      {
        sequence: 2,
        threadId: T,
        kind: "assistant_message",
        commandId: "run-1",
        at: 120,
        payload: { runId: "run-1", stream: "assistant", data: { text: "你好，世界", delta: "，世界" } },
      },
      {
        sequence: 3,
        threadId: T,
        kind: "assistant_message",
        commandId: "run-1",
        at: 140,
        payload: { runId: "run-1", stream: "assistant", data: { text: "你好，世界！", delta: "！" } },
      },
    ]);

    expect(items).toHaveLength(1);
    const merged = items[0] as EventTurnItem;
    expect(merged.kind).toBe("assistant_message");
    expect(merged.sequence).toBe(1);
    expect(merged.envelope.at).toBe(140);
    expect(merged.envelope.payload).toMatchObject({
      role: "assistant",
      text: "你好，世界！",
      runId: "run-1",
      mergedSequences: [1, 2, 3],
    });
  });

  it("concatenates delta-only chunks of the same run into one item", () => {
    const items = projectTurnItems([
      { sequence: 1, threadId: T, kind: "assistant_delta", payload: { runId: "r2", delta: "第一" } },
      { sequence: 2, threadId: T, kind: "assistant_delta", payload: { runId: "r2", delta: "部分" } },
      { sequence: 3, threadId: T, kind: "assistant_message", payload: { runId: "r2", delta: "完成" } },
    ]);

    expect(items).toHaveLength(1);
    expect((items[0] as EventTurnItem).envelope.payload).toMatchObject({
      role: "assistant",
      text: "第一部分完成",
      runId: "r2",
    });
  });

  it.each([
    { label: "final", update: { state: "final", text: "修正结果", delta: "修正结果" }, expected: "修正结果" },
    { label: "replace", update: { replace: true, text: "修正结果", delta: "修正结果" }, expected: "修正结果" },
    {
      label: "nested replace",
      update: { data: { replace: true, text: "修正结果", delta: "修正结果" } },
      expected: "修正结果",
    },
    { label: "increment", update: { text: "续写", delta: "续写" }, expected: "早期草稿续写" },
    { label: "final delta only", update: { state: "final", delta: "结尾" }, expected: "早期草稿结尾" },
  ])("distinguishes replacement text from increments during replay: $label", ({ update, expected }) => {
    const items = projectTurnItems([
      { sequence: 1, threadId: T, kind: "assistant_message", payload: { runId: "r1", text: "早期草稿" } },
      { sequence: 2, threadId: T, kind: "assistant_message", payload: { runId: "r1", ...update } },
    ]);

    expect(items).toHaveLength(1);
    expect((items[0] as EventTurnItem).envelope.payload).toMatchObject({
      text: expected,
      mergedSequences: [1, 2],
    });
  });

  it("merges cumulative snapshot updates keyed by turnId without duplicating the prefix", () => {
    const items = projectTurnItems([
      { sequence: 1, threadId: T, kind: "assistant_message", payload: { provider: "claude", turnId: "t-1", text: "正在" } },
      { sequence: 2, threadId: T, kind: "assistant_message", payload: { provider: "claude", turnId: "t-1", text: "正在检查测试" } },
    ]);

    expect(items).toHaveLength(1);
    expect((items[0] as EventTurnItem).envelope.payload).toMatchObject({
      role: "assistant",
      text: "正在检查测试",
      turnId: "t-1",
      provider: "claude",
    });
  });

  it("keeps assistant segments separated by a tool_call and separates distinct runIds", () => {
    const items = projectTurnItems([
      { sequence: 1, threadId: T, kind: "assistant_message", payload: { runId: "r1", delta: "先查" } },
      { sequence: 2, threadId: T, kind: "assistant_message", payload: { runId: "r1", delta: "一下" } },
      { sequence: 3, threadId: T, kind: "tool_call", payload: { name: "read_file" } },
      { sequence: 4, threadId: T, kind: "assistant_message", payload: { runId: "r1", delta: "查好了" } },
      { sequence: 5, threadId: T, kind: "assistant_message", payload: { runId: "r2", delta: "下一轮" } },
    ]);

    expect(items).toHaveLength(4);
    expect((items[0] as EventTurnItem).envelope.payload).toMatchObject({ text: "先查一下" });
    expect((items[1] as EventTurnItem).kind).toBe("tool_call");
    expect((items[2] as EventTurnItem).envelope.payload).toMatchObject({ text: "查好了" });
    expect((items[3] as EventTurnItem).envelope.payload).toMatchObject({ text: "下一轮" });
  });

  it("does not merge opaque assistant_message fixtures lacking text/runId", () => {
    const items = projectTurnItems([
      { sequence: 1, threadId: T, kind: "assistant_message", payload: { n: 1 } },
      { sequence: 2, threadId: T, kind: "assistant_message", payload: { n: 2 } },
    ]);
    expect(items.map((item) => item.sequence)).toEqual([1, 2]);
  });
});

describe("projectThreadLifecycle: 8-state run lifecycle projection", () => {
  it("defaults to idle on an empty stream", () => {
    expect(projectThreadLifecycle([])).toEqual({
      state: "idle",
      runId: null,
      updatedAt: null,
      lastSequence: 0,
      stopReason: null,
      errorMessage: null,
      isActive: false,
    });
  });

  it("tracks all 8 states across lifecycle, agent_lifecycle, run.*, approval_request, and turn_failed", () => {
    const seq = (n: number, kind: string, payload: Record<string, unknown>) => ({
      sequence: n,
      threadId: T,
      kind,
      at: n * 1000,
      payload,
    });

    expect(projectThreadLifecycle([seq(1, "lifecycle", { state: "queued", runId: "r1" })])).toMatchObject({
      state: "queued",
      isActive: true,
      runId: "r1",
    });
    expect(
      projectThreadLifecycle([
        seq(1, "lifecycle", { state: "queued", runId: "r1" }),
        seq(2, "run.started", { runId: "r1", state: "running" }),
      ]),
    ).toMatchObject({ state: "running", isActive: true });

    expect(
      projectThreadLifecycle([
        seq(1, "run.started", { runId: "r1" }),
        seq(2, "approval_request", { status: "pending", requestId: "req-1" }),
      ]),
    ).toMatchObject({ state: "waiting", isActive: true });

    expect(
      projectThreadLifecycle([
        seq(1, "agent_lifecycle", { phase: "start", runId: "r1", startedAt: 1000 }),
        seq(2, "agent_lifecycle", { phase: "end", runId: "r1", endedAt: 3000, stopReason: "end_turn" }),
      ]),
    ).toMatchObject({ state: "completed", isActive: false, stopReason: "end_turn", updatedAt: 3000 });

    expect(
      projectThreadLifecycle([
        seq(1, "run.started", { runId: "r1" }),
        seq(2, "run.aborted", { runId: "r1", stopReason: "user" }),
      ]),
    ).toMatchObject({ state: "aborted", isActive: false, stopReason: "user" });

    expect(
      projectThreadLifecycle([
        seq(1, "run.started", { runId: "r1" }),
        seq(2, "turn_failed", { turnId: "t1", status: "interrupted" }),
      ]),
    ).toMatchObject({ state: "interrupted", isActive: false });

    expect(
      projectThreadLifecycle([
        seq(1, "run.started", { runId: "r1" }),
        seq(2, "turn_failed", { turnId: "t1", status: "failed", failure: { message: "rate limit" } }),
      ]),
    ).toMatchObject({ state: "failed", isActive: false, errorMessage: "rate limit" });
  });

  it("advances lastSequence on unknown event kinds without throwing or altering state", () => {
    const lifecycle = projectThreadLifecycle([
      { sequence: 1, threadId: T, kind: "run.started", payload: { runId: "r1" } },
      { sequence: 2, threadId: T, kind: "future.unknown.kind", payload: { foo: "bar" } },
    ]);
    expect(lifecycle.state).toBe("running");
    expect(lifecycle.lastSequence).toBe(2);
  });
});

describe("projectBackgroundWork & mergeActiveBackgroundJobs", () => {
  it("tracks running, completed (continuation_wake), and cancelled (continuation_cancelled) jobs", () => {
    const events = [
      {
        sequence: 1,
        threadId: T,
        kind: "background_work",
        at: 100,
        payload: { jobId: "job-1", status: "running", summary: "构建中" },
      },
      {
        sequence: 2,
        threadId: T,
        kind: "background_work",
        at: 200,
        payload: { jobId: "job-2", status: "running", summary: "测试中" },
      },
      {
        sequence: 3,
        threadId: T,
        kind: "continuation_wake",
        at: 300,
        payload: { jobId: "job-1", startedAt: 100, endedAt: 300, detail: { exitCode: 0 } },
      },
      {
        sequence: 4,
        threadId: T,
        kind: "continuation_cancelled",
        at: 400,
        payload: { jobId: "job-2", startedAt: 200, endedAt: 400 },
      },
      {
        sequence: 5,
        threadId: T,
        kind: "background_work",
        at: 500,
        payload: { jobId: "job-3", status: "running", summary: "打包中" },
      },
    ];

    const projected = projectBackgroundWork(events);
    expect(projected.map((j) => `${j.jobId}:${j.status}`)).toEqual([
      "job-1:completed",
      "job-2:cancelled",
      "job-3:running",
    ]);

    const active = mergeActiveBackgroundJobs(
      [
        { jobId: "job-1", detail: "stale-rpc", startedAt: 100 },
        { jobId: "job-rpc", detail: "后端常驻任务", startedAt: 50 },
      ],
      projected,
    );
    expect(active.map((j) => j.jobId)).toEqual(["job-rpc", "job-3"]);
  });
});

describe("projectThreadLineage & projectThreadSnapshot", () => {
  it("projects subagent start and completion reports into lineage and unified snapshot", () => {
    const events = [
      {
        sequence: 1,
        threadId: T,
        kind: "subagent.updated",
        at: 1000,
        payload: { childThreadId: "agent:metre:sub-1", title: "日志排查", status: "running" },
      },
      {
        sequence: 2,
        threadId: T,
        kind: "subagent.updated",
        at: 2000,
        payload: {
          childThreadId: "agent:metre:sub-1",
          title: "日志排查",
          status: "completed",
          summary: "已定位 1 处超时",
        },
      },
      { sequence: 3, threadId: T, kind: "future.unrecognized.event", payload: { ok: true } },
    ];

    const lineage = projectThreadLineage(events);
    expect(lineage).toHaveLength(1);
    expect(lineage[0]).toMatchObject({
      childThreadId: "agent:metre:sub-1",
      title: "日志排查",
      status: "completed",
      summary: "已定位 1 处超时",
    });

    const snapshot = projectThreadSnapshot(events);
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.lineage).toEqual(lineage);
    expect(snapshot.lastSequence).toBe(3);
  });
});

it("replays wrapped background details and uses the wake payload's actual completion time", () => {
  const start = {
    sequence: 1, threadId: T, kind: "background_work", at: 100,
    payload: { data: { jobId: "task", command: "build", startedAt: 75 } },
  };
  expect(projectBackgroundWork([start])[0]).toMatchObject({ detail: "build", startedAt: 75 });
  const wake = {
    sequence: 2, threadId: T, kind: "continuation_wake", at: 250,
    payload: { data: { jobId: "task", detail: { exitCode: 0 }, endedAt: 220 } },
  };
  expect(projectBackgroundWork([start, wake])[0]).toMatchObject({
    status: "completed", detail: { exitCode: 0 }, startedAt: 75, endedAt: 220,
  });
});
