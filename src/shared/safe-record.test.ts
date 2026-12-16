// Tests for defensive record/array helpers.
import { describe, expect, it } from "vitest";
import { copyArrayEntries, copyRecordEntries, isRecord, readRecordValue } from "./safe-record.js";

function throwingProxy(): object {
  return new Proxy(
    {},
    {
      get() {
        throw new Error("trap");
      },
      ownKeys() {
        throw new Error("trap");
      },
    },
  );
}

describe("isRecord", () => {
  it("accepts plain objects only", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("x")).toBe(false);
    expect(isRecord(1)).toBe(false);
  });
});

describe("readRecordValue", () => {
  it("reads existing keys and returns undefined otherwise", () => {
    expect(readRecordValue({ a: 1 }, "a")).toBe(1);
    expect(readRecordValue({ a: 1 }, "b")).toBeUndefined();
    expect(readRecordValue(null, "a")).toBeUndefined();
  });

  it("swallows getter traps", () => {
    expect(readRecordValue(throwingProxy(), "a")).toBeUndefined();
  });
});

describe("copyArrayEntries", () => {
  it("copies arrays and ignores non-arrays", () => {
    expect(copyArrayEntries([1, "a"])).toEqual([1, "a"]);
    expect(copyArrayEntries({ length: 1 })).toEqual([]);
    expect(copyArrayEntries(undefined)).toEqual([]);
  });

  it("skips entries whose index access throws", () => {
    const arr = [1, 2, 3];
    Object.defineProperty(arr, 1, {
      get() {
        throw new Error("trap");
      },
    });
    expect(copyArrayEntries(arr)).toEqual([1, 3]);
  });
});

describe("copyRecordEntries", () => {
  it("keeps only record-valued entries", () => {
    expect(copyRecordEntries({ a: { x: 1 }, b: 2, c: [], d: null })).toEqual([["a", { x: 1 }]]);
  });

  it("returns empty for non-records and trapping objects", () => {
    expect(copyRecordEntries("x")).toEqual([]);
    expect(copyRecordEntries(throwingProxy())).toEqual([]);
  });
});
