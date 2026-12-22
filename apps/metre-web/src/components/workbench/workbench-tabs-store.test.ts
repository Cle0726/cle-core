import { describe, expect, it } from "vitest";
import {
  activateWorkbenchTab,
  closeWorkbenchTab,
  createEmptyWorkbenchTabsState,
  openWorkbenchTab,
  sanitizeWorkbenchPath,
  setWorkbenchTabDirty,
  type WorkbenchTabsState,
} from "./workbench-tabs-store.js";

const BACKSLASH = String.fromCharCode(92);

describe("sanitizeWorkbenchPath", () => {
  it("accepts a plain relative path", () => {
    expect(sanitizeWorkbenchPath("src/app.ts")).toBe("src/app.ts");
  });

  it("rejects an absolute unix path", () => {
    expect(sanitizeWorkbenchPath("/etc/passwd")).toBeNull();
  });

  it("rejects a drive-letter absolute path", () => {
    expect(sanitizeWorkbenchPath("C:/secrets.txt")).toBeNull();
  });

  it("rejects backslash separators outright", () => {
    expect(sanitizeWorkbenchPath(`src${BACKSLASH}app.ts`)).toBeNull();
  });

  it("rejects directory traversal", () => {
    expect(sanitizeWorkbenchPath("src/../../etc/passwd")).toBeNull();
    expect(sanitizeWorkbenchPath("..")).toBeNull();
  });

  it("drops empty and dot segments", () => {
    expect(sanitizeWorkbenchPath("./src//app.ts")).toBe("src/app.ts");
  });

  it("returns null for empty or missing input", () => {
    expect(sanitizeWorkbenchPath("")).toBeNull();
    expect(sanitizeWorkbenchPath("   ")).toBeNull();
    expect(sanitizeWorkbenchPath(undefined)).toBeNull();
    expect(sanitizeWorkbenchPath(null)).toBeNull();
  });
});

