import { describe, expect, it } from "vitest";
import {
  isDisconnectAnomalyTransition,
  isApprovalPromptThreadEvent,
  detectTaskCompletions,
  notificationEventTitle,
  type TaskCompletionSignal,
} from "./notification-triggers.ts";
import type { MetreBoardMarkView, MetreBoardVoiceView } from "../../controllers/board-controller.ts";

describe("isDisconnectAnomalyTransition", () => {
  it("fires on connected -> reconnecting", () => {
    expect(isDisconnectAnomalyTransition("connected", "reconnecting")).toBe(true);
  });

  it("fires on connected -> disconnected", () => {
    expect(isDisconnectAnomalyTransition("connected", "disconnected")).toBe(true);
  });

  it("does not fire on repeated reconnecting ticks while already offline", () => {
    expect(isDisconnectAnomalyTransition("reconnecting", "reconnecting")).toBe(false);
  });

  it("does not fire on the very first connect (connecting -> connected is not a drop)", () => {
    expect(isDisconnectAnomalyTransition("connecting", "connected")).toBe(false);
    expect(isDisconnectAnomalyTransition("disconnected", "connecting")).toBe(false);
  });

  it("does not fire on recovering back to connected", () => {
    expect(isDisconnectAnomalyTransition("reconnecting", "connected")).toBe(false);
  });
});

describe("isApprovalPromptThreadEvent", () => {
  it("matches pending_request and its dotted sub-kinds", () => {
    expect(isApprovalPromptThreadEvent({ kind: "pending_request" })).toBe(true);
    expect(isApprovalPromptThreadEvent({ kind: "pending_request.created" })).toBe(true);
  });

  it("matches any kind containing approval or user_question, case-insensitively", () => {
    expect(isApprovalPromptThreadEvent({ kind: "EXEC_APPROVAL_REQUESTED" })).toBe(true);
    expect(isApprovalPromptThreadEvent({ kind: "session_user_question" })).toBe(true);
  });

  it("does not match unrelated kinds", () => {
    expect(isApprovalPromptThreadEvent({ kind: "message.created" })).toBe(false);
  });
});

function voice(threadId: string, mark: MetreBoardMarkView, title = `标题-${threadId}`): MetreBoardVoiceView {
  return {
    threadId,
    parentThreadId: null,
    title,
    model: null,
    external: false,
    provider: null,
    mark,
    status: null,
    doing: mark === "run",
    startedAt: null,
    endedAt: null,
    requestAt: null,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
  };
}

describe("detectTaskCompletions", () => {
  it("notifies once per run even when the gateway retains the run mark after completion", () => {
    const marks = new Map<string, MetreBoardMarkView>();
    const running = voice("t1", "run");
    const settled = { ...running, doing: false, endedAt: 100 };
    const signal = { threadId: running.threadId, title: running.title };

    expect(detectTaskCompletions([running], marks)).toEqual([]);
    expect(detectTaskCompletions([settled], marks)).toEqual([signal]);
    expect(detectTaskCompletions([settled], marks)).toEqual([]);
    expect(detectTaskCompletions([{ ...settled, mark: "done" }], marks)).toEqual([]);
    expect(detectTaskCompletions([running], marks)).toEqual([]);
    expect(detectTaskCompletions([{ ...settled, endedAt: 200 }], marks)).toEqual([signal]);
  });

  it("does not report an already settled first snapshot when its mark later becomes done", () => {
    const marks = new Map<string, MetreBoardMarkView>();
    const settled = { ...voice("t1", "run"), doing: false, endedAt: 100 };
    expect(detectTaskCompletions([settled], marks)).toEqual([]);
    expect(detectTaskCompletions([{ ...settled, mark: "done" }], marks)).toEqual([]);
  });

  it("emits a signal only for a voice that transitions from run to done", () => {
    const lastMark = new Map<string, MetreBoardMarkView>([["t1", "run"]]);
    const signals = detectTaskCompletions([voice("t1", "done", "任务一")], lastMark);
    expect(signals).toStrictEqual<readonly TaskCompletionSignal[]>([
      { threadId: "t1", title: "任务一" },
    ]);
  });

  it("does not emit for a voice seen as done for the first time (no prior run baseline)", () => {
    const lastMark = new Map<string, MetreBoardMarkView>();
    const signals = detectTaskCompletions([voice("t1", "done")], lastMark);
    expect(signals).toStrictEqual([]);
  });

  it("does not emit for a wait -> run or run -> fail transition", () => {
    const lastMark = new Map<string, MetreBoardMarkView>([
      ["t1", "wait"],
      ["t2", "run"],
    ]);
    const signals = detectTaskCompletions([voice("t1", "run"), voice("t2", "fail")], lastMark);
    expect(signals).toStrictEqual([]);
  });

  it("does not re-emit on a repeated call once already done", () => {
    const lastMark = new Map<string, MetreBoardMarkView>([["t1", "run"]]);
    expect(detectTaskCompletions([voice("t1", "done")], lastMark)).toHaveLength(1);
    expect(detectTaskCompletions([voice("t1", "done")], lastMark)).toStrictEqual([]);
  });

  it("always records the current mark, matched or not", () => {
    const lastMark = new Map<string, MetreBoardMarkView>();
    detectTaskCompletions([voice("t1", "wait")], lastMark);
    expect(lastMark.get("t1")).toBe("wait");
  });

  it("handles multiple voices independently in one snapshot", () => {
    const lastMark = new Map<string, MetreBoardMarkView>([
      ["t1", "run"],
      ["t2", "run"],
    ]);
    const signals = detectTaskCompletions(
      [voice("t1", "done", "甲"), voice("t2", "run", "乙")],
      lastMark,
    );
    expect(signals).toStrictEqual([{ threadId: "t1", title: "甲" }]);
  });
});


describe("notificationEventTitle", () => {
  it("uses the board voice title or approval reason, and falls back for missing labels", () => {
    expect(notificationEventTitle("task_complete", "  构建结束  ")).toBe("构建结束");
    expect(notificationEventTitle("approval_prompt", "需要读取文件")).toBe("需要读取文件");
    expect(notificationEventTitle("task_complete", "  ")).toBe("任务完成");
    expect(notificationEventTitle("approval_prompt", undefined)).toBe("待你审批");
  });
});
