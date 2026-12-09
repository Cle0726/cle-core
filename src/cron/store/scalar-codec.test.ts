// Cron scalar codec tests cover JSON and SQLite flag conversions.
import { describe, expect, it } from "vitest";
import {
  booleanToInteger,
  integerToBoolean,
  normalizeNumber,
  parseJsonArray,
  parseJsonObject,
  parseJsonValue,
  serializeJson,
} from "./scalar-codec.js";

describe("parseJsonObject", () => {
  it("returns parsed objects and arrays", () => {
    expect(parseJsonObject('{"a":1}', {})).toEqual({ a: 1 });
    expect(parseJsonObject("[1]", null)).toEqual([1]);
  });

  it("returns the fallback for malformed or non-object JSON", () => {
    const fallback = { fb: true };
    expect(parseJsonObject("{oops", fallback)).toBe(fallback);
    expect(parseJsonObject("null", fallback)).toBe(fallback);
    expect(parseJsonObject("5", fallback)).toBe(fallback);
    expect(parseJsonObject('"s"', fallback)).toBe(fallback);
  });
});

describe("parseJsonValue", () => {
  it("returns any valid JSON value without shape validation", () => {
    expect(parseJsonValue("5", 0)).toBe(5);
    expect(parseJsonValue("null", "x")).toBeNull();
    expect(parseJsonValue('"s"', "x")).toBe("s");
  });

  it("returns the fallback only on parse failure", () => {
    expect(parseJsonValue("{bad", "fb")).toBe("fb");
  });
});

describe("boolean/integer flags", () => {
  it("maps booleans to nullable integers", () => {
    expect(booleanToInteger(true)).toBe(1);
    expect(booleanToInteger(false)).toBe(0);
    expect(booleanToInteger(undefined)).toBeNull();
  });

  it("maps integers back to booleans and keeps null as undefined", () => {
    expect(integerToBoolean(1)).toBe(true);
    expect(integerToBoolean(0)).toBe(false);
    expect(integerToBoolean(BigInt(2))).toBe(true);
    expect(integerToBoolean(null)).toBeUndefined();
  });
});

describe("serializeJson", () => {
  it("serializes values and maps nullish to null", () => {
    expect(serializeJson({ a: [1] })).toBe('{"a":[1]}');
    expect(serializeJson(0)).toBe("0");
    expect(serializeJson(null)).toBeNull();
    expect(serializeJson(undefined)).toBeNull();
  });
});

describe("parseJsonArray", () => {
  it("keeps only string entries", () => {
    expect(parseJsonArray('["a",1,null,"b"]')).toEqual(["a", "b"]);
  });

  it("returns undefined for empty, malformed, or non-array input", () => {
    expect(parseJsonArray(null)).toBeUndefined();
    expect(parseJsonArray("")).toBeUndefined();
    expect(parseJsonArray("{bad")).toBeUndefined();
    expect(parseJsonArray('{"a":1}')).toBeUndefined();
  });
});

describe("normalizeNumber", () => {
  it("is re-exported from the sqlite number helper", () => {
    expect(normalizeNumber(3)).toBe(3);
  });
});
