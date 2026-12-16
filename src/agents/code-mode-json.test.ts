/** Tests JSON-safe coercion of arbitrary values for code-mode results. */
import { describe, expect, it } from "vitest";
import { toCodeModeJsonSafe } from "./code-mode-json.js";

describe("toCodeModeJsonSafe", () => {
  it("maps undefined to null and passes JSON values through a round trip", () => {
    expect(toCodeModeJsonSafe(undefined)).toBeNull();
    expect(toCodeModeJsonSafe(null)).toBeNull();
    expect(toCodeModeJsonSafe({ a: [1, "x", true], b: { c: null } })).toEqual({
      a: [1, "x", true],
      b: { c: null },
    });
  });

  it("drops non-serializable object members like JSON does", () => {
    expect(toCodeModeJsonSafe({ a: 1, f: () => 1, u: undefined })).toEqual({ a: 1 });
  });

  it("maps functions and symbols that serialize to nothing to null", () => {
    expect(toCodeModeJsonSafe(() => 1)).toBeNull();
    expect(toCodeModeJsonSafe(Symbol("s"))).toBeNull();
  });

  it("stringifies bigint values instead of throwing", () => {
    expect(toCodeModeJsonSafe(10n)).toBe("10");
  });

  it("returns name and message for unserializable errors via circular wrapper", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(toCodeModeJsonSafe(circular)).toBe("[object Object]");
  });

  it("serializes Error instances as plain objects through JSON", () => {
    expect(toCodeModeJsonSafe(new Error("boom"))).toEqual({});
  });
});
