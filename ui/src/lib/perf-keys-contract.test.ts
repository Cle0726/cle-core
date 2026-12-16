// @vitest-environment node
// K6-17 (#117, #495): exercise only the pure key contract with synthetic strings.
import { describe, expect, it } from "vitest";
import { normalizeMessageKey } from "./perf-keys.ts";

describe("normalizeMessageKey anchor identity", () => {
  it("keeps a nonempty own key verbatim even when a nested bubble is present", () => {
    const own = "msg:user:7:2";
    expect(normalizeMessageKey({ own, nested: "msg:assistant:7001:12" })).toBe(own);
  });

  it("falls back to the nested key when the outer element has an empty id", () => {
    const nested = "msg:assistant:7001:12";
    expect(normalizeMessageKey({ own: "", nested })).toBe("msg:assistant:7001");
    expect(normalizeMessageKey({ own: null, nested })).toBe("msg:assistant:7001");
    expect(normalizeMessageKey({ own: "", nested: null })).toBe("");
  });

  it("drops only the position and preserves the exact role and timestamp across moves", () => {
    for (const role of ["user", "assistant", "system", "tool"]) {
      for (const timestamp of ["000049", "9007199254740993"]) {
        const key = `msg:${role}:${timestamp}`;
        expect(normalizeMessageKey({ nested: `${key}:0` })).toBe(key);
        expect(normalizeMessageKey({ nested: `${key}:31` })).toBe(key);
      }
    }
  });

  it("leaves near misses untouched rather than merging distinct nested keys", () => {
    for (const nested of [
      "msg:custom:7:2",
      "prefix:msg:user:7:2",
      "msg:user:7:2:extra",
      "msg:user:7",
      "msg:user:7:",
      "msg:user:7:id",
      "msg:user:7:-1",
      "msg:user:7.5:2",
      "msg:user::2",
    ]) {
      expect(normalizeMessageKey({ nested }), nested).toBe(nested);
    }
  });
});
