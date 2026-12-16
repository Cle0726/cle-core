// Link-understanding defaults tests pin the documented fallback constants.
import { describe, expect, it } from "vitest";
import { DEFAULT_LINK_TIMEOUT_SECONDS, DEFAULT_MAX_LINKS } from "./defaults.js";

describe("link-understanding defaults", () => {
  it("keeps the default timeout at 30 seconds", () => {
    expect(DEFAULT_LINK_TIMEOUT_SECONDS).toBe(30);
  });

  it("keeps the default link cap at 3", () => {
    expect(DEFAULT_MAX_LINKS).toBe(3);
  });
});
