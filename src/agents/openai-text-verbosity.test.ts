/** Tests OpenAI text verbosity param normalization. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("./embedded-agent-runner/logger.js", () => ({ log: { warn } }));

import { resolveOpenAITextVerbosity } from "./openai-text-verbosity.js";

describe("resolveOpenAITextVerbosity", () => {
  beforeEach(() => {
    warn.mockClear();
  });

  it("returns undefined without warning when unset", () => {
    expect(resolveOpenAITextVerbosity(undefined)).toBeUndefined();
    expect(resolveOpenAITextVerbosity({})).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("accepts low/medium/high case-insensitively with whitespace", () => {
    expect(resolveOpenAITextVerbosity({ textVerbosity: "low" })).toBe("low");
    expect(resolveOpenAITextVerbosity({ textVerbosity: " HIGH " })).toBe("high");
    expect(resolveOpenAITextVerbosity({ textVerbosity: "Medium" })).toBe("medium");
    expect(warn).not.toHaveBeenCalled();
  });

  it("accepts the snake_case key and prefers camelCase", () => {
    expect(resolveOpenAITextVerbosity({ text_verbosity: "high" })).toBe("high");
    expect(resolveOpenAITextVerbosity({ textVerbosity: "low", text_verbosity: "high" })).toBe(
      "low",
    );
  });

  it("warns and ignores invalid strings", () => {
    expect(resolveOpenAITextVerbosity({ textVerbosity: "loud" })).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("ignoring invalid OpenAI text verbosity param: loud");
  });

  it("warns with the type name for non-string values", () => {
    expect(resolveOpenAITextVerbosity({ textVerbosity: 3 })).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("ignoring invalid OpenAI text verbosity param: number");
  });
});
