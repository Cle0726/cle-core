/**
 * Tests OAuth PKCE and form-encoding helpers.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  generateHexPkceVerifierChallenge,
  generatePkceVerifierChallenge,
  toFormUrlEncoded,
} from "./oauth-utils.js";

describe("toFormUrlEncoded", () => {
  it("encodes keys and values", () => {
    expect(toFormUrlEncoded({ a: "1 2", "b&c": "d=e" })).toBe("a=1%202&b%26c=d%3De");
  });

  it("returns an empty string for an empty object", () => {
    expect(toFormUrlEncoded({})).toBe("");
  });
});

describe("PKCE helpers", () => {
  it("derives the challenge as the S256 base64url digest of the verifier", () => {
    const { verifier, challenge } = generatePkceVerifierChallenge();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("produces a 64-char hex verifier for the hex variant", () => {
    const { verifier, challenge } = generateHexPkceVerifierChallenge();
    expect(verifier).toMatch(/^[0-9a-f]{64}$/);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("generates distinct verifiers across calls", () => {
    expect(generatePkceVerifierChallenge().verifier).not.toBe(
      generatePkceVerifierChallenge().verifier,
    );
  });
});
