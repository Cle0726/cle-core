import { beforeEach, describe, expect, it, vi } from "vitest";

const { compactMock } = vi.hoisted(() => ({ compactMock: vi.fn() }));

vi.mock("../agents/embedded-agent-runner/compact.runtime.js", () => ({
  compactEmbeddedAgentSessionDirect: compactMock,
}));

import { LegacyContextEngine } from "./legacy.js";
import { registerLegacyContextEngine } from "./legacy.registration.js";
import {
  clearContextEnginesForOwner,
  getContextEngineRegistration,
  listContextEngineIds,
} from "./registry.js";

describe("LegacyContextEngine", () => {
  beforeEach(() => {
    compactMock.mockReset();
  });

  it("exposes stable engine info", () => {
    const engine = new LegacyContextEngine();
    expect(engine.info).toEqual({
      id: "legacy",
      name: "Legacy Context Engine",
      version: "1.0.0",
    });
  });

  it("ingest is a no-op", async () => {
    const engine = new LegacyContextEngine();
    const result = await engine.ingest({
      sessionId: "s1",
      message: { role: "user", content: "hi" } as never,
    });
    expect(result).toEqual({ ingested: false });
  });

  it("assemble passes messages through unchanged", async () => {
    const engine = new LegacyContextEngine();
    const messages = [{ role: "user", content: "hi" }] as never[];
    const result = await engine.assemble({ sessionId: "s1", messages });
    expect(result.messages).toBe(messages);
    expect(result.estimatedTokens).toBe(0);
  });

  it("afterTurn and dispose resolve without side effects", async () => {
    const engine = new LegacyContextEngine();
    await expect(
      engine.afterTurn({
        sessionId: "s1",
        sessionFile: "/tmp/s1.jsonl",
        messages: [],
        prePromptMessageCount: 0,
      }),
    ).resolves.toBeUndefined();
    await expect(engine.dispose()).resolves.toBeUndefined();
    expect(compactMock).not.toHaveBeenCalled();
  });

  it("compact delegates to the runtime compaction path", async () => {
    compactMock.mockResolvedValue({ ok: true, compacted: false, reason: "noop" });
    const engine = new LegacyContextEngine();
    const result = await engine.compact({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
      force: true,
    });
    expect(compactMock).toHaveBeenCalledTimes(1);
    expect(compactMock.mock.calls[0]?.[0]).toMatchObject({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
      force: true,
    });
    expect(result).toEqual({ ok: true, compacted: false, reason: "noop", result: undefined });
  });
});

describe("registerLegacyContextEngine", () => {
  beforeEach(() => {
    clearContextEnginesForOwner("core");
  });

  it("registers the legacy engine under the core owner", async () => {
    registerLegacyContextEngine();
    expect(listContextEngineIds()).toContain("legacy");
    const registration = getContextEngineRegistration("legacy");
    expect(registration?.owner).toBe("core");
    const engine = await registration?.factory({});
    expect(engine).toBeInstanceOf(LegacyContextEngine);
  });

  it("allows same-owner refresh without throwing", () => {
    registerLegacyContextEngine();
    expect(() => registerLegacyContextEngine()).not.toThrow();
    expect(listContextEngineIds().filter((id) => id === "legacy")).toHaveLength(1);
  });
});
