// Session level override tests cover tri-state parsing and entry mutation.
import { describe, expect, it } from "vitest";
import type { SessionEntry } from "../config/sessions.js";
import {
  applyTraceOverride,
  applyVerboseOverride,
  parseTraceOverride,
  parseVerboseOverride,
} from "./level-overrides.js";

const makeEntry = (extra: Partial<SessionEntry> = {}): SessionEntry =>
  ({ sessionId: "s1", updatedAt: 1, ...extra }) as SessionEntry;

describe("parseVerboseOverride", () => {
  it("keeps null and undefined as tri-state values", () => {
    expect(parseVerboseOverride(null)).toEqual({ ok: true, value: null });
    expect(parseVerboseOverride(undefined)).toEqual({ ok: true, value: undefined });
  });

  it("normalizes valid levels", () => {
    expect(parseVerboseOverride("on")).toEqual({ ok: true, value: "on" });
    expect(parseVerboseOverride("OFF")).toEqual({ ok: true, value: "off" });
    expect(parseVerboseOverride("full")).toEqual({ ok: true, value: "full" });
  });

  it("rejects non-strings and unknown strings", () => {
    const error = 'invalid verboseLevel (use "on"|"off"|"full")';
    expect(parseVerboseOverride(1)).toEqual({ ok: false, error });
    expect(parseVerboseOverride("loud")).toEqual({ ok: false, error });
  });
});

describe("applyVerboseOverride", () => {
  it("leaves the entry untouched for undefined", () => {
    const entry = makeEntry({ verboseLevel: "on" });
    applyVerboseOverride(entry, undefined);
    expect(entry.verboseLevel).toBe("on");
  });

  it("clears the override for null", () => {
    const entry = makeEntry({ verboseLevel: "on" });
    applyVerboseOverride(entry, null);
    expect("verboseLevel" in entry).toBe(false);
  });

  it("writes the level", () => {
    const entry = makeEntry();
    applyVerboseOverride(entry, "full");
    expect(entry.verboseLevel).toBe("full");
  });
});

describe("parseTraceOverride", () => {
  it("keeps null and undefined as tri-state values", () => {
    expect(parseTraceOverride(null)).toEqual({ ok: true, value: null });
    expect(parseTraceOverride(undefined)).toEqual({ ok: true, value: undefined });
  });

  it("normalizes valid levels and aliases", () => {
    expect(parseTraceOverride("on")).toEqual({ ok: true, value: "on" });
    expect(parseTraceOverride("false")).toEqual({ ok: true, value: "off" });
    expect(parseTraceOverride("Raw")).toEqual({ ok: true, value: "raw" });
  });

  it("rejects non-strings and unknown strings", () => {
    const error = 'invalid traceLevel (use "on"|"off"|"raw")';
    expect(parseTraceOverride(true)).toEqual({ ok: false, error });
    expect(parseTraceOverride("verbose")).toEqual({ ok: false, error });
  });
});

describe("applyTraceOverride", () => {
  it("leaves the entry untouched for undefined", () => {
    const entry = makeEntry({ traceLevel: "on" });
    applyTraceOverride(entry, undefined);
    expect(entry.traceLevel).toBe("on");
  });

  it("clears the override for null", () => {
    const entry = makeEntry({ traceLevel: "raw" });
    applyTraceOverride(entry, null);
    expect("traceLevel" in entry).toBe(false);
  });

  it("writes the level", () => {
    const entry = makeEntry();
    applyTraceOverride(entry, "raw");
    expect(entry.traceLevel).toBe("raw");
  });
});
