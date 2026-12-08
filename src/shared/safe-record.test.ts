import { describe, expect, it } from "vitest";
import { copyArrayEntries, copyRecordEntries, isRecord, readRecordValue } from "./safe-record.js";

const hostile = (): Record<string, unknown> =>
  new Proxy(
    {},
    {
      get() {
        throw new Error("get trap");
      },
      ownKeys() {
        throw new Error("keys trap");
      },
    },
  );

describe("isRecord", () => {
  it("accepts plain objects and rejects arrays and primitives", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("x")).toBe(false);
  });

  it("returns false for revoked proxies instead of throwing", () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(isRecord(proxy)).toBe(false);
  });
});

describe("readRecordValue", () => {
  it("reads properties from records only", () => {
    expect(readRecordValue({ a: 1 }, "a")).toBe(1);
    expect(readRecordValue([1], "0")).toBeUndefined();
    expect(readRecordValue(null, "a")).toBeUndefined();
  });

  it("swallows throwing getters", () => {
    expect(readRecordValue(hostile(), "a")).toBeUndefined();
  });
});

describe("copyArrayEntries", () => {
  it("copies array entries and returns [] for non-arrays", () => {
    expect(copyArrayEntries([1, "a"])).toEqual([1, "a"]);
    expect(copyArrayEntries({ length: 1, 0: "x" })).toEqual([]);
    expect(copyArrayEntries(undefined)).toEqual([]);
  });

  it("skips entries whose index access throws", () => {
    const arr = [1, 2, 3];
    Object.defineProperty(arr, 1, {
      get() {
        throw new Error("bad index");
      },
    });
    expect(copyArrayEntries(arr)).toEqual([1, 3]);
  });

  it("returns [] when length access throws", () => {
    const arr = new Proxy([1], {
      get(target, prop, receiver) {
        if (prop === "length") {
          throw new Error("bad length");
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(copyArrayEntries(arr)).toEqual([]);
  });
});

describe("copyRecordEntries", () => {
  it("keeps only record-valued entries", () => {
    expect(copyRecordEntries({ a: { x: 1 }, b: 2, c: [1], d: null, e: { y: 2 } })).toEqual([
      ["a", { x: 1 }],
      ["e", { y: 2 }],
    ]);
  });

  it("returns [] for non-records and throwing key enumeration", () => {
    expect(copyRecordEntries("x")).toEqual([]);
    expect(copyRecordEntries(hostile())).toEqual([]);
  });
});
