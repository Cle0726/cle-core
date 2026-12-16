// Durable message state tests cover record creation and recovery classification.
import { describe, expect, it } from "vitest";
import { classifyDurableSendRecoveryState, createDurableMessageStateRecord } from "./state.js";
import type { DurableMessageSendIntent, MessageReceipt } from "./types.js";

const intent = {
  id: "intent-1",
  channel: "telegram",
  to: "chat-1",
  durability: "required",
} as unknown as DurableMessageSendIntent;

const receipt: MessageReceipt = {
  primaryPlatformMessageId: "m1",
  platformMessageIds: ["m1"],
  parts: [],
  sentAt: 1000,
};

describe("createDurableMessageStateRecord", () => {
  it("defaults to pending without a receipt", () => {
    const record = createDurableMessageStateRecord({ intent, updatedAt: 5 });
    expect(record).toEqual({ intent, state: "pending", updatedAt: 5 });
    expect("receipt" in record).toBe(false);
    expect("errorMessage" in record).toBe(false);
  });

  it("defaults to sent when a receipt is present", () => {
    const record = createDurableMessageStateRecord({ intent, receipt, updatedAt: 7 });
    expect(record.state).toBe("sent");
    expect(record.receipt).toBe(receipt);
  });

  it("honors an explicit state over the default", () => {
    const record = createDurableMessageStateRecord({
      intent,
      receipt,
      state: "unknown_after_send",
      updatedAt: 1,
    });
    expect(record.state).toBe("unknown_after_send");
  });

  it("normalizes Error and non-Error failures into errorMessage", () => {
    expect(
      createDurableMessageStateRecord({ intent, state: "failed", error: new Error("boom") })
        .errorMessage,
    ).toBe("boom");
    expect(
      createDurableMessageStateRecord({ intent, state: "failed", error: "plain" }).errorMessage,
    ).toBe("plain");
    expect(
      createDurableMessageStateRecord({ intent, state: "failed", error: 42 }).errorMessage,
    ).toBe("42");
  });

  it("uses Date.now when updatedAt is omitted", () => {
    const before = Date.now();
    const record = createDurableMessageStateRecord({ intent });
    expect(record.updatedAt).toBeGreaterThanOrEqual(before);
    expect(record.updatedAt).toBeLessThanOrEqual(Date.now());
  });
});

describe("classifyDurableSendRecoveryState", () => {
  const base = { hasIntent: true, hasReceipt: false, platformSendMayHaveStarted: false };

  it("prioritizes failed, then suppressed, then receipt", () => {
    expect(
      classifyDurableSendRecoveryState({
        ...base,
        failed: true,
        suppressed: true,
        hasReceipt: true,
      }),
    ).toBe("failed");
    expect(classifyDurableSendRecoveryState({ ...base, suppressed: true, hasReceipt: true })).toBe(
      "suppressed",
    );
    expect(classifyDurableSendRecoveryState({ ...base, hasReceipt: true })).toBe("sent");
  });

  it("reports unknown_after_send when a platform send may have started", () => {
    expect(classifyDurableSendRecoveryState({ ...base, platformSendMayHaveStarted: true })).toBe(
      "unknown_after_send",
    );
  });

  it("stays pending without intent or without a started send", () => {
    expect(classifyDurableSendRecoveryState(base)).toBe("pending");
    expect(
      classifyDurableSendRecoveryState({
        hasIntent: false,
        hasReceipt: false,
        platformSendMayHaveStarted: true,
      }),
    ).toBe("pending");
  });
});
