// apps/metre-web/src/components/permissions/perm-policy.test.ts
import { describe, expect, it, vi } from "vitest";
import {
  ANTIGRAVITY_RUNTIME_POLICY,
  APPROVAL_LEVELS,
  BaseHashConflictError,
  MAX_BASE_HASH_RETRIES,
  approvalLevelOf,
  availableRuntimeModes,
  isRuntimeModeAllowed,
  loadApprovalLevel,
  runtimeModeCapNote,
  setApprovalLevel,
  withBaseHashRetry,
  type ExecApprovalsFile,
  type ExecApprovalsGateway,
  type ExecApprovalsSnapshot,
} from "./perm-policy.js";

function makeGateway(initialFile: ExecApprovalsFile, initialHash = "h0"): {
  gateway: ExecApprovalsGateway;
  getFile: () => ExecApprovalsFile;
  conflictGetCount: { current: number };
} {
  let file = initialFile;
  let hash = initialHash;
  const gateway: ExecApprovalsGateway = {
    get: vi.fn(async (): Promise<ExecApprovalsSnapshot> => ({ file, hash })),
    set: vi.fn(async ({ file: nextFile, baseHash }) => {
      if (baseHash !== hash) {
        throw new Error("base hash changed since last load");
      }
      file = nextFile;
      hash = hash + "+1";
      return { file, hash };
    }),
  };
  return { gateway, getFile: () => file, conflictGetCount: { current: 0 } };
}

describe("withBaseHashRetry", () => {
  it("succeeds on the first attempt when nobody else wrote concurrently", async () => {
    const { gateway, getFile } = makeGateway({ version: 1 });
    const result = await withBaseHashRetry(gateway, (file) => ({ ...file, defaults: { security: "full" } }));
    expect(result.file.defaults?.security).toBe("full");
    expect(getFile().defaults?.security).toBe("full");
    expect(gateway.get).toHaveBeenCalledTimes(1);
    expect(gateway.set).toHaveBeenCalledTimes(1);
  });

  it("retries up to 3 times on baseHash conflicts and succeeds on the 3rd attempt", async () => {
    let file: ExecApprovalsFile = { version: 1 };
    let hash = "h0";
    let setCalls = 0;
    const gateway: ExecApprovalsGateway = {
      get: vi.fn(async () => ({ file, hash })),
      set: vi.fn(async ({ file: nextFile, baseHash }) => {
        setCalls++;
        // first two attempts always see a "stale" baseHash (simulating someone else writing concurrently)
        if (setCalls < 3) {
          hash = hash + "+concurrent";
          throw new Error("base hash changed since last load");
        }
        if (baseHash !== hash) {
          throw new Error("base hash changed since last load");
        }
        file = nextFile;
        hash = hash + "+mine";
        return { file, hash };
      }),
    };

    const result = await withBaseHashRetry(gateway, (f) => ({ ...f, defaults: { security: "allowlist" } }));
    expect(result.file.defaults?.security).toBe("allowlist");
    expect(gateway.set).toHaveBeenCalledTimes(3);
    expect(gateway.get).toHaveBeenCalledTimes(3);
  });

  it("gives up after exactly MAX_BASE_HASH_RETRIES (3) conflicting attempts and throws BaseHashConflictError", async () => {
    const gateway: ExecApprovalsGateway = {
      get: vi.fn(async () => ({ file: { version: 1 } as ExecApprovalsFile, hash: "always-stale" })),
      set: vi.fn(async () => {
        throw new Error("base hash changed since last load");
      }),
    };

    await expect(withBaseHashRetry(gateway, (f) => f)).rejects.toBeInstanceOf(BaseHashConflictError);
    expect(gateway.set).toHaveBeenCalledTimes(MAX_BASE_HASH_RETRIES);
    expect(gateway.get).toHaveBeenCalledTimes(MAX_BASE_HASH_RETRIES);
  });

  it("4th conflicting attempt is never made — retries stop exactly at 3", async () => {
    let attempts = 0;
    const gateway: ExecApprovalsGateway = {
      get: vi.fn(async () => ({ file: { version: 1 } as ExecApprovalsFile, hash: "stale" })),
      set: vi.fn(async () => {
        attempts++;
        throw new Error("base hash changed since last load");
      }),
    };
    await expect(withBaseHashRetry(gateway, (f) => f)).rejects.toThrow();
    expect(attempts).toBe(3);
  });

  it("does not retry on a non-conflict error — propagates immediately", async () => {
    const gateway: ExecApprovalsGateway = {
      get: vi.fn(async () => ({ file: { version: 1 } as ExecApprovalsFile, hash: "h0" })),
      set: vi.fn(async () => {
        throw new Error("网关没有回应，请稍后再试");
      }),
    };
    await expect(withBaseHashRetry(gateway, (f) => f)).rejects.toThrow("网关没有回应，请稍后再试");
    expect(gateway.set).toHaveBeenCalledTimes(1);
  });
});

