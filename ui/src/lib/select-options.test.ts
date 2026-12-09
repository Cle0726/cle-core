// Control UI tests cover select option de-duplication.
import { describe, expect, it } from "vitest";
import { pushUniqueTrimmedSelectOption } from "./select-options.ts";

describe("pushUniqueTrimmedSelectOption", () => {
  it("pushes a trimmed value with the computed label", () => {
    const options: { value: string; label: string }[] = [];
    const seen = new Set<string>();
    pushUniqueTrimmedSelectOption(options, seen, "  Foo  ", (v) => `label:${v}`);
    expect(options).toEqual([{ value: "Foo", label: "label:Foo" }]);
    expect(seen.has("foo")).toBe(true);
  });

  it("ignores empty and whitespace-only values", () => {
    const options: { value: string; label: string }[] = [];
    const seen = new Set<string>();
    pushUniqueTrimmedSelectOption(options, seen, "", (v) => v);
    pushUniqueTrimmedSelectOption(options, seen, "   ", (v) => v);
    expect(options).toEqual([]);
    expect(seen.size).toBe(0);
  });

  it("de-duplicates case-insensitively and keeps the first spelling", () => {
    const options: { value: string; label: string }[] = [];
    const seen = new Set<string>();
    pushUniqueTrimmedSelectOption(options, seen, "Alpha", (v) => v);
    pushUniqueTrimmedSelectOption(options, seen, " alpha ", (v) => v);
    pushUniqueTrimmedSelectOption(options, seen, "ALPHA", (v) => v);
    pushUniqueTrimmedSelectOption(options, seen, "beta", (v) => v);
    expect(options.map((o) => o.value)).toEqual(["Alpha", "beta"]);
  });

  it("respects a pre-populated seen set without calling the label function", () => {
    const options: { value: string; label: string }[] = [];
    const seen = new Set<string>(["gamma"]);
    let calls = 0;
    pushUniqueTrimmedSelectOption(options, seen, "Gamma", (v) => {
      calls += 1;
      return v;
    });
    expect(options).toEqual([]);
    expect(calls).toBe(0);
  });
});
