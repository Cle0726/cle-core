import { describe, expect, it, vi } from "vitest";
import { createHeldFilesTracker } from "../../lib/workbench/workbench.ts";
import { createMetreFilesController, METRE_FILES_HELD_REASON } from "./metre-files-controller.ts";

const tool = (name: string, args: unknown, phase = "start") => ({
  sessionKey: "agent:main:main",
  stream: "tool",
  data: { phase, name, args },
});
const life = (phase: string) => ({ stream: "lifecycle", data: { phase } });

describe("N11 metre-files controller", () => {
  it("holds a file when a write tool starts and releases on lifecycle end", () => {
    const tracker = createHeldFilesTracker();
    const onChange = vi.fn();
    const c = createMetreFilesController({ tracker, onChange });
    c.handleGatewayEvent("agent", tool("write", { path: "src/a.ts" }));
    expect(tracker.held.get("src/a.ts")).toBe(METRE_FILES_HELD_REASON);
    c.handleGatewayEvent("agent", life("end"));
    expect(tracker.held.size).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("ignores read tools, non-start phases and unrelated events", () => {
    const tracker = createHeldFilesTracker();
    const c = createMetreFilesController({ tracker });
    c.handleGatewayEvent("agent", tool("read", { path: "a.ts" }));
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }, "result"));
    c.handleGatewayEvent("chat", tool("write", { path: "a.ts" }));
    c.handleGatewayEvent("agent", null);
    expect(tracker.held.size).toBe(0);
  });

  it("releases on error lifecycle and on inactive run view only when holding", () => {
    const tracker = createHeldFilesTracker();
    const onChange = vi.fn();
    const c = createMetreFilesController({ tracker, onChange });
    c.handleRunView(false);
    expect(onChange).not.toHaveBeenCalled();
    c.handleGatewayEvent("session.tool", tool("edit", { file_path: "b.ts" }));
    c.handleRunView(true);
    expect(tracker.held.size).toBe(1);
    c.handleRunView(false);
    expect(tracker.held.size).toBe(0);
    c.handleGatewayEvent("agent", tool("apply_patch", { path: "c.ts" }));
    c.handleGatewayEvent("agent", life("error"));
    expect(tracker.held.size).toBe(0);
  });

  it("only releases paths it held and stops after dispose", () => {
    const tracker = createHeldFilesTracker();
    tracker.held.set("other.ts", "外部");
    const c = createMetreFilesController({ tracker });
    c.handleGatewayEvent("agent", tool("write", { path: "x.ts" }));
    c.dispose();
    expect(tracker.held.has("x.ts")).toBe(false);
    expect(tracker.held.get("other.ts")).toBe("外部");
    c.handleGatewayEvent("agent", tool("write", { path: "y.ts" }));
    expect(tracker.held.has("y.ts")).toBe(false);
  });
});
