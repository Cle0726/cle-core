// K6-16 checkpoint pure helper tests.
import { describe, expect, it } from "vitest";
import {
  CHECKPOINT_ACTION,
  CHECKPOINT_BUSY,
  CHECKPOINT_LABEL,
  CHECKPOINT_REASON,
  actionLabel,
  entryIdOf,
  historyItemForDomId,
  isCheckpointReadonlyKey,
  isCheckpointRunActive,
  normalizeCheckpointPlan,
  reasonLabel,
  restoreSuccessMessage,
} from "./checkpoint-helpers.ts";

describe("checkpoint copy", () => {
  it("keeps the injected labels verbatim", () => {
    expect(CHECKPOINT_LABEL).toBe("回到这一轮之前");
    expect(CHECKPOINT_BUSY).toBe("先停下再回退");
    expect(CHECKPOINT_ACTION.delete).toBe("删掉（这几轮新建的）");
    expect(CHECKPOINT_REASON.exec).toBe("命令行改的，事先没认出来");
    expect(actionLabel("unknown")).toBe("改回原样");
    expect(reasonLabel("unknown")).toBe("还原不了");
    expect(restoreSuccessMessage(3, 2)).toBe("已回到第 3 轮之前，还原了 2 个文件");
  });
});

describe("checkpoint availability", () => {
  it("detects active runs from any of the three flags", () => {
    expect(isCheckpointRunActive({ chatRunId: "r" })).toBe(true);
    expect(isCheckpointRunActive({ chatSending: true })).toBe(true);
    expect(isCheckpointRunActive({ chatStream: "thinking" })).toBe(true);
    expect(isCheckpointRunActive({})).toBe(false);
    expect(isCheckpointRunActive(null)).toBe(false);
  });

  it("marks subagent/persona session keys read-only", () => {
    expect(isCheckpointReadonlyKey("agent:main:subagent:abc")).toBe(true);
    expect(isCheckpointReadonlyKey("agent:main:persona-x")).toBe(true);
    expect(isCheckpointReadonlyKey("agent:main:persona:x")).toBe(true);
    expect(isCheckpointReadonlyKey("agent:main:main")).toBe(false);
  });
});

describe("historyItemForDomId", () => {
  it("matches an exact msg:<id> against id/messageId", () => {
    const history = [
      { id: "a", role: "assistant" },
      { messageId: "b", role: "assistant" },
    ];
    expect(historyItemForDomId("msg:a", history)).toBe(history[0]);
    expect(historyItemForDomId("msg:b", history)).toBe(history[1]);
  });

  it("matches a unique role+timestamp prefix", () => {
    const history = [{ role: "assistant", timestamp: 100 }];
    expect(historyItemForDomId("msg:assistant:100:0", history)).toBe(history[0]);
    expect(historyItemForDomId("msg:user:100:0", history)).toBeNull();
  });

  it("falls back to the last of a same-idempotency-key batch", () => {
    const history = [
      { role: "assistant", timestamp: 100, __openclaw: { idempotencyKey: "k" } },
      { role: "assistant", timestamp: 100, __openclaw: { idempotencyKey: "k" } },
    ];
    expect(historyItemForDomId("msg:assistant:100:2", history)).toBe(history[1]);
  });

  it("returns null when ambiguous or when the message id is not a DOM id", () => {
    expect(historyItemForDomId("plain", [])).toBeNull();
    expect(
      historyItemForDomId("msg:assistant:100:2", [{ role: "assistant", timestamp: 100 }]),
    ).toBeTruthy();
    expect(
      historyItemForDomId("msg:assistant:100:x", [{ role: "assistant", timestamp: 100 }]),
    ).toBeNull();
  });

  it("reads entry ids only from the native __openclaw.id shape", () => {
    expect(entryIdOf({ __openclaw: { id: "e1" } })).toBe("e1");
    expect(entryIdOf({ __openclaw: { id: 5 } })).toBe("");
    expect(entryIdOf(null)).toBe("");
  });
});

describe("normalizeCheckpointPlan", () => {
  it("handles a partial/empty preview result", () => {
    expect(normalizeCheckpointPlan(null)).toEqual({
      turn: 0,
      restore: [],
      conflicts: [],
      unrecoverable: [],
      auditIncomplete: [],
      text: "",
    });
  });

  it("keeps all groups and filters invalid audit entries", () => {
    expect(
      normalizeCheckpointPlan({
        turn: 4,
        restore: [{ path: "a", action: "modify" }],
        conflicts: [{ path: "b", action: "delete" }],
        unrecoverable: [{ path: "c", reason: "too-large" }],
        auditIncomplete: [1, 2, "x" as never],
        text: "草稿",
      }),
    ).toMatchObject({ turn: 4, text: "草稿" });
    expect(
      normalizeCheckpointPlan({ auditIncomplete: [1, 2, "x" as never] }).auditIncomplete,
    ).toEqual([1, 2]);
  });
});
