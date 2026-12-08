import { describe, expect, it, vi } from "vitest";
import {
  createMetreFilesController,
  METRE_FILES_HELD_REASON,
  type MetreFilesWorkbench,
} from "./metre-files-controller.ts";

const SESSION = "agent:main:main";
const tool = (name: string, args: unknown, phase = "start", sessionKey = SESSION) => ({
  sessionKey,
  stream: "tool",
  data: { phase, name, args },
});
const life = (phase: string) => ({ sessionKey: SESSION, stream: "lifecycle", data: { phase } });

function makeBench(): MetreFilesWorkbench {
  return {
    held: new Map<string, string>(),
    rel: (p: string) => p.replace(/^\/proj\//, ""),
    open: vi.fn(),
    refresh: vi.fn(),
    state: { active: "src/a.ts", visible: true },
  };
}

function setup(bench: MetreFilesWorkbench | undefined = makeBench()) {
  const state = { metre: true };
  const c = createMetreFilesController({
    getWorkbench: () => bench,
    isMetre: () => state.metre,
    getSessionKey: () => SESSION,
  });
  return { bench, c, state };
}

describe("N11 metre-files controller", () => {
  it("write tool start shows up in the workbench's own held map, keyed by rel(path)", () => {
    const { bench, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "/proj/src/a.ts" }));
    expect(bench?.held?.get("src/a.ts")).toBe(METRE_FILES_HELD_REASON);
    expect(bench?.open).toHaveBeenCalledWith("src/a.ts", { focus: false });
  });

  it("lifecycle end releases, redraws without focus and refreshes", () => {
    const { bench, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "src/a.ts" }));
    (bench?.open as ReturnType<typeof vi.fn>).mockClear();
    c.handleGatewayEvent("agent", life("end"));
    expect(bench?.held?.size).toBe(0);
    expect(bench?.open).toHaveBeenCalledWith("src/a.ts", { focus: false });
    expect(bench?.refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores read tools, non-start phases, other events, and non-Metre mode", () => {
    const { bench, c, state } = setup();
    c.handleGatewayEvent("agent", tool("read", { path: "a.ts" }));
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }, "result"));
    c.handleGatewayEvent("chat", tool("write", { path: "a.ts" }));
    c.handleGatewayEvent("agent", null);
    state.metre = false;
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    expect(bench?.held?.size).toBe(0);
  });

  it("only handles the current session", () => {
    const { bench, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }, "start", "agent:main:sub"));
    expect(bench?.held?.size).toBe(0);
  });

  it("releases on error, on inactive run view (only when holding) and on session-selected", () => {
    const { bench, c } = setup();
    c.handleRunView(false);
    expect(bench?.refresh).not.toHaveBeenCalled();
    c.handleGatewayEvent("session.tool", tool("edit", { file_path: "b.ts" }));
    c.handleRunView(true);
    expect(bench?.held?.size).toBe(1);
    c.handleRunView(false);
    expect(bench?.held?.size).toBe(0);
    c.handleGatewayEvent("agent", tool("apply_patch", { path: "c.ts" }));
    c.handleGatewayEvent("agent", life("error"));
    expect(bench?.held?.size).toBe(0);
    c.handleGatewayEvent("agent", tool("write", { path: "d.ts" }));
    c.handleSessionSelected();
    expect(bench?.held?.size).toBe(0);
  });

  it("only releases keys it held, and is inert after dispose", () => {
    const { bench, c } = setup();
    bench?.held?.set("other.ts", "外部");
    c.handleGatewayEvent("agent", tool("write", { path: "x.ts" }));
    c.dispose();
    expect(bench?.held?.has("x.ts")).toBe(false);
    expect(bench?.held?.get("other.ts")).toBe("外部");
    c.handleGatewayEvent("agent", tool("write", { path: "y.ts" }));
    expect(bench?.held?.has("y.ts")).toBe(false);
  });

  it("is a no-op when the workbench or its held map is missing", () => {
    const none = setup(undefined);
    expect(() => none.c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }))).not.toThrow();
    const noHeld = setup({ rel: (p) => p });
    expect(() =>
      noHeld.c.handleGatewayEvent("agent", tool("write", { path: "a.ts" })),
    ).not.toThrow();
  });
});
