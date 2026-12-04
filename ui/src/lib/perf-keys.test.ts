/* @vitest-environment jsdom */

// K6-17 perf: TDD contract for the pure message-key normalization and offscreen
// buffer from laolao-perf.js (super-pinkie main, 354 lines).
import { describe, expect, it } from "vitest";
import { normalizeMessageKey, OFFSCREEN_BUFFER_PX } from "./perf-keys.ts";

describe("OFFSCREEN_BUFFER_PX", () => {
  it("matches the injection's 1200px offscreen buffer", () => {
    expect(OFFSCREEN_BUFFER_PX).toBe(1200);
  });
});

describe("normalizeMessageKey", () => {
  it("keeps a data-message-id / data-pinkie-process / element id verbatim", () => {
    expect(normalizeMessageKey({ own: "msg:assistant:12:3" })).toBe("msg:assistant:12:3");
    expect(normalizeMessageKey({ own: "process-1" })).toBe("process-1");
    expect(normalizeMessageKey({ own: "custom-id" })).toBe("custom-id");
  });

  it("strips the legacy bubble position suffix from a nested message id", () => {
    expect(normalizeMessageKey({ nested: "msg:user:7:2" })).toBe("msg:user:7");
    expect(normalizeMessageKey({ nested: "msg:assistant:12345:99" })).toBe("msg:assistant:12345");
  });

  it("does not strip non-position suffixes or unrelated keys", () => {
    expect(normalizeMessageKey({ nested: "msg:assistant:abc:2" })).toBe("msg:assistant:abc:2");
    expect(normalizeMessageKey({ nested: "plain-key" })).toBe("plain-key");
    expect(normalizeMessageKey({})).toBe("");
  });
});