describe("approvalLevelOf / loadApprovalLevel / setApprovalLevel", () => {
  it("maps security/ask combinations to the three built-in levels", () => {
    expect(approvalLevelOf({ version: 1, agents: { metre: { security: "full", ask: "off" } } })).toBe("auto");
    expect(approvalLevelOf({ version: 1, agents: { metre: { security: "allowlist", ask: "on-miss" } } })).toBe("ask");
    expect(approvalLevelOf({ version: 1, agents: { metre: { security: "deny", ask: "off" } } })).toBe("off");
  });

  it("falls back to defaults when the metre agent has no explicit security/ask", () => {
    expect(approvalLevelOf({ version: 1, defaults: { security: "deny", ask: "off" } })).toBe("off");
  });

  it("returns 'custom' when the combination doesn't match any of the three levels", () => {
    expect(approvalLevelOf({ version: 1, agents: { metre: { security: "allowlist", ask: "always" } } })).toBe("custom");
  });

  it("defaults to 'full'/'off' (auto) when nothing is set at all", () => {
    expect(approvalLevelOf(null)).toBe("auto");
    expect(approvalLevelOf({ version: 1 })).toBe("auto");
  });

  it("loadApprovalLevel reads through the gateway", async () => {
    const { gateway } = makeGateway({ version: 1, agents: { metre: { security: "deny", ask: "off" } } });
    await expect(loadApprovalLevel(gateway)).resolves.toBe("off");
  });

  it("setApprovalLevel writes only security/ask, preserving other fields, with baseHash retry", async () => {
    const { gateway, getFile } = makeGateway({
      version: 1,
      defaults: { security: "full", ask: "off" },
      agents: { metre: { security: "full", ask: "off", allowlist: [{ pattern: "git" }] }, codex: { security: "deny" } },
    });
    await expect(setApprovalLevel(gateway, "ask")).resolves.toBe("ask");
    const file = getFile();
    expect(file.agents?.metre?.security).toBe("allowlist");
    expect(file.agents?.metre?.ask).toBe("on-miss");
    expect(file.agents?.metre?.allowlist).toEqual([{ pattern: "git" }]);
    expect(file.agents?.codex).toEqual({ security: "deny" });
    expect(file.defaults).toEqual({ security: "full", ask: "off" });
  });

  it("rejects an unknown level id", async () => {
    const { gateway } = makeGateway({ version: 1 });
    await expect(setApprovalLevel(gateway, "bogus" as never)).rejects.toThrow();
  });

  it("exposes exactly the three levels auto/ask/off in that order", () => {
    expect(APPROVAL_LEVELS.map((level) => level.id)).toEqual(["auto", "ask", "off"]);
  });
});

describe("RuntimePolicy capping by maxRuntimeMode", () => {
  it("full-access cap: engines like Antigravity only ever see full-access", () => {
    const modes = availableRuntimeModes(ANTIGRAVITY_RUNTIME_POLICY);
    expect(modes.map((mode) => mode.id)).toEqual(["full-access"]);
  });

  it("never fabricates a fake 'approval-required' option for a full-access-only engine", () => {
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "approval-required")).toBe(false);
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "auto-accept-edits")).toBe(false);
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "auto")).toBe(false);
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "full-access")).toBe(true);
  });

  it("an engine capped at auto-accept-edits sees full-access/auto/auto-accept-edits but not approval-required", () => {
    const modes = availableRuntimeModes({ maxRuntimeMode: "auto-accept-edits" });
    expect(modes.map((mode) => mode.id)).toEqual(["full-access", "auto", "auto-accept-edits"]);
  });

  it("an engine capped at approval-required (uncapped) sees all four modes", () => {
    const modes = availableRuntimeModes({ maxRuntimeMode: "approval-required" });
    expect(modes.map((mode) => mode.id)).toEqual(["full-access", "auto", "auto-accept-edits", "approval-required"]);
  });

  it("gives a Chinese explanation note for a capped engine, naming the actual ceiling", () => {
    const note = runtimeModeCapNote(ANTIGRAVITY_RUNTIME_POLICY);
    expect(note).toContain("全放手");
    expect(note).not.toContain("每步都问");
  });

  it("gives a different note once the cap is above full-access", () => {
    const note = runtimeModeCapNote({ maxRuntimeMode: "auto" });
    expect(note).toContain("自己判断");
  });
});
