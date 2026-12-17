/** Tests agent runtime id normalization and default-runtime detection. */
import { describe, expect, it } from "vitest";
import {
  AUTO_AGENT_RUNTIME_ID,
  OPENCLAW_AGENT_RUNTIME_ID,
  isDefaultAgentRuntimeId,
  normalizeEmbeddedAgentRuntime,
  normalizeOptionalAgentRuntimeId,
  resolveEmbeddedAgentRuntime,
} from "./agent-runtime-id.js";

describe("normalizeEmbeddedAgentRuntime", () => {
  it("defaults empty or missing values to openclaw", () => {
    expect(normalizeEmbeddedAgentRuntime(undefined)).toBe(OPENCLAW_AGENT_RUNTIME_ID);
    expect(normalizeEmbeddedAgentRuntime("   ")).toBe(OPENCLAW_AGENT_RUNTIME_ID);
  });

  it("maps legacy aliases", () => {
    expect(normalizeEmbeddedAgentRuntime("pi")).toBe("openclaw");
    expect(normalizeEmbeddedAgentRuntime(" openclaw ")).toBe("openclaw");
    expect(normalizeEmbeddedAgentRuntime("codex-app-server")).toBe("codex");
    expect(normalizeEmbeddedAgentRuntime("auto")).toBe(AUTO_AGENT_RUNTIME_ID);
  });

  it("passes unknown runtimes through trimmed", () => {
    expect(normalizeEmbeddedAgentRuntime(" custom ")).toBe("custom");
  });
});

describe("normalizeOptionalAgentRuntimeId", () => {
  it("returns undefined for non-strings and blanks", () => {
    expect(normalizeOptionalAgentRuntimeId(undefined)).toBeUndefined();
    expect(normalizeOptionalAgentRuntimeId(5)).toBeUndefined();
    expect(normalizeOptionalAgentRuntimeId("  ")).toBeUndefined();
  });

  it("lowercases then normalizes", () => {
    expect(normalizeOptionalAgentRuntimeId(" PI ")).toBe("openclaw");
    expect(normalizeOptionalAgentRuntimeId("AUTO")).toBe("auto");
    expect(normalizeOptionalAgentRuntimeId("Codex-App-Server")).toBe("codex");
  });
});

describe("resolveEmbeddedAgentRuntime", () => {
  it("ignores the environment and always returns openclaw", () => {
    expect(resolveEmbeddedAgentRuntime({ OPENCLAW_AGENT_RUNTIME: "codex" })).toBe("openclaw");
  });
});

describe("isDefaultAgentRuntimeId", () => {
  it("treats undefined, auto and default as default", () => {
    expect(isDefaultAgentRuntimeId(undefined)).toBe(true);
    expect(isDefaultAgentRuntimeId("auto")).toBe(true);
    expect(isDefaultAgentRuntimeId("default")).toBe(true);
  });

  it("treats concrete runtimes as non-default", () => {
    expect(isDefaultAgentRuntimeId("openclaw")).toBe(false);
    expect(isDefaultAgentRuntimeId("codex")).toBe(false);
  });
});
