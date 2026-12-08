/** Tests model-provider header classification used by the plaintext credential audit. */
import { describe, expect, it } from "vitest";
import { isLikelySensitiveModelProviderHeaderName } from "./model-provider-header-policy.js";

describe("isLikelySensitiveModelProviderHeaderName", () => {
  it.each(["authorization", "proxy-authorization", "x-api-key", "api-key"])(
    "flags exact credential header %s",
    (name) => {
      expect(isLikelySensitiveModelProviderHeaderName(name)).toBe(true);
    },
  );

  it("matches case-insensitively", () => {
    expect(isLikelySensitiveModelProviderHeaderName("Authorization")).toBe(true);
    expect(isLikelySensitiveModelProviderHeaderName("X-API-KEY")).toBe(true);
  });

  it("flags provider-specific names containing a sensitive fragment", () => {
    expect(isLikelySensitiveModelProviderHeaderName("x-vendor-api-key-v2")).toBe(true);
    expect(isLikelySensitiveModelProviderHeaderName("x-user-password")).toBe(true);
    expect(isLikelySensitiveModelProviderHeaderName("X-Credential-Id")).toBe(true);
  });

  it("does not flag ordinary headers", () => {
    expect(isLikelySensitiveModelProviderHeaderName("content-type")).toBe(false);
    expect(isLikelySensitiveModelProviderHeaderName("accept")).toBe(false);
    expect(isLikelySensitiveModelProviderHeaderName("x-request-id")).toBe(false);
  });

  it("returns false for empty or whitespace-only input", () => {
    expect(isLikelySensitiveModelProviderHeaderName("")).toBe(false);
    expect(isLikelySensitiveModelProviderHeaderName("   ")).toBe(false);
  });
});
