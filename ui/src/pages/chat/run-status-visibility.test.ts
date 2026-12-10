/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { bindRunStatusVisibility } from "./run-status-visibility.ts";

describe("run status visibility wiring", () => {
  it("refreshes on foreground only and removes the listener on cleanup", () => {
    const doc = new EventTarget() as Document;
    Object.defineProperty(doc, "hidden", { value: true, configurable: true });
    const refresh = vi.fn();
    const cleanup = bindRunStatusVisibility(doc, refresh);
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).not.toHaveBeenCalled();
    Object.defineProperty(doc, "hidden", { value: false, configurable: true });
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(1);
    cleanup();
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
