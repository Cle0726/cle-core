import { describe, expect, it, vi } from "vitest";
import {
  buildGatewaySessionEventFields,
  buildGatewaySessionEventRow,
} from "./session-event-payload.js";
import type { GatewaySessionRow } from "./session-utils.js";

vi.mock("../config/io.js", () => ({
  getRuntimeConfig: () => ({
    models: { providers: { mm: { models: [{ id: "small", contextWindow: 128_000 }] } } },
  }),
}));

describe("session event rows", () => {
  // The stored window is left over from the previous, larger model.
  const row = {
    key: "agent:main:dashboard:a",
    kind: "direct",
    modelProvider: "mm",
    model: "small",
    contextTokens: 1_000_000,
    totalTokens: 64_000,
  } as unknown as GatewaySessionRow;

  it.each([
    ["row", () => buildGatewaySessionEventRow(row)],
    ["fields", () => buildGatewaySessionEventFields({ sessionRow: row })],
  ])("pushes the selected model's window and compaction budget (%s)", (_name, build) => {
    expect(build()).toMatchObject({
      contextTokens: 128_000,
      pinkieCompactionBudget: { window: 128_000, threshold: 108_800 },
    });
  });
});
