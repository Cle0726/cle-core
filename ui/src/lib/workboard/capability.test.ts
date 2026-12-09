// Control UI tests cover the workboard capability subscribe/notify/dispose lifecycle.
import { describe, expect, it, vi } from "vitest";
import { createWorkboardCapability } from "./capability.ts";

describe("createWorkboardCapability", () => {
  it("notifies subscribers and supports unsubscribe", () => {
    const cap = createWorkboardCapability();
    const a = vi.fn();
    const b = vi.fn();
    cap.subscribe(a);
    const offB = cap.subscribe(b);
    cap.notify();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offB();
    cap.notify();
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(1);
    cap.dispose();
  });

  it("stops notifying after dispose", () => {
    const cap = createWorkboardCapability();
    const listener = vi.fn();
    cap.subscribe(listener);
    cap.dispose();
    cap.notify();
    expect(listener).not.toHaveBeenCalled();
  });

  it("exposes a stable state object per capability", () => {
    const cap = createWorkboardCapability();
    expect(cap.state).toBe(cap.state);
    expect(cap.state).toBeTruthy();
    cap.dispose();
  });

  it("gives independent state to separate capabilities", () => {
    const a = createWorkboardCapability();
    const b = createWorkboardCapability();
    expect(a.state).not.toBe(b.state);
    a.dispose();
    b.dispose();
  });
});
