// Link-understanding defaults tests pin the documented fallback limits.
import { describe, expect, it } from "vitest";
import { DEFAULT_LINK_TIMEOUT_SECONDS, DEFAULT_MAX_LINKS } from "./defaults.js";

describe("link-understanding defaults", () => {
  it("exposes the documented fallbacks", () => {
    expect(DEFAULT_LINK_TIMEOUT_SECONDS).toBe(30);
    expect(DEFAULT_MAX_LINKS).toBe(3);
  });
});