describe("openWorkbenchTab", () => {
  it("opens a new file tab and activates it", () => {
    const state = openWorkbenchTab(
      createEmptyWorkbenchTabsState(),
      { id: "t1", kind: "file", label: "app.ts", path: "src/app.ts" },
      100,
    );
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTabId).toBe("t1");
    expect(state.tabs[0]?.path).toBe("src/app.ts");
  });

  it("refuses to open a tab with an unsafe path, leaving state unchanged", () => {
    const initial = createEmptyWorkbenchTabsState();
    const state = openWorkbenchTab(
      initial,
      { id: "t1", kind: "file", label: "evil", path: "../../etc/passwd" },
      100,
    );
    expect(state).toBe(initial);
  });

  it("re-activates an existing file tab by path instead of duplicating it", () => {
    let state = openWorkbenchTab(
      createEmptyWorkbenchTabsState(),
      { id: "t1", kind: "file", label: "app.ts", path: "src/app.ts" },
      100,
    );
    state = openWorkbenchTab(
      state,
      { id: "t2", kind: "file", label: "app.ts", path: "src/app.ts" },
      200,
    );
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTabId).toBe("t1");
    expect(state.tabs[0]?.lastActivatedAt).toBe(200);
  });

  it("re-activates an existing terminal tab by id", () => {
    let state = openWorkbenchTab(
      createEmptyWorkbenchTabsState(),
      { id: "term-1", kind: "terminal", label: "terminal 1" },
      100,
    );
    state = openWorkbenchTab(state, { id: "term-1", kind: "terminal", label: "terminal 1" }, 200);
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]?.lastActivatedAt).toBe(200);
  });

  it("evicts the least-recently-activated clean tab once the cap is exceeded", () => {
    let state: WorkbenchTabsState = createEmptyWorkbenchTabsState();
    for (let i = 0; i < 3; i += 1) {
      state = openWorkbenchTab(state, { id: `t${i}`, kind: "terminal", label: `term ${i}` }, i, 3);
    }
    expect(state.tabs.map((tab) => tab.id)).toEqual(["t0", "t1", "t2"]);
    state = openWorkbenchTab(state, { id: "t3", kind: "terminal", label: "term 3" }, 3, 3);
    expect(state.tabs.map((tab) => tab.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("keeps every tab when all existing tabs are dirty, even past the cap", () => {
    let state: WorkbenchTabsState = createEmptyWorkbenchTabsState();
    for (let i = 0; i < 2; i += 1) {
      state = openWorkbenchTab(
        state,
        { id: `t${i}`, kind: "file", label: `f${i}`, path: `f${i}.ts`, dirty: true },
        i,
        2,
      );
    }
    state = openWorkbenchTab(state, { id: "t2", kind: "terminal", label: "term" }, 2, 2);
    expect(state.tabs.map((tab) => tab.id)).toEqual(["t0", "t1", "t2"]);
  });
});

describe("activateWorkbenchTab", () => {
  it("switches the active tab and bumps its activation time", () => {
    let state = openWorkbenchTab(createEmptyWorkbenchTabsState(), { id: "a", kind: "terminal", label: "a" }, 1);
    state = openWorkbenchTab(state, { id: "b", kind: "terminal", label: "b" }, 2);
    state = activateWorkbenchTab(state, "a", 50);
    expect(state.activeTabId).toBe("a");
    expect(state.tabs.find((tab) => tab.id === "a")?.lastActivatedAt).toBe(50);
  });

  it("is a no-op for an unknown tab id", () => {
    const initial = openWorkbenchTab(createEmptyWorkbenchTabsState(), { id: "a", kind: "terminal", label: "a" }, 1);
    const state = activateWorkbenchTab(initial, "missing", 50);
    expect(state).toBe(initial);
  });
});

describe("setWorkbenchTabDirty", () => {
  it("flips the dirty flag for the matching tab only", () => {
    let state = openWorkbenchTab(
      createEmptyWorkbenchTabsState(),
      { id: "a", kind: "file", label: "a", path: "a.ts" },
      1,
    );
    state = openWorkbenchTab(state, { id: "b", kind: "file", label: "b", path: "b.ts" }, 2);
    state = setWorkbenchTabDirty(state, "a", true);
    expect(state.tabs.find((tab) => tab.id === "a")?.dirty).toBe(true);
    expect(state.tabs.find((tab) => tab.id === "b")?.dirty).toBe(false);
  });
});

describe("closeWorkbenchTab", () => {
  it("closes a clean tab outright", () => {
    const initial = openWorkbenchTab(createEmptyWorkbenchTabsState(), { id: "a", kind: "terminal", label: "a" }, 1);
    const result = closeWorkbenchTab(initial, "a");
    expect(result.blockedByDirtyState).toBe(false);
    expect(result.state.tabs).toHaveLength(0);
    expect(result.state.activeTabId).toBeNull();
  });

  it("blocks closing a dirty tab unless forced", () => {
    const state = openWorkbenchTab(
      createEmptyWorkbenchTabsState(),
      { id: "a", kind: "file", label: "a", path: "a.ts", dirty: true },
      1,
    );
    const blocked = closeWorkbenchTab(state, "a");
    expect(blocked.blockedByDirtyState).toBe(true);
    expect(blocked.state).toBe(state);

    const forced = closeWorkbenchTab(state, "a", true);
    expect(forced.blockedByDirtyState).toBe(false);
    expect(forced.state.tabs).toHaveLength(0);
  });

  it("re-activates the most recently activated remaining tab when the active tab closes", () => {
    let state = openWorkbenchTab(createEmptyWorkbenchTabsState(), { id: "a", kind: "terminal", label: "a" }, 1);
    state = openWorkbenchTab(state, { id: "b", kind: "terminal", label: "b" }, 2);
    state = activateWorkbenchTab(state, "a", 5);
    const result = closeWorkbenchTab(state, "a");
    expect(result.state.activeTabId).toBe("b");
  });

  it("is a no-op for an unknown tab id", () => {
    const initial = createEmptyWorkbenchTabsState();
    const result = closeWorkbenchTab(initial, "missing");
    expect(result.state).toBe(initial);
    expect(result.blockedByDirtyState).toBe(false);
  });
});

it("recovers the cap after dirty overflow without evicting unsaved or active tabs", () => {
  let state = createEmptyWorkbenchTabsState();
  for (const id of ["a", "b", "c"]) {
    state = openWorkbenchTab(state, { id, kind: "file", label: id, path: id, dirty: true }, 1, 2);
  }
  state = setWorkbenchTabDirty(state, "a", false);
  state = setWorkbenchTabDirty(state, "b", false);
  state = openWorkbenchTab(state, { id: "d", kind: "terminal", label: "d" }, 2, 2);
  expect(state.tabs.map((tab) => tab.id)).toEqual(["c", "d"]);
  expect(state.activeTabId).toBe("d");
});

it.each([".", "././", ".//C:/work/file.txt", "./D:notes"])("rejects %s after normalization", (path) => {
  const state = createEmptyWorkbenchTabsState();
  expect(sanitizeWorkbenchPath(path)).toBeNull();
  expect(openWorkbenchTab(state, { id: "bad", kind: "file", label: path, path }, 1)).toBe(state);
});
