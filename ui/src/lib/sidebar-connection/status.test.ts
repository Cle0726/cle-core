import { describe, expect, it } from "vitest";
import { connectionState, connectionStateLabel } from "./status.js";

describe("connectionState", () => {
  it("is offline whenever not connected, regardless of latency", () => {
    expect(connectionState(false, 10)).toBe("offline");
    expect(connectionState(false, undefined)).toBe("offline");
    expect(connectionState(false, 10000)).toBe("offline");
  });

  it("is online when connected with low or missing latency", () => {
    expect(connectionState(true, 50)).toBe("online");
    expect(connectionState(true, 800)).toBe("online");
    expect(connectionState(true, undefined)).toBe("online");
    expect(connectionState(true, Number.NaN)).toBe("online");
  });

  it("is slow when connected and latency exceeds 800ms", () => {
    expect(connectionState(true, 801)).toBe("slow");
    expect(connectionState(true, 5000)).toBe("slow");
  });

  it("treats a non-finite latency (Infinity) as not slow", () => {
    expect(connectionState(true, Number.POSITIVE_INFINITY)).toBe("online");
  });

  it("boundary: exactly 800ms is still online, not slow", () => {
    expect(connectionState(true, 800)).toBe("online");
  });
});

describe("connectionStateLabel", () => {
  it("uses the default-mode online label when metre is false", () => {
    expect(connectionStateLabel("online", false)).toBe("碧琪在线");
  });

  it("uses the metre-mode online label when metre is true", () => {
    expect(connectionStateLabel("online", true)).toBe("在线");
  });

  it("uses the same slow label regardless of mode", () => {
    expect(connectionStateLabel("slow", false)).toBe("连接较慢");
    expect(connectionStateLabel("slow", true)).toBe("连接较慢");
  });

  it("uses the same offline label regardless of mode", () => {
    expect(connectionStateLabel("offline", false)).toBe("连接断开");
    expect(connectionStateLabel("offline", true)).toBe("连接断开");
  });
});
