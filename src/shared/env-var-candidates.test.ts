import { describe, expect, it } from "vitest";
import { appendUniqueEnvVarCandidates } from "./env-var-candidates.js";

describe("appendUniqueEnvVarCandidates", () => {
  it("appends trimmed keys under the trimmed owner id", () => {
    const target: Record<string, string[]> = {};
    appendUniqueEnvVarCandidates(target, " openai ", [" OPENAI_API_KEY ", "OPENAI_ORG"]);
    expect(target).toEqual({ openai: ["OPENAI_API_KEY", "OPENAI_ORG"] });
  });

  it("dedupes against existing and repeated keys", () => {
    const target: Record<string, string[]> = { a: ["K1"] };
    appendUniqueEnvVarCandidates(target, "a", ["K1", "K2", "K2", " K1 "]);
    expect(target.a).toEqual(["K1", "K2"]);
  });

  it("skips blank keys", () => {
    const target: Record<string, string[]> = {};
    appendUniqueEnvVarCandidates(target, "a", ["", "  ", "K"]);
    expect(target.a).toEqual(["K"]);
  });

  it("does not create a bucket for blank owners or empty key lists", () => {
    const target: Record<string, string[]> = {};
    appendUniqueEnvVarCandidates(target, "  ", ["K"]);
    appendUniqueEnvVarCandidates(target, "a", []);
    expect(target).toEqual({});
  });
});
