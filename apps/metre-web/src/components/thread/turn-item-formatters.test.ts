import { describe, expect, it } from "vitest";
import {
  parseApprovalPayload,
  parseBackgroundPayload,
  parseErrorPayload,
  parseLifecyclePayload,
  parsePatchPayload,
  parsePlanPayload,
  parseSubagentPayload,
} from "./turn-item-formatters.js";

describe("parsePatchPayload", () => {
  it("extracts added/modified/deleted files from gateway agent patch data payloads", () => {
    const parsed = parsePatchPayload({
      runId: "r1",
      stream: "patch",
      data: {
        added: ["src/new.ts"],
        modified: ["src/app.ts"],
        deleted: ["src/old.ts"],
        summary: "更新 3 个文件",
      },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.summary).toBe("更新 3 个文件");
    expect(parsed?.files).toEqual([
      { path: "src/new.ts", status: "added", insertions: null, deletions: null },
      { path: "src/app.ts", status: "modified", insertions: null, deletions: null },
      { path: "src/old.ts", status: "deleted", insertions: null, deletions: null },
    ]);
  });

  it("extracts per-file and total insertion/deletion counts from structured files", () => {
    const parsed = parsePatchPayload({
      files: [
        { path: "src/a.ts", status: "modified", insertions: 12, deletions: 4 },
        { path: "src/b.ts", status: "added", additions: 20, removed: 0 },
      ],
    });
    expect(parsed?.totalInsertions).toBe(32);
    expect(parsed?.totalDeletions).toBe(4);
    expect(parsed?.files[0]).toMatchObject({ path: "src/a.ts", insertions: 12, deletions: 4 });
  });

  it("returns null for unrelated payloads without patch fields", () => {
    expect(parsePatchPayload({ name: "ls", args: ["-la"] })).toBeNull();
    expect(parsePatchPayload(null)).toBeNull();
  });
});

describe("parseErrorPayload", () => {
  it("maps error categories to Chinese and scrubs stack traces, file paths, and credentials", () => {
    const mapped = parseErrorPayload({
      stream: "error",
      data: {
        code: 429,
        message: "rate limit exceeded at C:\\Users\\alice\\secret.ts token=sk-secret1234567890",
        stack: "Error: boom\n    at run (/home/alice/project/index.ts:12:3)",
      },
    });
    expect(mapped.category).toBe("rate-limited");
    expect(mapped.title).toBe("请求过于频繁");
    expect(mapped.wasRedacted).toBe(true);
    expect(mapped.sanitizedDetail).not.toContain("sk-secret1234567890");
    expect(mapped.sanitizedDetail).not.toContain("alice");
    expect(mapped.sanitizedDetail).not.toContain("at run");
  });
});

describe("parseLifecyclePayload", () => {
  it("formats start/end duration, waiting, queued, aborted, and turn_failed with error mapping", () => {
    expect(
      parseLifecyclePayload("agent_lifecycle", { phase: "start", startedAt: 1000 }),
    ).toMatchObject({ labelZh: "开始执行", tone: "running" });

    expect(
      parseLifecyclePayload("agent_lifecycle", { phase: "end", startedAt: 1000, endedAt: 3400 }),
    ).toMatchObject({ labelZh: "本轮已完成", tone: "done", durationZh: "2.4 秒" });

    expect(parseLifecyclePayload("lifecycle", { state: "queued" })).toMatchObject({
      labelZh: "排队等待中",
      tone: "queued",
    });

    expect(parseLifecyclePayload("lifecycle", { state: "waiting" })).toMatchObject({
      labelZh: "等待确认",
      tone: "waiting",
    });

    expect(parseLifecyclePayload("run.aborted", { stopReason: "user" })).toMatchObject({
      labelZh: "已中止",
      tone: "interrupted",
    });

    expect(
      parseLifecyclePayload("turn_failed", {
        status: "failed",
        failure: { code: 401, message: "unauthorized" },
      }),
    ).toMatchObject({
      labelZh: "执行失败",
      tone: "fail",
      detailZh: expect.stringContaining("登录状态已失效"),
    });
  });
});

describe("parsePlanPayload", () => {
  it("parses structured steps and counts completed entries", () => {
    const parsed = parsePlanPayload({
      title: "迁移计划",
      steps: [
        { title: "读设计稿", status: "completed" },
        { title: "写实现", status: "in_progress" },
        { title: "跑验证", status: "pending" },
      ],
    });
    expect(parsed).toEqual({
      title: "迁移计划",
      completedCount: 1,
      steps: [
        { text: "读设计稿", status: "completed" },
        { text: "写实现", status: "in_progress" },
        { text: "跑验证", status: "pending" },
      ],
    });
  });

  it.each(["inProgress", "in_progress"])("normalizes %s in replayed plan steps", (status) => {
    const parsed = parsePlanPayload({
      plan: [{ step: "核对清单", status }],
    });
    expect(parsed?.steps).toEqual([{ text: "核对清单", status: "in_progress" }]);
    expect(parsed?.completedCount).toBe(0);
  });

  it("parses markdown checklist strings", () => {
    const parsed = parsePlanPayload("- [x] 步骤一\n- [ ] 步骤二");
    expect(parsed?.completedCount).toBe(1);
    expect(parsed?.steps).toEqual([
      { text: "步骤一", status: "completed" },
      { text: "步骤二", status: "pending" },
    ]);
  });
});

describe("parseSubagentPayload, parseApprovalPayload, parseBackgroundPayload", () => {
  it("extracts subagent start and completion report with childThreadId", () => {
    expect(
      parseSubagentPayload("subagent.updated", {
        childThreadId: "agent:metre:sub-42",
        title: "测试分身",
        status: "started",
      }),
    ).toEqual({
      childThreadId: "agent:metre:sub-42",
      title: "测试分身",
      phase: "started",
      phaseLabelZh: "子会话开始",
      summary: null,
      stopThreadId: "agent:metre:sub-42",
    });

    expect(
      parseSubagentPayload("subagent.updated", {
        childThreadId: "agent:metre:sub-42",
        title: "测试分身",
        status: "completed",
        summary: "全部 12 条用例通过",
      }),
    ).toEqual({
      childThreadId: "agent:metre:sub-42",
      title: "测试分身",
      phase: "completed",
      phaseLabelZh: "子会话回报",
      summary: "全部 12 条用例通过",
      stopThreadId: "agent:metre:sub-42",
    });
  });

  it.each([
    ["pending", "后台任务等待执行"],
    ["running", "后台任务运行中"],
    ["in_progress", "后台任务运行中"],
    ["completed", "后台任务已完成"],
    ["future-protocol-state", "后台任务运行中"],
  ])("maps the background work status %s without altering its job details", (status, label) => {
    expect(
      parseBackgroundPayload("background_work", {
        provider: "antigravity",
        jobId: "job-1",
        status,
        summary: "构建任务",
      }),
    ).toEqual({
      statusLabelZh: label,
      jobId: "job-1",
      detail: "构建任务",
    });
  });

  it("keeps cancellation precedence when the last background status was pending", () => {
    expect(
      parseBackgroundPayload("continuation_cancelled", { jobId: "job-1", status: "pending" })
        ?.statusLabelZh,
    ).toBe("后台任务已取消");
  });

  it("parses approval and background work statuses", () => {
    expect(parseApprovalPayload({ status: "pending", command: "pnpm test" })).toEqual({
      statusLabelZh: "等待审批",
      detail: "pnpm test",
    });
    expect(parseApprovalPayload({ status: "cancelled", command: "rm tmp" })).toEqual({
      statusLabelZh: "审批已拒绝",
      detail: "rm tmp",
    });
    expect(parseBackgroundPayload("background_work", { jobId: "bg-1", status: "running", summary: "编译" })).toEqual({
      statusLabelZh: "后台任务运行中",
      jobId: "bg-1",
      detail: "编译",
    });
    expect(parseBackgroundPayload("continuation_cancelled", { jobId: "bg-1" })).toEqual({
      statusLabelZh: "后台任务已取消",
      jobId: "bg-1",
      detail: null,
    });
  });
});

describe("parseSubagentPayload: childThreadId only from explicit keys", () => {
  it("does not fall back to parent threadId or toolu_ ids", () => {
    expect(parseSubagentPayload("subagent.updated", { threadId: "agent:main", id: "toolu_01", status: "running" })?.childThreadId).toBeNull();
    expect(parseSubagentPayload("subagent.updated", { childThreadId: "toolu_01", status: "running" })?.childThreadId).toBeNull();
    expect(parseSubagentPayload("subagent.updated", { childThreadId: "toolu_01", status: "running" })?.stopThreadId).toBeNull();
    expect(parseSubagentPayload("subagent.updated", { childSessionKey: "agent:x:sub", status: "running" })?.stopThreadId).toBeNull();
    expect(parseSubagentPayload("subagent.updated", { sessionKey: "agent:x:sub", status: "running" })?.childThreadId).toBeNull();
    expect(parseSubagentPayload("subagent.updated", { childThreadId: "agent:main:sub:1", status: "running" })?.childThreadId).toBe("agent:main:sub:1");
  });
});

it("keeps a wrapped text-only background hint without stringifying structured details", () => {
  expect(parseBackgroundPayload("background_work", { data: { detail: "  编译中  " } })).toEqual({
    statusLabelZh: "后台任务运行中",
    jobId: null,
    detail: "编译中",
  });
  expect(parseBackgroundPayload("background_work", { data: { detail: { exitCode: 0 } } })).toBeNull();
});

describe("external engine timeline formats", () => {
  it.each([
    ["usage_limit", "rate-limited", "请求过于频繁"],
    ["auth", "auth-expired", "登录状态已失效"],
    ["network", "disconnected", "网关连接已断开"],
  ])("shows a safe Chinese explanation for failure.class %s", (errorClass, category, title) => {
    const payload = { failure: { class: errorClass } };
    expect(parseErrorPayload(payload)).toMatchObject({ category, title });
    expect(parseLifecyclePayload("turn_failed", payload)).toMatchObject({
      labelZh: "执行失败",
      detailZh: title,
    });
  });

  it("shows a classified interruption as interrupted even with failed status", () => {
    expect(
      parseLifecyclePayload("turn_failed", {
        data: { status: "failed", failure: { class: "Interrupted" }, durationMs: 2500 },
      }),
    ).toEqual({ labelZh: "已中断", tone: "interrupted", durationZh: "2.5 秒", detailZh: null });
  });

  it.each([
    { plan: { explanation: "阶段计划", steps: [{ step: "已核对", status: "completed" }] } },
    { data: { plan: { title: "阶段计划", items: ["- [x] 已核对"] } } },
  ])("uses the nested plan steps or items and title", (payload) => {
    expect(parsePlanPayload(payload)).toEqual({
      title: "阶段计划",
      steps: [{ text: "已核对", status: "completed" }],
      completedCount: 1,
    });
  });

  it("parses streamed checklist lines when structured steps are absent", () => {
    expect(
      parsePlanPayload({
        title: "流式计划",
        plan: { tasks: [] },
        delta: "- [x] 已核对\r\n- [ ] 待检查",
      }),
    ).toEqual({
      title: "流式计划",
      steps: [
        { text: "已核对", status: "completed" },
        { text: "待检查", status: "pending" },
      ],
      completedCount: 1,
    });
  });

  it.each([
    [{ title: "合成标题", name: "合成名称" }, "合成标题"],
    [{ title: " ", name: "合成名称", command: "合成命令" }, "合成名称"],
    [{ command: "合成命令", kind: "待检查" }, "合成命令"],
    [{ kind: "待检查" }, "待检查"],
    ["  合成工具  ", "合成工具"],
  ])("shows usable ACP toolCall detail", (toolCall, detail) => {
    expect(parseApprovalPayload({ data: { toolCall } })).toEqual({
      statusLabelZh: "等待审批",
      detail,
    });
  });

  it("keeps the existing explicit detail ahead of the ACP fallback", () => {
    expect(
      parseApprovalPayload({ command: "合成说明", toolCall: { title: "合成标题" } })?.detail,
    ).toBe("合成说明");
    expect(parseApprovalPayload({ toolCall: { title: " ", name: 42 } })?.detail).toBeNull();
  });
});
