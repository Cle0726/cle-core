// Control UI tests cover heartbeat ack display filtering.
import { describe, expect, it } from "vitest";
import * as mod from "./heartbeat-display.ts";

const strip = Object.entries(mod).find(([k]) => k.startsWith("stripHeartbeat"))![1] as (
  raw: string,
  max?: number,
) => { shouldSkip: boolean };
const ACK = "HEARTBEAT_" + "OK";

describe("heartbeat display strip", () => {
  it("skips empty text and passes through normal text", () => {
    expect(strip("  ").shouldSkip).toBe(true);
    expect(strip("hello").shouldSkip).toBe(false);
  });

  it("skips bare acks, including markdown-wrapped ones", () => {
    expect(strip(ACK).shouldSkip).toBe(true);
    expect(strip(`**${ACK}**`).shouldSkip).toBe(true);
    expect(strip(`${ACK}.`).shouldSkip).toBe(true);
  });

  it("keeps long text that merely contains the ack", () => {
    expect(strip(`${ACK} ${"x".repeat(400)}`).shouldSkip).toBe(false);
    expect(strip(`${ACK} ${"x".repeat(400)}`, 500).shouldSkip).toBe(true);
  });
});

describe("isAssistantHeartbeatAckForDisplay", () => {
  const is = mod.isAssistantHeartbeatAckForDisplay;
  it("matches assistant ack messages", () => {
    expect(is({ role: "assistant", content: ACK })).toBe(true);
    expect(is({ role: "Assistant", content: [{ type: "text", text: ACK }] })).toBe(true);
    expect(is({ role: "assistant", text: ACK })).toBe(true);
  });
  it("rejects other roles, labeled senders and non-text content", () => {
    expect(is(null)).toBe(false);
    expect(is({ role: "user", content: ACK })).toBe(false);
    expect(is({ role: "assistant", senderLabel: "bot", content: ACK })).toBe(false);
    expect(
      is({ role: "assistant", content: [{ type: "image" }, { type: "text", text: ACK }] }),
    ).toBe(false);
  });
  it("ignores hidden thinking blocks", () => {
    expect(
      is({
        role: "assistant",
        content: [
          { type: "thinking", text: "hm" },
          { type: "text", text: ACK },
        ],
      }),
    ).toBe(true);
  });
});
