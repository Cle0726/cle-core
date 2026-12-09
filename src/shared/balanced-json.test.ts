// Balanced JSON tests cover fragment scanning across strings, escapes, and nesting.
import { describe, expect, it } from "vitest";
import { extractBalancedJsonFragments, extractBalancedJsonPrefix } from "./balanced-json.js";

describe("extractBalancedJsonPrefix", () => {
  it("extracts the first object with indexes", () => {
    expect(extractBalancedJsonPrefix('say {"a":1} done')).toEqual({
      json: '{"a":1}',
      startIndex: 4,
      endIndex: 10,
    });
  });

  it("extracts arrays and nested structures", () => {
    expect(extractBalancedJsonPrefix('[1,{"b":[2,3]},4] tail')?.json).toBe('[1,{"b":[2,3]},4]');
  });

  it("ignores delimiters inside strings, including escaped quotes", () => {
    const raw = '{"s":"} ] \\" {","t":1}';
    expect(extractBalancedJsonPrefix(raw)?.json).toBe(raw);
  });

  it("returns null when no opener exists or the fragment is unbalanced", () => {
    expect(extractBalancedJsonPrefix("plain text")).toBeNull();
    expect(extractBalancedJsonPrefix('{"a":1')).toBeNull();
    expect(extractBalancedJsonPrefix("")).toBeNull();
  });

  it("honors the openers option", () => {
    expect(extractBalancedJsonPrefix("[1] {2}", { openers: ["{"] })?.json).toBe("{2}");
    expect(extractBalancedJsonPrefix("[1]", { openers: ["{"] })).toBeNull();
  });

  it("ignores mismatched closers", () => {
    expect(extractBalancedJsonPrefix("{]}")?.json).toBe("{]}");
  });
});

describe("extractBalancedJsonFragments", () => {
  it("returns every fragment with absolute indexes", () => {
    const raw = 'a {"x":1} b [2] c {"y":{"z":3}}';
    const frags = extractBalancedJsonFragments(raw);
    expect(frags.map((f) => f.json)).toEqual(['{"x":1}', "[2]", '{"y":{"z":3}}']);
    for (const f of frags) {
      expect(raw.slice(f.startIndex, f.endIndex + 1)).toBe(f.json);
    }
  });

  it("stops at an unbalanced trailing fragment", () => {
    expect(extractBalancedJsonFragments('{"a":1} {"b":').map((f) => f.json)).toEqual(['{"a":1}']);
  });

  it("returns an empty list when nothing matches", () => {
    expect(extractBalancedJsonFragments("nothing")).toEqual([]);
  });
});
