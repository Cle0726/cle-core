/**
 * Tests request URL extraction from fetch-style inputs.
 */
import { describe, expect, it } from "vitest";
import { resolveRequestUrl } from "./request-url.js";

describe("resolveRequestUrl", () => {
  it("returns strings as-is", () => {
    expect(resolveRequestUrl("https://example.com/a")).toBe("https://example.com/a");
  });

  it("stringifies URL objects", () => {
    expect(resolveRequestUrl(new URL("https://example.com/b?x=1"))).toBe(
      "https://example.com/b?x=1",
    );
  });

  it("reads the structural url field of request-like objects", () => {
    const input = { url: "https://example.com/c" } as unknown as RequestInfo;
    expect(resolveRequestUrl(input)).toBe("https://example.com/c");
  });

  it("returns an empty string when no url is available", () => {
    expect(resolveRequestUrl({} as unknown as RequestInfo)).toBe("");
    expect(resolveRequestUrl({ url: 5 } as unknown as RequestInfo)).toBe("");
  });
});
