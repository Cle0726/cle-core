import { describe, expect, it } from "vitest";
import type { SafetyControllerPorts } from "./safety-controller.js";
import { safetyControllerCacheKeyChanged } from "./safety-controller-cache.ts";

function fakePorts(): SafetyControllerPorts {
  return {} as SafetyControllerPorts;
}

describe("safetyControllerCacheKeyChanged", () => {
  it("returns false when both cached and basePorts are null, and true when basePorts first arrives", () => {
    expect(safetyControllerCacheKeyChanged(null, null, null)).toBe(false);
    expect(safetyControllerCacheKeyChanged(null, fakePorts(), "agent:metre:s1")).toBe(true);
  });

  it("returns true when basePorts is cleared back to null", () => {
    const ports = fakePorts();
    expect(
      safetyControllerCacheKeyChanged({ basePorts: ports, approvalThreadId: "t1" }, null, "t1"),
    ).toBe(true);
  });

  it("returns false only when both basePorts reference and normalized selectedKey match", () => {
    const portsA = fakePorts();
    const portsB = fakePorts();

    expect(
      safetyControllerCacheKeyChanged({ basePorts: portsA, approvalThreadId: "" }, portsA, null),
    ).toBe(false);
    expect(
      safetyControllerCacheKeyChanged({ basePorts: portsA, approvalThreadId: "t1" }, portsA, "t1"),
    ).toBe(false);
    expect(
      safetyControllerCacheKeyChanged({ basePorts: portsA, approvalThreadId: "t1" }, portsA, "t2"),
    ).toBe(true);
    expect(
      safetyControllerCacheKeyChanged({ basePorts: portsA, approvalThreadId: "t1" }, portsB, "t1"),
    ).toBe(true);
  });
});
