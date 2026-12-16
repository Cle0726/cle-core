import { describe, expect, it } from "vitest";
import { DEFAULT_METRE_SETTINGS } from "../components/settings/settings-store.ts";
import {
  BOARD_WIDTH_STORAGE_KEY,
  clampBoardWidth,
  createMemoryStorage,
  DEFAULT_PINNED_SESSION_IDS,
  DEFAULT_SIDEBAR_COLLAPSED,
  MAX_BOARD_WIDTH,
  MIN_BOARD_WIDTH,
  PINNED_SESSIONS_STORAGE_KEY,
  readBoardWidth,
  readMetreSettings,
  readPinnedSessionIds,
  readSidebarCollapsed,
  SETTINGS_STORAGE_KEY,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  type StorageLike,
  writeBoardWidth,
  writeMetreSettings,
  writePinnedSessionIds,
  writeSidebarCollapsed,
} from "./workspace-prefs-bridge.ts";

/** A StorageLike whose getItem/setItem always throw, to exercise fail-safe paths. */
function createThrowingStorage(): StorageLike {
  return {
    getItem(): string | null {
      throw new Error("boom");
    },
    setItem(): void {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    },
  };
}

describe("clampBoardWidth", () => {
  it("clamps below the minimum up to MIN_BOARD_WIDTH", () => {
    expect(clampBoardWidth(10)).toBe(MIN_BOARD_WIDTH);
  });

  it("clamps above the maximum down to MAX_BOARD_WIDTH", () => {
    expect(clampBoardWidth(5000)).toBe(MAX_BOARD_WIDTH);
  });

  it("passes through an in-range value, rounded", () => {
    expect(clampBoardWidth(620.6)).toBe(621);
  });

  it("falls back to MIN_BOARD_WIDTH for a non-finite value", () => {
    expect(clampBoardWidth(Number.NaN)).toBe(MIN_BOARD_WIDTH);
    expect(clampBoardWidth(Number.POSITIVE_INFINITY)).toBe(MIN_BOARD_WIDTH);
  });
});

describe("Metre settings persistence", () => {
  it("returns the strict defaults when nothing is persisted", () => {
    const storage = createMemoryStorage();
    expect(readMetreSettings(storage)).toEqual(DEFAULT_METRE_SETTINGS);
  });

  it("round-trips a well-formed payload", () => {
    const storage = createMemoryStorage();
    const state = {
      sendKey: "modifier-enter" as const,
      highContrast: true,
      reducedMotion: true,
      newMetreWebEnabled: true,
    };
    writeMetreSettings(storage, state);
    expect(readMetreSettings(storage)).toEqual(state);
  });

  it("falls back to defaults on malformed JSON", () => {
    const storage = createMemoryStorage();
    storage.setItem(SETTINGS_STORAGE_KEY, "{not json");
    expect(readMetreSettings(storage)).toEqual(DEFAULT_METRE_SETTINGS);
  });

  it("never lets a truthy-but-non-boolean grayscale value through, even via this bridge", () => {
    const storage = createMemoryStorage();
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ newMetreWebEnabled: "true" }));
    expect(readMetreSettings(storage).newMetreWebEnabled).toBe(false);
  });

  it("read is fail-safe when storage throws", () => {
    expect(readMetreSettings(createThrowingStorage())).toEqual(DEFAULT_METRE_SETTINGS);
  });

  it("write is fail-safe when storage throws (quota exceeded)", () => {
    expect(() =>
      writeMetreSettings(createThrowingStorage(), DEFAULT_METRE_SETTINGS),
    ).not.toThrow();
  });
});

