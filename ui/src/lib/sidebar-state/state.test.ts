import { describe, expect, it, vi } from "vitest";
import {
  SIDEBAR_LEGACY_STORAGE_KEY,
  SIDEBAR_MIGRATION_KEY,
  emptySidebarState,
  migrateLegacySidebarState,
  normalizeSidebarState,
  projectOfSession,
  readSidebarModeState,
  sidebarStateStorageKey,
  writeSidebarModeState,
  type SidebarStateStorage,
} from "./state.ts";

function fakeStorage(initial: Record<string, string> = {}): SidebarStateStorage & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
  };
}

describe("sidebar state keys and normalization", () => {
  it("uses the v2 per-mode storage key and keeps the legacy/migration keys stable", () => {
    expect(sidebarStateStorageKey("chat")).toBe("laolao.sidebar.v2.chat");
    expect(sidebarStateStorageKey("metre")).toBe("laolao.sidebar.v2.metre");
    expect(SIDEBAR_LEGACY_STORAGE_KEY).toBe("laolao.sidebar.v1");
    expect(SIDEBAR_MIGRATION_KEY).toBe("laolao.sidebar.v2.migrated");
  });

  it("returns four empty buckets from emptySidebarState", () => {
    expect(emptySidebarState()).toEqual({
      pins: [],
      projects: {},
      projectFolders: {},
      collapsed: {},
    });
    expect(emptySidebarState().pins).not.toBe(emptySidebarState().pins);
  });

  it("drops non-string pins and project keys and empty/non-string folder paths", () => {
    expect(
      normalizeSidebarState({
        pins: ["agent:main:a", 7, null, "agent:project:b"],
        projects: { work: ["agent:project:b", 3, "agent:main:a"], empty: "nope" },
        projectFolders: { work: "/tmp/work", bad: "", nope: 12 },
        collapsed: { work: true },
      }),
    ).toEqual({
      pins: ["agent:main:a", "agent:project:b"],
      projects: { work: ["agent:project:b", "agent:main:a"], empty: [] },
      projectFolders: { work: "/tmp/work" },
      collapsed: { work: true },
    });
  });

  it("is defensive about null, arrays-as-objects and missing fields", () => {
    expect(normalizeSidebarState(null)).toEqual(emptySidebarState());
    expect(normalizeSidebarState(undefined)).toEqual(emptySidebarState());
    expect(normalizeSidebarState({ pins: "nope" })).toEqual(emptySidebarState());
    expect(normalizeSidebarState({ collapsed: { a: false } })).toEqual({
      pins: [],
      projects: {},
      projectFolders: {},
      collapsed: { a: false },
    });
  });
});

describe("read/write mode state", () => {
  it("reads missing or malformed state as empty", () => {
    expect(readSidebarModeState("chat", fakeStorage())).toEqual(emptySidebarState());
    expect(
      readSidebarModeState("chat", fakeStorage({ "laolao.sidebar.v2.chat": "not json" })),
    ).toEqual(emptySidebarState());
  });

  it("normalizes valid stored state on read", () => {
    const storage = fakeStorage({
      "laolao.sidebar.v2.learning": JSON.stringify({ pins: ["agent:learning:a", 1] }),
    });
    expect(readSidebarModeState("learning", storage)).toEqual({
      pins: ["agent:learning:a"],
      projects: {},
      projectFolders: {},
      collapsed: {},
    });
  });

  it("writes JSON to the per-mode key", () => {
    const storage = fakeStorage();
    const state = { ...emptySidebarState(), pins: ["agent:main:x"] };
    writeSidebarModeState("chat", state, storage);
    expect(storage.data.get("laolao.sidebar.v2.chat")).toBe(JSON.stringify(state));
    expect(storage.data.has("laolao.sidebar.v2.project")).toBe(false);
  });

  it("swallows storage failures instead of throwing", () => {
    const broken: SidebarStateStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readSidebarModeState("chat", broken)).toEqual(emptySidebarState());
    expect(() => writeSidebarModeState("chat", emptySidebarState(), broken)).not.toThrow();
  });
});

