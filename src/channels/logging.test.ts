// Logging tests cover compact channel diagnostic message formats.
import { describe, expect, it, vi } from "vitest";
import { logAckFailure, logInboundDrop, logTypingFailure } from "./logging.js";

describe("channel logging helpers", () => {
  it("formats inbound drops with and without target", () => {
    const log = vi.fn();
    logInboundDrop({ log, channel: "telegram", reason: "not allowed" });
    logInboundDrop({ log, channel: "telegram", reason: "not allowed", target: "u1" });
    expect(log.mock.calls).toEqual([
      ["telegram: drop not allowed"],
      ["telegram: drop not allowed target=u1"],
    ]);
  });

  it("formats typing failures with optional action and target", () => {
    const log = vi.fn();
    logTypingFailure({ log, channel: "slack", error: new Error("x") });
    logTypingFailure({ log, channel: "slack", target: "c1", action: "stop", error: "bad" });
    expect(log.mock.calls).toEqual([
      ["slack typing failed: Error: x"],
      ["slack typing action=stop failed target=c1: bad"],
    ]);
  });

  it("formats ack cleanup failures", () => {
    const log = vi.fn();
    logAckFailure({ log, channel: "discord", target: "m1", error: "nope" });
    logAckFailure({ log, channel: "discord", error: 5 });
    expect(log.mock.calls).toEqual([
      ["discord ack cleanup failed target=m1: nope"],
      ["discord ack cleanup failed: 5"],
    ]);
  });
});
