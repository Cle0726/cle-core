// Doctor repair mode tests cover flag/TTY resolution and auto-approve gating.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type DoctorRepairMode,
  isDoctorUpdateRepairMode,
  resolveDoctorRepairMode,
  shouldAutoApproveDoctorFix,
} from "./doctor-repair-mode.js";

function mode(overrides: Partial<DoctorRepairMode> = {}): DoctorRepairMode {
  return {
    shouldRepair: true,
    shouldForce: false,
    nonInteractive: false,
    canPrompt: true,
    updateInProgress: false,
    ...overrides,
  };
}

describe("resolveDoctorRepairMode", () => {
  const originalIsTTY = process.stdin.isTTY;
  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(process.stdin, "isTTY", { value: originalIsTTY, configurable: true });
  });

  function setTty(value: boolean) {
    Object.defineProperty(process.stdin, "isTTY", { value, configurable: true });
  }

  it("allows prompting on a TTY without flags", () => {
    setTty(true);
    vi.stubEnv("OPENCLAW_UPDATE_IN_PROGRESS", "");
    expect(resolveDoctorRepairMode({})).toEqual({
      shouldRepair: false,
      shouldForce: false,
      nonInteractive: false,
      canPrompt: true,
      updateInProgress: false,
    });
  });

  it("treats --yes as repair and disables prompting", () => {
    setTty(true);
    const result = resolveDoctorRepairMode({ yes: true });
    expect(result.shouldRepair).toBe(true);
    expect(result.canPrompt).toBe(false);
    expect(result.nonInteractive).toBe(false);
  });

  it("is non-interactive without a TTY unless --yes", () => {
    setTty(false);
    expect(resolveDoctorRepairMode({}).nonInteractive).toBe(true);
    expect(resolveDoctorRepairMode({ yes: true }).nonInteractive).toBe(false);
  });

  it("honors explicit nonInteractive, force and update env", () => {
    setTty(true);
    vi.stubEnv("OPENCLAW_UPDATE_IN_PROGRESS", "1");
    const result = resolveDoctorRepairMode({ nonInteractive: true, repair: true, force: true });
    expect(result).toEqual({
      shouldRepair: true,
      shouldForce: true,
      nonInteractive: true,
      canPrompt: false,
      updateInProgress: true,
    });
  });
});

describe("isDoctorUpdateRepairMode", () => {
  it("requires both update-in-progress and non-interactive", () => {
    expect(isDoctorUpdateRepairMode(mode({ updateInProgress: true, nonInteractive: true }))).toBe(
      true,
    );
    expect(isDoctorUpdateRepairMode(mode({ updateInProgress: true }))).toBe(false);
    expect(isDoctorUpdateRepairMode(mode({ nonInteractive: true }))).toBe(false);
  });
});

describe("shouldAutoApproveDoctorFix", () => {
  it("rejects when repair is off", () => {
    expect(shouldAutoApproveDoctorFix(mode({ shouldRepair: false }))).toBe(false);
  });

  it("approves plain fixes when repairing", () => {
    expect(shouldAutoApproveDoctorFix(mode())).toBe(true);
  });

  it("requires force when requested", () => {
    expect(shouldAutoApproveDoctorFix(mode(), { requiresForce: true })).toBe(false);
    expect(shouldAutoApproveDoctorFix(mode({ shouldForce: true }), { requiresForce: true })).toBe(
      true,
    );
  });

  it("blocks during updater-driven runs when requested", () => {
    const updating = mode({ updateInProgress: true, nonInteractive: true });
    expect(shouldAutoApproveDoctorFix(updating, { blockDuringUpdate: true })).toBe(false);
    expect(shouldAutoApproveDoctorFix(updating)).toBe(true);
  });
});
