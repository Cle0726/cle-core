/**
 * Tests webhook numeric option resolution.
 */
import { describe, expect, it } from "vitest";
import { resolveWebhookIntegerOption } from "./webhook-numeric-options.js";

describe("resolveWebhookIntegerOption", () => {
  it("floors finite values", () => {
    expect(resolveWebhookIntegerOption(5.9, 1, { min: 0 })).toBe(5);
  });

  it("uses the fallback for undefined, NaN, and infinite values", () => {
    expect(resolveWebhookIntegerOption(undefined, 7, { min: 0 })).toBe(7);
    expect(resolveWebhookIntegerOption(Number.NaN, 7, { min: 0 })).toBe(7);
    expect(resolveWebhookIntegerOption(Number.POSITIVE_INFINITY, 7, { min: 0 })).toBe(7);
  });

  it("clamps to the minimum", () => {
    expect(resolveWebhookIntegerOption(-3, 5, { min: 1 })).toBe(1);
    expect(resolveWebhookIntegerOption(undefined, 0.5, { min: 1 })).toBe(1);
  });
});
