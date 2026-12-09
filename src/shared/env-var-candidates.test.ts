// Env var candidate tests cover trimming, de-duplication, and bucket creation.
import { describe, expect, it } from "vitest";
import { appendUniqueEnvVarCandidates } from "./env-var-candidates.js";

describe("appendUniqueEnvVarCandidates", () => {
  it("creates a bucket and appends trimmed unique keys in order", () => {
    const target: Record<string, string[]> = {};
    appendUniqueEnvVarCandidates(target, " openai ", [" A_KEY", "B_KEY", "A_KEY"]);
    expect(target).toEqual({ openai: ["A_KEY", "B_KEY"] });
  });

  it("de-duplicates against existing bucket contents", () => {
    const target = { p: ["X"] };
    appendUniqueEnvVarCandidates(target, "p", ["X", "Y"]);
    expect(target.p).toEqual(["X", "Y"]);
  });

  it("skips blank keys", () => {
    const target: Record<string, string[]> = {};
    appendUniqueEnvVarCandidates(target, "p", ["", "  ", "K"]);
    expect(target.p).toEqual(["K"]);
  });

  it("ignores blank owners and empty key lists without creating buckets", () => {
    const target: Record<string, string[]> = {};
    appendUniqueEnvVarCandidates(target, "  ", ["K"]);
    appendUniqueEnvVarCandidates(target, "p", []);
    expect(target).toEqual({});
  });

  it("creates an empty bucket when all keys are blank", () => {
    const target: Record<string, string[]> = {};
    appendUniqueEnvVarCandidates(target, "p", [" "]);
    expect(target).toEqual({ p: [] });
  });
});
