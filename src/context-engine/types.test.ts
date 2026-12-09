import { describe, expect, it } from "vitest";
import {
  ContextEngineRuntimeSettingsUnavailableError,
  ContextEngineRuntimeSettingsUnsupportedError,
  resolveCompactionSuccessorTranscript,
  type CompactResult,
} from "./types.js";

describe("context engine runtime settings errors", () => {
  it("unavailable error carries code, name and message", () => {
    const err = new ContextEngineRuntimeSettingsUnavailableError("nope");
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("context_engine_runtime_settings_unavailable");
    expect(err.name).toBe("ContextEngineRuntimeSettingsUnavailableError");
    expect(err.message).toBe("nope");
  });

  it("unsupported error carries code, name and message", () => {
    const err = new ContextEngineRuntimeSettingsUnsupportedError("unsupported");
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("context_engine_runtime_settings_unsupported");
    expect(err.name).toBe("ContextEngineRuntimeSettingsUnsupportedError");
    expect(err.message).toBe("unsupported");
  });

  it("allows construction without a message", () => {
    expect(new ContextEngineRuntimeSettingsUnavailableError().message).toBe("");
    expect(new ContextEngineRuntimeSettingsUnsupportedError().message).toBe("");
  });
});

describe("resolveCompactionSuccessorTranscript", () => {
  const base = { ok: true, compacted: true } as const;

  it("returns undefined fields when there is no result", () => {
    expect(resolveCompactionSuccessorTranscript({ ...base } as CompactResult)).toEqual({
      sessionId: undefined,
      sessionFile: undefined,
    });
  });

  it("prefers the typed sessionTarget", () => {
    const result = {
      ...base,
      result: {
        sessionId: "legacy-id",
        sessionFile: "/legacy.jsonl",
        sessionTarget: { kind: "file", sessionId: "typed-id", sessionFile: "/typed.jsonl" },
      },
    } as unknown as CompactResult;
    expect(resolveCompactionSuccessorTranscript(result)).toEqual({
      sessionId: "typed-id",
      sessionFile: "/typed.jsonl",
    });
  });

  it("falls back to the deprecated raw fields when sessionTarget is absent", () => {
    const result = {
      ...base,
      result: { sessionId: "legacy-id", sessionFile: "/legacy.jsonl" },
    } as unknown as CompactResult;
    expect(resolveCompactionSuccessorTranscript(result)).toEqual({
      sessionId: "legacy-id",
      sessionFile: "/legacy.jsonl",
    });
  });

  it("resolves each field independently", () => {
    const result = {
      ...base,
      result: {
        sessionId: "legacy-id",
        sessionFile: "/legacy.jsonl",
        sessionTarget: { kind: "file", sessionId: "typed-id" },
      },
    } as unknown as CompactResult;
    expect(resolveCompactionSuccessorTranscript(result)).toEqual({
      sessionId: "typed-id",
      sessionFile: "/legacy.jsonl",
    });
  });
});
