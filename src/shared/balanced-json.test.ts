import { describe, expect, it } from "vitest";
import { extractBalancedJsonFragments, extractBalancedJsonPrefix } from "./balanced-json.js";

describe("extractBalancedJsonPrefix", () => {
  it("extracts the first object with surrounding text", () => {
    expect(extractBalancedJsonPrefix('call {"a":1} done')).toEqual({
      json: '{"a":1}',
      startIndex: 5,
      endIndex: 11,
    });
  });

  it("extracts arrays and nested structures", () => {
    expect(extractBalancedJsonPrefix('x [1,{"b":[2]}] y')?.json).toBe('[1,{"b":[2]}]');
  });

  it("ignores delimiters inside strings, including escaped quotes", () => {
    const raw = '{"s":"}]\\"}"}tail';
    expect(extractBalancedJsonPrefix(raw)?.json).toBe('{"s":"}]\\"}"}');
  });

  it("returns null for unbalanced or opener-free text", () => {
    expect(extractBalancedJsonPrefix('{"a":1')).toBeNull();
    expect(extractBalancedJsonPrefix("no json")).toBeNull();
    expect(extractBalancedJsonPrefix("")).toBeNull();
  });

  it("honors the openers option", () => {
    expect(extractBalancedJsonPrefix("[1] {a}", { openers: ["{"] })?.json).toBe("{a}");
    expect(extractBalancedJsonPrefix("{a} [1]", { openers: ["["] })?.json).toBe("[1]");
    expect(extractBalancedJsonPrefix("{a}", { openers: ["["] })).toBeNull();
  });
});

describe("extractBalancedJsonFragments", () => {
  it("returns every fragment with absolute indexes", () => {
    const raw = 'a {"x":1} b [2,3] c';
    const fragments = extractBalancedJsonFragments(raw);
    expect(fragments.map((f) => f.json)).toEqual(['{"x":1}', "[2,3]"]);
    for (const f of fragments) {
      expect(raw.slice(f.startIndex, f.endIndex + 1)).toBe(f.json);
    }
  });

  it("stops at the first unbalanced fragment", () => {
    expect(extractBalancedJsonFragments('{"a":1} {"b":').map((f) => f.json)).toEqual(['{"a":1}']);
  });

  it("returns [] when nothing matches", () => {
    expect(extractBalancedJsonFragments("plain")).toEqual([]);
  });
});
