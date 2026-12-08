import { describe, expect, it, vi } from "vitest";
import {
  createMetreFilesController,
  isLegacyMetreFilesPresent,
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

function setupWith(bench: MetreFilesWorkbench | undefined) {
  const state = { metre: true };
  const c = createMetreFilesController({
    getWorkbench: () => bench,
    isMetre: () => state.metre,
    getSessionKey: () => SESSION,
  });
  return { c, state };
}

function setup() {
  const bench = makeBench();
  const held = bench.held as Map<string, string>;
  return { bench, held, ...setupWith(bench) };
}

describe("N11 metre-files controller", () => {
  it("write tool start shows up in the workbench's own held map, keyed by rel(path)", () => {
    const { bench, held, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "/proj/src/a.ts" }));
    expect(held.get("src/a.ts")).toBe(METRE_FILES_HELD_REASON);
    expect(bench.open).toHaveBeenCalledWith("src/a.ts", { focus: false });
  });

  it("lifecycle end releases, redraws without focus and refreshes", () => {
    const { bench, held, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "src/a.ts" }));
    (bench.open as ReturnType<typeof vi.fn>).mockClear();
    c.handleGatewayEvent("agent", life("end"));
    expect(held.size).toBe(0);
    expect(bench.open).toHaveBeenCalledWith("src/a.ts", { focus: false });
    expect(bench.refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores read tools, non-start phases, other events, and non-Metre mode", () => {
    const { held, c, state } = setup();
    c.handleGatewayEvent("agent", tool("read", { path: "a.ts" }));
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }, "result"));
    c.handleGatewayEvent("chat", tool("write", { path: "a.ts" }));
    c.handleGatewayEvent("agent", null);
    state.metre = false;
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    expect(held.size).toBe(0);
  });

  it("only handles the current session", () => {
    const { held, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }, "start", "agent:main:sub"));
    expect(held.size).toBe(0);
  });

  it("releases on error, on inactive run view (only when holding) and on session-selected", () => {
    const { bench, held, c } = setup();
    c.handleRunView(false);
    expect(bench.refresh).not.toHaveBeenCalled();
    c.handleGatewayEvent("session.tool", tool("edit", { file_path: "b.ts" }));
    c.handleRunView(true);
    expect(held.size).toBe(1);
    c.handleRunView(false);
    expect(held.size).toBe(0);
    c.handleGatewayEvent("agent", tool("apply_patch", { path: "c.ts" }));
    c.handleGatewayEvent("agent", life("error"));
    expect(held.size).toBe(0);
    c.handleGatewayEvent("agent", tool("write", { path: "d.ts" }));
    c.handleSessionSelected();
    expect(held.size).toBe(0);
  });

  it("only releases keys it held, and is inert after dispose", () => {
    const { held, c } = setup();
    held.set("other.ts", "外部");
    c.handleGatewayEvent("agent", tool("write", { path: "x.ts" }));
    c.dispose();
    expect(held.has("x.ts")).toBe(false);
    expect(held.get("other.ts")).toBe("外部");
    c.handleGatewayEvent("agent", tool("write", { path: "y.ts" }));
    expect(held.has("y.ts")).toBe(false);
  });

  it("is a no-op when the workbench or its held map is missing", () => {
    const none = setupWith(undefined);
    expect(() => none.c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }))).not.toThrow();
    const noHeld = setupWith({ rel: (p) => p });
    expect(() =>
      noHeld.c.handleGatewayEvent("agent", tool("write", { path: "a.ts" })),
    ).not.toThrow();
  });

  it("releases everything when Metre mode is left (modechange)", () => {
    const { held, c, state } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    expect(held.size).toBe(1);
    state.metre = false;
    c.handleModeChange();
    expect(held.size).toBe(0);
  });

  it("keeps holding on modechange while still in Metre", () => {
    const { held, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    c.handleModeChange();
    expect(held.size).toBe(1);
  });
});

describe("isLegacyMetreFilesPresent", () => {
  it("is false on a clean page", () => {
    expect(isLegacyMetreFilesPresent(document, {})).toBe(false);
  });

  it("detects the legacy script entry, read-only", () => {
    const script = document.createElement("script");
    script.type = "application/x-pinkie-legacy";
    script.src = "/laolao-metre-files.js";
    document.head.append(script);
    try {
      expect(isLegacyMetreFilesPresent(document, {})).toBe(true);
    } finally {
      script.remove();
    }
  });

  it("detects a metreFiles global without writing to it", () => {
    const win = { Pinkie: { metreFiles: {} } };
    expect(isLegacyMetreFilesPresent(document, win)).toBe(true);
    expect(isLegacyMetreFilesPresent(document, { metreFiles: {} })).toBe(true);
    expect(Object.keys(win)).toEqual(["Pinkie"]);
  });
});
