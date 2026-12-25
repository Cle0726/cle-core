// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { hasLegacyToolStreamOwner, installToolStreamBridge } from "./tool-stream-bridge.ts";

it("recognizes an installed native bridge after a module reload", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const win = frame.contentWindow!;
    installToolStreamBridge(win);
    const native = Reflect.get(win, "__laolaoToolStream");
    expect(native).toBeDefined();
    expect(hasLegacyToolStreamOwner(win)).toBe(false);
    vi.resetModules();
    const reloaded = await import("./tool-stream-bridge.ts");
    expect(reloaded.hasLegacyToolStreamOwner(win)).toBe(false);
    reloaded.installToolStreamBridge(win);
    expect(Reflect.get(win, "__laolaoToolStream")).toBe(native);
    Reflect.set(win, "__laolaoToolStream", { refresh: vi.fn() });
    expect(reloaded.hasLegacyToolStreamOwner(win)).toBe(true);
  } finally {
    frame.remove();
  }
});
