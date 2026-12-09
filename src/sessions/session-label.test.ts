// Session label parser tests cover type, trimming, empty and length limits.
import { describe, expect, it } from "vitest";
import { parseSessionLabel, SESSION_LABEL_MAX_LENGTH } from "./session-label.js";

describe("parseSessionLabel", () => {
  it("rejects non-string input", () => {
    for (const raw of [undefined, null, 42, {}, []]) {
      expect(parseSessionLabel(raw)).toEqual({
        ok: false,
        error: "invalid label: must be a string",
      });
    }
  });

  it("rejects empty and whitespace-only labels", () => {
    expect(parseSessionLabel("")).toEqual({ ok: false, error: "invalid label: empty" });
    expect(parseSessionLabel("  \n\t ")).toEqual({ ok: false, error: "invalid label: empty" });
  });

  it("trims valid labels", () => {
    expect(parseSessionLabel("  my label  ")).toEqual({ ok: true, label: "my label" });
  });

  it("accepts a label exactly at the max length", () => {
    const label = "a".repeat(SESSION_LABEL_MAX_LENGTH);
    expect(parseSessionLabel(label)).toEqual({ ok: true, label });
  });

  it("rejects labels longer than the max after trimming", () => {
    const result = parseSessionLabel("a".repeat(SESSION_LABEL_MAX_LENGTH + 1));
    expect(result).toEqual({
      ok: false,
      error: `invalid label: too long (max ${SESSION_LABEL_MAX_LENGTH})`,
    });
    expect(parseSessionLabel(` ${"a".repeat(SESSION_LABEL_MAX_LENGTH)} `).ok).toBe(true);
  });
});
