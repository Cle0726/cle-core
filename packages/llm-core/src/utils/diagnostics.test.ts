// Tests diagnostic error extraction and message diagnostic helpers.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendAssistantMessageDiagnostic,
  createAssistantMessageDiagnostic,
  extractDiagnosticError,
  formatThrownValue,
} from "./diagnostics.js";

describe("formatThrownValue", () => {
  it("uses Error message, falling back to name when empty", () => {
    expect(formatThrownValue(new Error("boom"))).toBe("boom");
    expect(formatThrownValue(new TypeError(""))).toBe("TypeError");
  });

  it("returns strings as-is and stringifies other values", () => {
    expect(formatThrownValue("plain")).toBe("plain");
    expect(formatThrownValue(42)).toBe("42");
    expect(formatThrownValue(null)).toBe("null");
    expect(formatThrownValue(undefined)).toBe("undefined");
  });
});

describe("extractDiagnosticError", () => {
  it("wraps non-Error throws as ThrownValue", () => {
    expect(extractDiagnosticError("oops")).toEqual({ name: "ThrownValue", message: "oops" });
  });

  it("extracts name, message, stack and string code from Error", () => {
    const err = Object.assign(new RangeError("bad range"), { code: "E_RANGE" });
    const info = extractDiagnosticError(err);
    expect(info.name).toBe("RangeError");
    expect(info.message).toBe("bad range");
    expect(info.stack).toBe(err.stack);
    expect(info.code).toBe("E_RANGE");
  });

  it("keeps numeric codes and drops other code types", () => {
    expect(extractDiagnosticError(Object.assign(new Error("x"), { code: 503 })).code).toBe(503);
    expect(
      extractDiagnosticError(Object.assign(new Error("x"), { code: {} })).code,
    ).toBeUndefined();
  });

  it("falls back to name when message is empty", () => {
    expect(extractDiagnosticError(new Error("")).message).toBe("Error");
  });
});

describe("assistant message diagnostics", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates a timestamped diagnostic with details", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    const diag = createAssistantMessageDiagnostic("stream_error", "fail", { attempt: 2 });
    expect(diag.type).toBe("stream_error");
    expect(diag.timestamp).toBe(1_700_000_000_000);
    expect(diag.error).toEqual({ name: "ThrownValue", message: "fail" });
    expect(diag.details).toEqual({ attempt: 2 });
  });

  it("appends without mutating the previous diagnostics array", () => {
    const first = createAssistantMessageDiagnostic("a", "one");
    const second = createAssistantMessageDiagnostic("b", "two");
    const message: { diagnostics?: (typeof first)[] } = {};
    appendAssistantMessageDiagnostic(message, first);
    const before = message.diagnostics;
    appendAssistantMessageDiagnostic(message, second);
    expect(message.diagnostics).toEqual([first, second]);
    expect(before).toEqual([first]);
  });
});