describe("migrateLegacySidebarState", () => {
  it("does nothing when the migration flag is already set", () => {
    const storage = fakeStorage({ [SIDEBAR_MIGRATION_KEY]: "1" });
    migrateLegacySidebarState(storage, () => "chat");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("seeds all six modes with empty state when there is no legacy payload", () => {
    const storage = fakeStorage();
    migrateLegacySidebarState(storage, () => "chat");
    expect(storage.data.get(SIDEBAR_MIGRATION_KEY)).toBe("1");
    for (const mode of [
      "chat",
      "project",
      "thinking",
      "learning",
      "unrestricted",
      "metre",
    ] as const) {
      expect(storage.data.get(sidebarStateStorageKey(mode))).toBe(
        JSON.stringify(emptySidebarState()),
      );
    }
  });

  it("splits legacy pins by owning agent and sends unknown keys to the fallback mode", () => {
    const storage = fakeStorage({
      [SIDEBAR_LEGACY_STORAGE_KEY]: JSON.stringify({
        pins: ["agent:main:a", "agent:project:b", "agent:roles:pinkie-child:c", "weird"],
      }),
    });
    migrateLegacySidebarState(storage, () => "chat");
    expect(readSidebarModeState("chat", storage).pins).toEqual(["agent:main:a", "weird"]);
    expect(readSidebarModeState("project", storage).pins).toEqual(["agent:project:b"]);
    expect(readSidebarModeState("metre", storage).pins).toEqual(["agent:roles:pinkie-child:c"]);
    expect(readSidebarModeState("thinking", storage).pins).toEqual([]);
  });

  it("splits project keys per mode, dedupes against existing state and assigns folders to the first key's mode", () => {
    const storage = fakeStorage({
      [sidebarStateStorageKey("project")]: JSON.stringify({
        pins: [],
        projects: { docs: ["agent:project:existing"] },
        projectFolders: {},
        collapsed: {},
      }),
      [SIDEBAR_LEGACY_STORAGE_KEY]: JSON.stringify({
        projects: { docs: ["agent:project:existing", "agent:main:home"] },
        projectFolders: { docs: "/tmp/docs" },
      }),
    });
    migrateLegacySidebarState(storage, () => "chat");
    expect(readSidebarModeState("project", storage).projects.docs).toEqual([
      "agent:project:existing",
    ]);
    expect(readSidebarModeState("chat", storage).projects.docs).toEqual(["agent:main:home"]);
    // The folder binding follows the first key's agent (the source's folderOwner).
    expect(readSidebarModeState("project", storage).projectFolders.docs).toBe("/tmp/docs");
    expect(readSidebarModeState("chat", storage).projectFolders.docs).toBeUndefined();
  });

  it("creates an empty project bucket in the fallback mode when a legacy project has no keys", () => {
    const storage = fakeStorage({
      [SIDEBAR_LEGACY_STORAGE_KEY]: JSON.stringify({
        projects: { empty: [] },
        projectFolders: { empty: "/tmp/empty" },
      }),
    });
    migrateLegacySidebarState(storage, () => "learning");
    expect(readSidebarModeState("learning", storage).projects.empty).toEqual([]);
    expect(readSidebarModeState("learning", storage).projectFolders.empty).toBe("/tmp/empty");
  });

  it("merges legacy collapsed flags with mode-local flags winning", () => {
    const storage = fakeStorage({
      [sidebarStateStorageKey("chat")]: JSON.stringify({ collapsed: { a: false } }),
      [SIDEBAR_LEGACY_STORAGE_KEY]: JSON.stringify({ collapsed: { a: true, b: true } }),
    });
    migrateLegacySidebarState(storage, () => "chat");
    expect(readSidebarModeState("chat", storage).collapsed).toEqual({ a: false, b: true });
    expect(readSidebarModeState("project", storage).collapsed).toEqual({ a: true, b: true });
  });

  it("is idempotent: a second migration makes no further writes", () => {
    const storage = fakeStorage({
      [SIDEBAR_LEGACY_STORAGE_KEY]: JSON.stringify({ pins: ["agent:main:a"] }),
    });
    migrateLegacySidebarState(storage, () => "chat");
    const setCalls = vi.mocked(storage.setItem).mock.calls.length;
    migrateLegacySidebarState(storage, () => "chat");
    expect(vi.mocked(storage.setItem).mock.calls.length).toBe(setCalls);
    expect(readSidebarModeState("chat", storage).pins).toEqual(["agent:main:a"]);
  });

  it("swallows a malformed legacy payload and leaves the migration flag unset", () => {
    const storage = fakeStorage({ [SIDEBAR_LEGACY_STORAGE_KEY]: "not json" });
    expect(() => migrateLegacySidebarState(storage, () => "chat")).not.toThrow();
    expect(storage.data.get(SIDEBAR_MIGRATION_KEY)).toBeUndefined();
  });

  it("uses the fallback mode resolved at migration time", () => {
    const storage = fakeStorage({
      [SIDEBAR_LEGACY_STORAGE_KEY]: JSON.stringify({ pins: ["unscoped"] }),
    });
    migrateLegacySidebarState(storage, () => "project");
    expect(readSidebarModeState("project", storage).pins).toEqual(["unscoped"]);
  });
});

describe("projectOfSession", () => {
  it("returns the first project containing the session key, or null", () => {
    const state = {
      ...emptySidebarState(),
      projects: { first: ["agent:main:a"], second: ["agent:project:b", "agent:main:a"] },
    };
    expect(projectOfSession(state, "agent:main:a")).toBe("first");
    expect(projectOfSession(state, "agent:project:b")).toBe("second");
    expect(projectOfSession(state, "agent:main:missing")).toBeNull();
  });
});
