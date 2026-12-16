/* @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import * as terminal from "./terminal.ts";
import { WORKBENCH_TERM, installWorkbenchTerm } from "./workbench-term-boot.ts";

const termOf = (target: Record<string, unknown>) =>
  ((target.Pinkie as Record<string, unknown>).workbench as Record<string, unknown>).term as
    | typeof WORKBENCH_TERM
    | undefined;

// The legacy injection's member list (laolao-workbench-term.js, last line).
const LEGACY_KEYS = [
  "STORE_KEY",
  "PANEL_KEY",
  "MAX_PER_WINDOW",
  "BUSY_MS",
  "TEXT",
  "shellKind",
  "cdCommand",
  "maskEnv",
  "plainText",
  "createRegistry",
  "createContext",
  "createController",
  "createSession",
  "noticeForError",
];

describe("installWorkbenchTerm", () => {
  it("installs the frozen API on window.Pinkie.workbench.term", () => {
    const target: Record<string, unknown> = {};
    expect(installWorkbenchTerm(target)).toBe(true);
    const term = termOf(target);
    expect(term).toBe(WORKBENCH_TERM);
    expect(Object.isFrozen(term)).toBe(true);
  });

  it("exposes exactly the legacy members, backed by the native module", () => {
    const target: Record<string, unknown> = {};
    installWorkbenchTerm(target);
    const term = termOf(target) as unknown as Record<string, unknown>;
    expect(Object.keys(term).toSorted()).toEqual(LEGACY_KEYS.toSorted());
    for (const key of LEGACY_KEYS) {
      expect(term[key]).toBe((terminal as Record<string, unknown>)[key]);
    }
    expect(term.STORE_KEY).toBe("pinkie.terminal.bySession.v1");
    expect(term.PANEL_KEY).toBe("openclaw.terminal.sessions.v1");
    expect(term.MAX_PER_WINDOW).toBe(8);
    expect(term.BUSY_MS).toBe(5000);
  });

  it("serves the readers laolao-workbench.js and laolao-metre-cmdout.js use", () => {
    const target: Record<string, unknown> = {};
    installWorkbenchTerm(target);
    const term = termOf(target)!;
    expect(term.TEXT.open).toBe("打开终端");
    expect(term.noticeForError(new Error("terminal session limit reached"))).toBe(
      "终端开太多了，先关一个",
    );
    expect(term.plainText("\x1b[31mred\x1b[0m\r\nok")).toBe("red\nok");
    const ctx = term.createContext();
    expect(ctx.adopt("t1", "agent:main:a", "/repo", "/repo", "hi")).toBe(true);
    expect(ctx.snapshot("agent:main:a", "/repo")[0]?.output).toBe("hi");
  });

  it("keeps other window.Pinkie and Pinkie.workbench keys", () => {
    const other = { x: 1 };
    const target: Record<string, unknown> = { Pinkie: { runState: other, workbench: { y: 2 } } };
    expect(installWorkbenchTerm(target)).toBe(true);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(pinkie.runState).toBe(other);
    expect((pinkie.workbench as Record<string, unknown>).y).toBe(2);
    expect(termOf(target)).toBe(WORKBENCH_TERM);
  });

  it("never overwrites a foreign term (legacy injection already loaded)", () => {
    const legacy = { plainText: (v: string) => v };
    const target: Record<string, unknown> = { Pinkie: { workbench: { term: legacy } } };
    expect(installWorkbenchTerm(target)).toBe(false);
    expect(termOf(target)).toBe(legacy);
  });

  it("leaves the legacy injection inert when native installs first", () => {
    const target: Record<string, unknown> = {};
    installWorkbenchTerm(target);
    // Same guard the legacy IIFE runs before publishing its own object.
    const ns = (target.Pinkie = (target.Pinkie as Record<string, unknown>) || {}) as Record<
      string,
      unknown
    >;
    const bench = (ns.workbench = (ns.workbench as Record<string, unknown>) || {}) as Record<
      string,
      unknown
    >;
    let published = false;
    if (!bench.term) {
      published = true;
    }
    expect(published).toBe(false);
    expect(termOf(target)).toBe(WORKBENCH_TERM);
  });

  it("swallows a late bare assignment instead of throwing", () => {
    const target: Record<string, unknown> = {};
    installWorkbenchTerm(target);
    const bench = (target.Pinkie as Record<string, unknown>).workbench as Record<string, unknown>;
    expect(() => {
      bench.term = { plainText: () => "x" };
    }).not.toThrow();
    expect(termOf(target)).toBe(WORKBENCH_TERM);
  });

  it("is idempotent", () => {
    const target: Record<string, unknown> = {};
    expect(installWorkbenchTerm(target)).toBe(true);
    expect(installWorkbenchTerm(target)).toBe(false);
    expect(termOf(target)).toBe(WORKBENCH_TERM);
  });

  it("does nothing when Pinkie or Pinkie.workbench is a primitive", () => {
    const a: Record<string, unknown> = { Pinkie: "marker" };
    expect(installWorkbenchTerm(a)).toBe(false);
    expect(a.Pinkie).toBe("marker");
    const b: Record<string, unknown> = { Pinkie: { workbench: 7 } };
    expect(installWorkbenchTerm(b)).toBe(false);
    expect((b.Pinkie as Record<string, unknown>).workbench).toBe(7);
  });

  it("installs on globalThis by default", () => {
    const g = globalThis as Record<string, unknown>;
    const saved = g.Pinkie;
    g.Pinkie = {};
    try {
      expect(installWorkbenchTerm()).toBe(true);
      expect(termOf(g)).toBe(WORKBENCH_TERM);
    } finally {
      g.Pinkie = saved;
    }
  });
});
