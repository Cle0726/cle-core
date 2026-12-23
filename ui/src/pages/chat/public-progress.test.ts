/* @vitest-environment jsdom */

// K6-15 progress: TDD contract for pure rules migrated from
// ui/injections/laolao-progress.js (super-pinkie main, 37 lines).
import { describe, expect, it } from "vitest";
import {
  isDefaultAssistantName,
  isPublicProgressSession,
  migratePublicProgressSettings,
  PUBLIC_PROGRESS_STORAGE_KEY,
  type ProgressSettings,
} from "./public-progress.ts";

function settings(overrides: Partial<ProgressSettings> = {}): ProgressSettings {
  return {
    chatShowThinking: true,
    chatShowToolCalls: true,
    chatPersistCommentary: false,
    ...overrides,
  };
}

describe("PUBLIC_PROGRESS_STORAGE_KEY", () => {
  it("matches the injection's one-time migration key", () => {
    expect(PUBLIC_PROGRESS_STORAGE_KEY).toBe("laolao:public-progress:v4");
  });
});

describe("migratePublicProgressSettings", () => {
  it("defaults thinking on, tool calls on and commentary persistence on for a fresh store", () => {
    expect(migratePublicProgressSettings(settings(), null)).toEqual({
      settings: settings({ chatShowThinking: true, chatPersistCommentary: true }),
      migrated: true,
      shouldPersist: true,
    });
  });

  it("does not re-apply when the storage flag is set", () => {
    const input = settings();
    expect(migratePublicProgressSettings(input, "1")).toEqual({
      settings: input,
      migrated: false,
      shouldPersist: false,
    });
  });

  it("keeps the caller's other settings untouched", () => {
    const input = { ...settings(), theme: "dark" } as ProgressSettings;
    const result = migratePublicProgressSettings(input, null);
    expect(result.settings).toEqual({
      ...input,
      chatShowThinking: true,
      chatShowToolCalls: true,
      chatPersistCommentary: true,
    });
  });

  it("records a fresh v4 migration even when all settings already match", () => {
    const already = settings({ chatShowThinking: true, chatPersistCommentary: true });
    expect(migratePublicProgressSettings(already, null)).toEqual({
      settings: already,
      migrated: true,
      shouldPersist: true,
    });
  });
});

describe("isPublicProgressSession", () => {
  it("matches only the five Pinkie agent families with the legacy colon-delimited prefix", () => {
    for (const key of [
      "agent:main:main",
      "agent:project:abc",
      "agent:thinking:abc",
      "agent:learning:abc",
      "agent:unrestricted:abc",
      "agent:main:",
    ]) {
      expect(isPublicProgressSession(key)).toBe(true);
    }
  });

  it("rejects other agents and malformed keys", () => {
    for (const key of ["agent:other:main", "agent:main", "main", ""]) {
      expect(isPublicProgressSession(key)).toBe(false);
    }
  });
});

describe("isDefaultAssistantName", () => {
  it("matches the injection's default-name whitelist case-insensitively", () => {
    for (const name of [
      "Assistant",
      "assistant",
      "助手",
      "main",
      "project",
      "thinking",
      "learning",
      "unrestricted",
      "Unrestricted",
    ]) {
      expect(isDefaultAssistantName(name)).toBe(true);
    }
    expect(isDefaultAssistantName("碧琪")).toBe(false);
    expect(isDefaultAssistantName("Custom")).toBe(false);
    expect(isDefaultAssistantName("")).toBe(false);
    expect(isDefaultAssistantName(" Assistant ")).toBe(false);
  });
});
