import { describe, expect, it, vi, type Mock } from "vitest";
import {
  createMetreFilesController,
  isLegacyMetreFilesPresent,
  METRE_FILES_HELD_REASON,
  whenDeferredScriptsRan,
  type MetreFilesWorkbench,
} from "./metre-files-controller.ts";

const SESSION = "agent:main:main";
const tool = (name: string, args: unknown, phase = "start", sessionKey = SESSION) => ({
  sessionKey,
  stream: "tool",
  data: { phase, name, args },
});
const life = (phase: string) => ({ sessionKey: SESSION, stream: "lifecycle", data: { phase } });

type OpenFn = NonNullable<MetreFilesWorkbench["open"]>;
type RefreshFn = NonNullable<MetreFilesWorkbench["refresh"]>;
type Bench = MetreFilesWorkbench & {
  held: Map<string, string>;
  open: Mock<OpenFn>;
  refresh: Mock<RefreshFn>;
};

function makeBench(): Bench {
  return {
    held: new Map<string, string>(),
    rel: (p: string) => p.replace(/^\/proj\//, ""),
    open: vi.fn<OpenFn>(),
    refresh: vi.fn<RefreshFn>(),
    state: { active: "src/a.ts", visible: true },
  };
}

function setupWith(initial: MetreFilesWorkbench | undefined) {
  const state = { metre: true, legacy: false, bench: initial };
  const c = createMetreFilesController({
    getWorkbench: () => state.bench,
    isMetre: () => state.metre,
    getSessionKey: () => SESSION,
    legacyPresent: () => state.legacy,
  });
  return { c, state };
}

function setup() {
  const bench = makeBench();
  return { bench, held: bench.held, ...setupWith(bench) };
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
    bench.open.mockClear();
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

  it("only handles the current session, for holds and for releases", () => {
    const { held, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }, "start", "agent:main:sub"));
    expect(held.size).toBe(0);
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    c.handleGatewayEvent("agent", {
      sessionKey: "agent:main:sub",
      stream: "lifecycle",
      data: { phase: "end" },
    });
    expect(held.size).toBe(1);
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

  it("lifecycle end still releases after the mode attribute already left Metre", () => {
    const { held, c, state } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    state.metre = false;
    c.handleGatewayEvent("agent", life("end"));
    expect(held.size).toBe(0);
  });

  it("does not take over or unlock a key someone else already holds", () => {
    const { bench, held, c } = setup();
    held.set("src/a.ts", "外部");
    c.handleGatewayEvent("agent", tool("write", { path: "/proj/src/a.ts" }));
    expect(held.get("src/a.ts")).toBe("外部");
    expect(bench.open).not.toHaveBeenCalled();
    c.handleGatewayEvent("agent", life("end"));
    expect(held.get("src/a.ts")).toBe("外部");
  });

  it("does not delete a key another holder re-locked after us", () => {
    const { held, c } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    held.set("a.ts", "外部");
    c.releaseAll();
    expect(held.get("a.ts")).toBe("外部");
  });

  it("releases from the held map it wrote to when the workbench was replaced mid-turn", () => {
    const { bench, held, c, state } = setup();
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    const next = makeBench();
    next.held.set("a.ts", "新工作台自己的");
    state.bench = next;
    bench.open.mockClear();
    c.handleGatewayEvent("agent", life("end"));
    expect(held.size).toBe(0);
    expect(next.held.get("a.ts")).toBe("新工作台自己的");
    // The replaced workbench is not redrawn.
    expect(bench.open).not.toHaveBeenCalled();
    expect(bench.refresh).not.toHaveBeenCalled();
  });

  it("dispose only unlocks: no redraw, no refresh, inert afterwards", () => {
    const { bench, held, c } = setup();
    held.set("other.ts", "外部");
    c.handleGatewayEvent("agent", tool("write", { path: "x.ts" }));
    bench.open.mockClear();
    c.dispose();
    expect(held.has("x.ts")).toBe(false);
    expect(held.get("other.ts")).toBe("外部");
    expect(bench.open).not.toHaveBeenCalled();
    expect(bench.refresh).not.toHaveBeenCalled();
    c.handleGatewayEvent("agent", tool("write", { path: "y.ts" }));
    expect(held.has("y.ts")).toBe(false);
  });

  it("swallows async rejections and sync throws from open / refresh", async () => {
    const { bench, held, c } = setup();
    bench.open.mockImplementation(() => Promise.reject(new Error("open failed")));
    bench.refresh.mockImplementation(() => {
      throw new Error("refresh failed");
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      expect(() => c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }))).not.toThrow();
      expect(() => c.handleGatewayEvent("agent", life("end"))).not.toThrow();
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      expect(unhandled).not.toHaveBeenCalled();
      expect(held.size).toBe(0);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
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

  it("stops taking new holds once the legacy injection shows up", () => {
    const { held, c, state } = setup();
    state.legacy = true;
    c.handleGatewayEvent("agent", tool("write", { path: "a.ts" }));
    expect(held.size).toBe(0);
  });
});

describe("isLegacyMetreFilesPresent", () => {
  it("is false on a clean page and for a bare top-level metreFiles", () => {
    expect(isLegacyMetreFilesPresent({})).toBe(false);
    expect(isLegacyMetreFilesPresent({ metreFiles: {} })).toBe(false);
    expect(isLegacyMetreFilesPresent(undefined)).toBe(false);
  });

  it("ignores a leftover <script src> tag whose response was empty", () => {
    const script = document.createElement("script");
    script.type = "application/x-pinkie-legacy";
    script.src = "/laolao-metre-files.js";
    document.head.append(script);
    try {
      expect(isLegacyMetreFilesPresent(window)).toBe(false);
    } finally {
      script.remove();
    }
  });

  it("detects window.Pinkie.metreFiles without writing to it", () => {
    const win = { Pinkie: { metreFiles: {} } };
    expect(isLegacyMetreFilesPresent(win)).toBe(true);
    expect(Object.keys(win)).toEqual(["Pinkie"]);
    expect(Object.keys(win.Pinkie)).toEqual(["metreFiles"]);
  });
});

describe("whenDeferredScriptsRan", () => {
  function fakePage(readyState: DocumentReadyState) {
    return { doc: Object.assign(new EventTarget(), { readyState }), win: new EventTarget() };
  }

  it("runs immediately only when the document is complete", () => {
    const { doc, win } = fakePage("complete");
    const run = vi.fn();
    whenDeferredScriptsRan(doc, win, run);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("waits for DOMContentLoaded while interactive, so a later defer script can claim the page", () => {
    const { doc, win } = fakePage("interactive");
    const page: { Pinkie?: { metreFiles?: object } } = {};
    const built = vi.fn();
    whenDeferredScriptsRan(doc, win, () => {
      if (!isLegacyMetreFilesPresent(page)) {
        built();
      }
    });
    // Module entry ran first; the legacy defer script runs next, before DCL.
    page.Pinkie = { metreFiles: Object.freeze({}) };
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(built).not.toHaveBeenCalled();
  });

  it("starts once on whichever of DOMContentLoaded / load comes first", () => {
    const { doc, win } = fakePage("loading");
    const run = vi.fn();
    whenDeferredScriptsRan(doc, win, run);
    expect(run).not.toHaveBeenCalled();
    win.dispatchEvent(new Event("load"));
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("the disposer cancels a pending start", () => {
    const { doc, win } = fakePage("interactive");
    const run = vi.fn();
    const dispose = whenDeferredScriptsRan(doc, win, run);
    dispose();
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    win.dispatchEvent(new Event("load"));
    expect(run).not.toHaveBeenCalled();
  });
});
