import { describe, expect, it, vi } from "vitest";
import type { ContextCompactionController } from "../../pages/chat/context-compaction-controller.ts";

describe("context compact boot / pane lifecycle", () => {
  it("mounts an early pane exactly once and skips panes removed before boot", async () => {
    vi.resetModules();
    const { attachContextCompactPane, installContextCompactRenderer } =
      await import("./context-compact-bridge.ts");
    const pane = {} as ContextCompactionController;
    const detach = vi.fn();
    const mount = vi.fn(() => detach);
    attachContextCompactPane(pane)();
    const close = attachContextCompactPane(pane);
    installContextCompactRenderer(mount);
    installContextCompactRenderer(mount);
    expect(mount).toHaveBeenCalledExactlyOnceWith(pane);
    close();
    expect(detach).toHaveBeenCalledTimes(1);
    const closeLate = attachContextCompactPane(pane);
    expect(mount).toHaveBeenCalledTimes(2);
    closeLate();
    expect(detach).toHaveBeenCalledTimes(2);
  });
});
