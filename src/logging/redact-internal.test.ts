// Internal redaction marker tests cover the symbol-keyed full-context flag.
import { describe, expect, it } from "vitest";
import {
  isFullContextToolPayloadRedaction,
  withFullContextToolPayloadRedaction,
} from "./redact-internal.js";

describe("full-context tool payload redaction marker", () => {
  it("is false for undefined and plain configs", () => {
    expect(isFullContextToolPayloadRedaction(undefined)).toBe(false);
    expect(isFullContextToolPayloadRedaction({ level: "info" })).toBe(false);
  });

  it("marks a copy of the config without mutating the original", () => {
    const base = { level: "debug" } as const;
    const marked = withFullContextToolPayloadRedaction(base);
    expect(marked).not.toBe(base);
    expect(marked.level).toBe("debug");
    expect(isFullContextToolPayloadRedaction(marked)).toBe(true);
    expect(isFullContextToolPayloadRedaction(base)).toBe(false);
  });

  it("does not expose the marker through string keys or JSON", () => {
    const marked = withFullContextToolPayloadRedaction({ level: "info" });
    expect(Object.keys(marked)).toEqual(["level"]);
    expect(JSON.parse(JSON.stringify(marked))).toEqual({ level: "info" });
  });
});
