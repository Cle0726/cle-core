// Status-state tests cover human-readable channel status labels.
import { describe, expect, it } from "vitest";
import { formatChannelStatusState } from "./status-state.js";

describe("formatChannelStatusState", () => {
  it("keeps linked as-is", () => {
    expect(formatChannelStatusState("linked")).toBe("linked");
  });

  it("humanizes not-linked", () => {
    expect(formatChannelStatusState("not-linked")).toBe("not linked");
  });

  it("humanizes unstable", () => {
    expect(formatChannelStatusState("unstable")).toBe("auth stabilizing");
  });

  it("passes unknown states through unchanged", () => {
    expect(formatChannelStatusState("custom-state")).toBe("custom-state");
    expect(formatChannelStatusState("")).toBe("");
  });
});
