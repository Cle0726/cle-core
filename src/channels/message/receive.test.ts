// Receive context tests cover ack policy staging and idempotent ack/nack transitions.
import { describe, expect, it, vi } from "vitest";
import { createMessageReceiveContext, shouldAckMessageAfterStage } from "./receive.js";

describe("shouldAckMessageAfterStage", () => {
  it("acks only at the stage matching the policy", () => {
    expect(shouldAckMessageAfterStage("after_receive_record", "receive_record")).toBe(true);
    expect(shouldAckMessageAfterStage("after_receive_record", "agent_dispatch")).toBe(false);
    expect(shouldAckMessageAfterStage("after_agent_dispatch", "agent_dispatch")).toBe(true);
    expect(shouldAckMessageAfterStage("after_agent_dispatch", "durable_send")).toBe(false);
    expect(shouldAckMessageAfterStage("after_durable_send", "durable_send")).toBe(true);
    expect(shouldAckMessageAfterStage("after_durable_send", "receive_record")).toBe(false);
  });

  it("never acks automatically for the manual policy", () => {
    for (const stage of ["receive_record", "agent_dispatch", "durable_send", "manual"] as const) {
      expect(shouldAckMessageAfterStage("manual", stage)).toBe(false);
    }
  });
});

describe("createMessageReceiveContext", () => {
  const base = { id: "m1", channel: "telegram", message: { text: "hi" } };

  it("applies defaults", () => {
    const ctx = createMessageReceiveContext({ ...base, receivedAt: 10 });
    expect(ctx).toMatchObject({
      id: "m1",
      channel: "telegram",
      ackPolicy: "after_receive_record",
      ackState: "pending",
      receivedAt: 10,
    });
    expect(ctx).not.toHaveProperty("accountId");
    expect(ctx.signal.aborted).toBe(false);
    expect(ctx.shouldAckAfter("receive_record")).toBe(true);
    expect(ctx.shouldAckAfter("durable_send")).toBe(false);
  });

  it("keeps accountId and a supplied signal", () => {
    const controller = new AbortController();
    const ctx = createMessageReceiveContext({
      ...base,
      accountId: "acct",
      signal: controller.signal,
      ackPolicy: "manual",
    });
    expect(ctx.accountId).toBe("acct");
    expect(ctx.signal).toBe(controller.signal);
    expect(ctx.shouldAckAfter("receive_record")).toBe(false);
  });

  it("acks once and calls onAck idempotently", async () => {
    const onAck = vi.fn();
    const ctx = createMessageReceiveContext({ ...base, onAck });
    await ctx.ack();
    await ctx.ack();
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(ctx.ackState).toBe("acked");
    expect(typeof ctx.ackedAt).toBe("number");
  });

  it("stays pending when onAck throws", async () => {
    const ctx = createMessageReceiveContext({
      ...base,
      onAck: () => {
        throw new Error("ack failed");
      },
    });
    await expect(ctx.ack()).rejects.toThrow("ack failed");
    expect(ctx.ackState).toBe("pending");
    expect(ctx.ackedAt).toBeUndefined();
  });

  it("records nack error messages for Error and non-Error values", async () => {
    const onNack = vi.fn();
    const ctx = createMessageReceiveContext({ ...base, onNack });
    await ctx.nack(new Error("boom"));
    expect(ctx.ackState).toBe("nacked");
    expect(ctx.nackErrorMessage).toBe("boom");
    expect(onNack).toHaveBeenCalledWith(expect.any(Error));
    await ctx.nack("plain");
    expect(ctx.nackErrorMessage).toBe("plain");
  });

  it("clears a previous nack error after a successful ack", async () => {
    const ctx = createMessageReceiveContext(base);
    await ctx.nack("transient");
    expect(ctx.nackErrorMessage).toBe("transient");
    await ctx.ack();
    expect(ctx.ackState).toBe("acked");
    expect(ctx.nackErrorMessage).toBeUndefined();
  });
});
