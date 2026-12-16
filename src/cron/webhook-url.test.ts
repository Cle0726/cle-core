// Cron webhook URL tests cover normalization and rejection of invalid values.
import { describe, expect, it } from "vitest";
import { normalizeHttpWebhookUrl } from "./webhook-url.js";

describe("normalizeHttpWebhookUrl", () => {
  it("returns trimmed http and https URLs", () => {
    expect(normalizeHttpWebhookUrl("  https://example.com/hook  ")).toBe(
      "https://example.com/hook",
    );
    expect(normalizeHttpWebhookUrl("http://example.com/a?b=1")).toBe("http://example.com/a?b=1");
  });

  it("rejects non-string values", () => {
    for (const value of [undefined, null, 42, {}, [], true]) {
      expect(normalizeHttpWebhookUrl(value)).toBeNull();
    }
  });

  it("rejects empty and whitespace-only strings", () => {
    expect(normalizeHttpWebhookUrl("")).toBeNull();
    expect(normalizeHttpWebhookUrl("   ")).toBeNull();
  });

  it("rejects non-http protocols and malformed values", () => {
    expect(normalizeHttpWebhookUrl("ftp://example.com/hook")).toBeNull();
    expect(normalizeHttpWebhookUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeHttpWebhookUrl("not a url")).toBeNull();
  });
});
