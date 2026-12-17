import { describe, expect, it } from "vitest";
import {
  installWorkbenchShell,
  workbenchPanelTerm,
  workbenchScmExt,
  workbenchShell,
  workbenchWorkspaceFocus,
} from "./workbench-shell-boot.ts";

describe("K6 workbench-shell boot coexistence", () => {
  it("returns false when Pinkie.workbench is missing or non-extensible", () => {
    expect(installWorkbenchShell({})).toBe(false);
    expect(installWorkbenchShell({ Pinkie: {} })).toBe(false);
    expect(installWorkbenchShell({ Pinkie: { workbench: Object.freeze({}) } })).toBe(false);
  });

  it("publishes frozen panelTerm, scmExt, shell, and workspaceFocus slots without overwriting existing owners", () => {
    const legacyShell = { custom: true };
    const bench: Record<string, unknown> = { shell: legacyShell };
    const target: Record<string, unknown> = { Pinkie: { workbench: bench } };

    expect(installWorkbenchShell(target)).toBe(true);
    expect(bench.panelTerm).toBe(workbenchPanelTerm);
    expect(bench.scmExt).toBe(workbenchScmExt);
    expect(bench.shell).toBe(legacyShell);
    expect(bench.workspaceFocus).toBe(workbenchWorkspaceFocus);

    // Second install is idempotent and returns false
    expect(installWorkbenchShell(target)).toBe(false);
  });

  it("wires all four modules into a fresh Pinkie.workbench container", () => {
    const bench: Record<string, unknown> = {};
    const target: Record<string, unknown> = { Pinkie: { workbench: bench } };

    expect(installWorkbenchShell(target)).toBe(true);
    expect(bench.shell).toBe(workbenchShell);
    expect(Object.isFrozen(bench.panelTerm)).toBe(true);
    expect(Object.isFrozen(bench.scmExt)).toBe(true);
    expect(Object.isFrozen(bench.shell)).toBe(true);
    expect(Object.isFrozen(bench.workspaceFocus)).toBe(true);
  });
});
