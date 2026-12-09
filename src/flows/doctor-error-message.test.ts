// Doctor error message tests cover control-character scrubbing and length capping.
import { describe, expect, it } from "vitest";
import { scrubDoctorErrorMessage } from "./doctor-error-message.js";

describe("scrubDoctorErrorMessage", () => {
  it("reads the message from Error instances", () => {
    expect(scrubDoctorErrorMessage(new Error("boom"))).toBe("boom");
  });

  it("stringifies non-Error values", () => {
    expect(scrubDoctorErrorMessage("plain")).toBe("plain");
    expect(scrubDoctorErrorMessage(42)).toBe("42");
    expect(scrubDoctorErrorMessage(null)).toBe("null");
    expect(scrubDoctorErrorMessage(undefined)).toBe("undefined");
  });

  it("strips control characters including newline, tab, ESC and DEL", () => {
    expect(scrubDoctorErrorMessage("a\nb\tc\u001b[31md\u007fe")).toBe("abc[31mde");
  });

  it("keeps a message exactly at the 256 char limit", () => {
    const text = "x".repeat(256);
    expect(scrubDoctorErrorMessage(text)).toBe(text);
  });

  it("truncates longer messages to 256 chars with an ellipsis", () => {
    const out = scrubDoctorErrorMessage("y".repeat(300));
    expect(out).toHaveLength(256);
    expect(out.endsWith("...")).toBe(true);
    expect(out.slice(0, 253)).toBe("y".repeat(253));
  });

  it("measures length after stripping control characters", () => {
    const text = `${"z".repeat(256)}\n\n\n`;
    expect(scrubDoctorErrorMessage(text)).toBe("z".repeat(256));
  });
});