describe("board width persistence", () => {
  it("returns null when nothing is persisted", () => {
    expect(readBoardWidth(createMemoryStorage())).toBeNull();
  });

  it("round-trips and clamps a written value", () => {
    const storage = createMemoryStorage();
    writeBoardWidth(storage, 650);
    expect(readBoardWidth(storage)).toBe(650);
  });

  it("clamps an out-of-range persisted value on read", () => {
    const storage = createMemoryStorage();
    storage.setItem(BOARD_WIDTH_STORAGE_KEY, "50");
    expect(readBoardWidth(storage)).toBe(MIN_BOARD_WIDTH);
  });

  it.each(["900px!", "5e2", "610.5", "0", "9007199254740992"])("ignores invalid width %s", (raw) => {
    const storage = createMemoryStorage();
    storage.setItem(BOARD_WIDTH_STORAGE_KEY, raw);
    expect(readBoardWidth(storage)).toBeNull();
  });

  it("returns null for a non-numeric persisted value", () => {
    const storage = createMemoryStorage();
    storage.setItem(BOARD_WIDTH_STORAGE_KEY, "not-a-number");
    expect(readBoardWidth(storage)).toBeNull();
  });

  it("read/write are fail-safe when storage throws", () => {
    expect(readBoardWidth(createThrowingStorage())).toBeNull();
    expect(() => writeBoardWidth(createThrowingStorage(), 700)).not.toThrow();
  });
});

describe("sidebar collapsed persistence", () => {
  it("defaults to expanded (false) when nothing is persisted", () => {
    expect(readSidebarCollapsed(createMemoryStorage())).toBe(DEFAULT_SIDEBAR_COLLAPSED);
  });

  it("round-trips true and false", () => {
    const storage = createMemoryStorage();
    writeSidebarCollapsed(storage, true);
    expect(readSidebarCollapsed(storage)).toBe(true);
    writeSidebarCollapsed(storage, false);
    expect(readSidebarCollapsed(storage)).toBe(false);
  });

  it("falls back to the default for a malformed persisted value", () => {
    const storage = createMemoryStorage();
    storage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "yes");
    expect(readSidebarCollapsed(storage)).toBe(DEFAULT_SIDEBAR_COLLAPSED);
  });

  it("read/write are fail-safe when storage throws", () => {
    expect(readSidebarCollapsed(createThrowingStorage())).toBe(DEFAULT_SIDEBAR_COLLAPSED);
    expect(() => writeSidebarCollapsed(createThrowingStorage(), true)).not.toThrow();
  });
});

describe("pinned session id list persistence", () => {
  it("returns the empty default list when nothing is persisted", () => {
    expect(readPinnedSessionIds(createMemoryStorage())).toEqual(DEFAULT_PINNED_SESSION_IDS);
  });

  it("round-trips a well-formed id list", () => {
    const storage = createMemoryStorage();
    writePinnedSessionIds(storage, ["a", "b", "c"]);
    expect(readPinnedSessionIds(storage)).toEqual(["a", "b", "c"]);
  });

  it("falls back to empty on malformed JSON", () => {
    const storage = createMemoryStorage();
    storage.setItem(PINNED_SESSIONS_STORAGE_KEY, "{not json");
    expect(readPinnedSessionIds(storage)).toEqual(DEFAULT_PINNED_SESSION_IDS);
  });

  it("falls back to empty when the persisted value is not an array", () => {
    const storage = createMemoryStorage();
    storage.setItem(PINNED_SESSIONS_STORAGE_KEY, JSON.stringify({ not: "an array" }));
    expect(readPinnedSessionIds(storage)).toEqual(DEFAULT_PINNED_SESSION_IDS);
  });

  it("falls back to empty when the array contains a non-string element", () => {
    const storage = createMemoryStorage();
    storage.setItem(PINNED_SESSIONS_STORAGE_KEY, JSON.stringify(["a", 2, "c"]));
    expect(readPinnedSessionIds(storage)).toEqual(DEFAULT_PINNED_SESSION_IDS);
  });

  it("read/write are fail-safe when storage throws", () => {
    expect(readPinnedSessionIds(createThrowingStorage())).toEqual(DEFAULT_PINNED_SESSION_IDS);
    expect(() => writePinnedSessionIds(createThrowingStorage(), ["x"])).not.toThrow();
  });
});
