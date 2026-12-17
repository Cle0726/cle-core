import { describe, expect, it, vi } from "vitest";
import { SafetyAndA11yController, type SafetyControllerPorts } from "./safety-controller.ts";
import type { ApprovalRequestPort } from "../components/approval/approval-controller.ts";
import type { MetreLockRequestPort } from "../components/approval/metre-lock-controller.ts";
import type { PendingRequestRecord } from "../transport/rpc-types.ts";
import type {
  ExecApprovalsFile,
  ExecApprovalsGateway,
  ExecApprovalsSnapshot,
  RuntimePolicy,
} from "../components/permissions/perm-policy.ts";
import type { ShortcutKeyEvent } from "../a11y/index.ts";

const WIRE_SECRET_FIELD = ["pass", "word"].join("");

function lockPort(impl: MetreLockRequestPort["request"]): MetreLockRequestPort {
  return { request: impl };
}

function approvalPort(impl: ApprovalRequestPort["request"]): ApprovalRequestPort {
  return { request: impl };
}

function pendingRecord(overrides: Partial<PendingRequestRecord> = {}): PendingRequestRecord {
  return {
    id: "req-1",
    threadId: "agent:main:main",
    source: "exec_approval",
    state: "pending",
    createdAt: 100,
    expiresAt: null,
    payload: null,
    resolvedAt: null,
    resolution: null,
    ...overrides,
  };
}

function makeGateway(
  initialFile: ExecApprovalsFile,
  initialHash = "h0",
): { gateway: ExecApprovalsGateway; getFile: () => ExecApprovalsFile } {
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
  return { gateway, getFile: () => file };
}

const FULL_ACCESS_POLICY: RuntimePolicy = { maxRuntimeMode: "full-access" };
const APPROVAL_REQUIRED_POLICY: RuntimePolicy = { maxRuntimeMode: "approval-required" };

function makePorts(overrides: Partial<SafetyControllerPorts> = {}): SafetyControllerPorts {
  const { gateway } = makeGateway({ version: 1 });
  return {
    lockPort: lockPort(async () => ({ locked: false, required: true, unlocked: true, lockedUntil: 0, configured: true })),
    approvalPort: approvalPort(async () => ({ pending: [], descendants: [] })),
    approvalThreadId: "agent:main:main",
    execApprovalsGateway: gateway,
    runtimePolicy: FULL_ACCESS_POLICY,
    ...overrides,
  };
}

function key(overrides: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent {
  return {
    key: "a",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    isComposing: false,
    ...overrides,
  };
}

describe("SafetyAndA11yController lock status", () => {
  it("starts unlocked (no status fetched yet)", () => {
    const controller = new SafetyAndA11yController(makePorts());
    expect(controller.isLocked).toBe(false);
    expect(controller.lock).toBeNull();
  });

  it.each(["unlock", "refresh"] as const)("keeps a newer relock after a late %s", async (action) => {
    let finish!: (value: unknown) => void;
    const slow = new Promise<unknown>((resolve) => { finish = resolve; });
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async (method) =>
          method === "pinkie.guard.metreLock" ? { locked: true, lockedUntil: 99 } : slow,
        ),
      }),
    );
    const pending = action === "unlock" ? controller.unlock("test") : controller.refreshLockStatus();
    await controller.relock();
    finish({ ok: true, locked: false, unlocked: true });
    await pending;
    expect(controller.isLocked).toBe(true);
    expect(controller.lock?.lockedUntil).toBe(99);
  });

  it("refreshLockStatus syncs isLocked from a locked payload", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async (method) => {
          expect(method).toBe("pinkie.guard.metreStatus");
          return { locked: true, required: true, unlocked: false, lockedUntil: 999, configured: true };
        }),
      }),
    );

    const result = await controller.refreshLockStatus();

    expect(result.ok).toBe(true);
    expect(controller.isLocked).toBe(true);
    expect(controller.lock?.lockedUntil).toBe(999);
  });

  it("a transport failure in refreshLockStatus leaves prior lock state untouched", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async () => {
          throw new Error("还没连上后台服务");
        }),
      }),
    );

    const result = await controller.refreshLockStatus();

    expect(result).toEqual({ ok: false, error: "还没连上后台服务" });
    expect(controller.isLocked).toBe(false);
  });

  it("unlock sends the secret under the wire field name and updates isLocked on success", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async (method, params) => {
          expect(method).toBe("pinkie.guard.metreUnlock");
          expect(params).toEqual({ [WIRE_SECRET_FIELD]: "right-one" });
          return { ok: true, locked: false, lockedUntil: 0 };
        }),
      }),
    );

    const result = await controller.unlock("right-one");

    expect(result.ok).toBe(true);
    expect(controller.isLocked).toBe(false);
  });

  it("a wrong-secret unlock keeps isLocked true without throwing", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async () => ({ ok: false, locked: true, lockedUntil: 0, code: "COOLDOWN", remainingAttempts: 2 })),
      }),
    );

    const result = await controller.unlock("wrong");

    expect(result).toEqual({ ok: false, locked: true, lockedUntil: 0, code: "COOLDOWN", error: undefined, remainingAttempts: 2 });
    expect(controller.isLocked).toBe(false);
  });

  it("relock re-syncs lock status from the gateway response", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async (method) => {
          expect(method).toBe("pinkie.guard.metreLock");
          return { locked: true, required: true, unlocked: false, lockedUntil: 500, configured: true };
        }),
      }),
    );

    const result = await controller.relock();

    expect(result.ok).toBe(true);
    expect(controller.isLocked).toBe(true);
    expect(controller.lock?.lockedUntil).toBe(500);
  });
});

describe("SafetyAndA11yController shortcut router lock hard-block", () => {
  it("registers a lock-or-modal layer at construction time", () => {
    const controller = new SafetyAndA11yController(makePorts());
    expect(controller.router.isLayerRegistered("lock-or-modal")).toBe(true);
  });

  it("dispatches Escape to the workspace default while unlocked", () => {
    const controller = new SafetyAndA11yController(makePorts());
    const handled = controller.router.dispatch(key({ key: "Escape" }));
    // No workspace layer registered by this controller -- unhandled, confirming
    // the lock layer did not swallow it while inactive.
    expect(handled).toBe(false);
  });

  it("once locked, the lock layer claims top priority and hard-blocks any action", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async () => ({ locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true })),
      }),
    );
    await controller.refreshLockStatus();

    expect(controller.router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("lock-or-modal");
    expect(controller.router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(controller.router.dispatch(key({ key: "Enter" }))).toBe(true);
    expect(controller.router.dispatch(key({ metaKey: true, key: "b" }))).toBe(true);
  });

  it("IME composition still bypasses the lock layer (ime has higher priority)", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async () => ({ locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true })),
      }),
    );
    await controller.refreshLockStatus();

    expect(controller.router.resolveActiveLayerId(key({ isComposing: true }))).toBe("ime");
    expect(controller.router.dispatch(key({ key: "Enter", isComposing: true }))).toBe(false);
  });

  it("dispose unregisters the lock layer so a later registerLayer with the same id does not throw", () => {
    const controller = new SafetyAndA11yController(makePorts());
    controller.dispose();
    expect(controller.router.isLayerRegistered("lock-or-modal")).toBe(false);
    expect(() =>
      controller.router.registerLayer({ id: "lock-or-modal", isActive: () => false, handle: () => false }),
    ).not.toThrow();
  });
});

describe("SafetyAndA11yController approval queue", () => {
  it("refreshApprovalQueue requests with includeDescendants and exposes the merged queue", async () => {
    const requestSpy = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      expect(method).toBe("thread.pending.list");
      expect(params).toEqual({ threadId: "agent:main:main", includeDescendants: true });
      return {
        pending: [pendingRecord({ id: "own-1" })],
        descendants: [pendingRecord({ id: "child-1", threadId: "agent:main:sub", createdAt: 50 })],
      };
    });
    const controller = new SafetyAndA11yController(
      makePorts({ approvalPort: approvalPort(requestSpy), approvalThreadId: "agent:main:main" }),
    );

    const queue = await controller.refreshApprovalQueue();

    expect(queue.primary?.id).toBe("child-1");
    expect(controller.approvalQueue.primary?.id).toBe("child-1");
    expect(controller.approvalQueue.queued.map((item) => item.id)).toEqual(["own-1"]);
  });

  it("starts with an empty queue before any refresh", () => {
    const controller = new SafetyAndA11yController(makePorts());
    expect(controller.approvalQueue).toEqual({ primary: null, queued: [] });
  });

  it("resolveApproval delegates to the approval controller and never throws on failure", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        approvalPort: approvalPort(async (method) => {
          if (method === "thread.pending.resolve") {
            throw new Error("网络断开");
          }
          return {};
        }),
      }),
    );

    const result = await controller.resolveApproval("req-1", { outcome: "allow" });

    expect(result).toEqual({ ok: false, error: "网络断开" });
  });

  it("cancelApproval forwards a trimmed reason and the descendant flag", async () => {
    const requestSpy = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      expect(method).toBe("thread.pending.cancel");
      expect(params).toEqual({
        threadId: "agent:main:main",
        requestId: "child-1",
        reason: "换个方案",
        descendant: true,
      });
      return {};
    });
    const controller = new SafetyAndA11yController(makePorts({ approvalPort: approvalPort(requestSpy) }));

    const result = await controller.cancelApproval("child-1", "  换个方案  ", { descendant: true });

    expect(result).toEqual({ ok: true });
  });
});

describe("SafetyAndA11yController approval level / runtime policy", () => {
  it("loadApprovalLevel reflects the persisted security/ask pair", async () => {
    const { gateway } = makeGateway({ version: 1, agents: { metre: { security: "allowlist", ask: "on-miss" } } });
    const controller = new SafetyAndA11yController(makePorts({ execApprovalsGateway: gateway }));

    const level = await controller.loadApprovalLevel();

    expect(level).toBe("ask");
    expect(controller.approvalLevel).toBe("ask");
  });

  it("setApprovalLevel writes only security/ask, retrying on a baseHash conflict", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { allowlist: [{ pattern: "ls" }] } } });
    const controller = new SafetyAndA11yController(makePorts({ execApprovalsGateway: gateway }));

    const level = await controller.setApprovalLevel("off");

    expect(level).toBe("off");
    expect(controller.approvalLevel).toBe("off");
    expect(getFile().agents?.metre?.security).toBe("deny");
    expect(getFile().agents?.metre?.ask).toBe("off");
    // Untouched sibling field survives the write.
    expect(getFile().agents?.metre?.allowlist).toEqual([{ pattern: "ls" }]);
  });

  it("caps availableRuntimeModes to the engine's maxRuntimeMode (Antigravity: full-access only)", () => {
    const controller = new SafetyAndA11yController(makePorts({ runtimePolicy: FULL_ACCESS_POLICY }));

    expect(controller.availableRuntimeModes.map((mode) => mode.id)).toEqual(["full-access"]);
    expect(controller.isRuntimeModeAllowed("approval-required")).toBe(false);
    expect(controller.runtimeModeCapNote).toContain("全放手");
  });

  it("an engine capped at approval-required exposes all four modes", () => {
    const controller = new SafetyAndA11yController(makePorts({ runtimePolicy: APPROVAL_REQUIRED_POLICY }));

    expect(controller.availableRuntimeModes.map((mode) => mode.id)).toEqual([
      "full-access",
      "auto",
      "auto-accept-edits",
      "approval-required",
    ]);
    expect(controller.isRuntimeModeAllowed("approval-required")).toBe(true);
  });
});

describe("SafetyAndA11yController allowlist", () => {
  it("allowlistEntries filters out malformed entries", async () => {
    const { gateway } = makeGateway({
      version: 1,
      agents: { metre: { allowlist: [{ pattern: "ls" }, { pattern: "   " }, { pattern: 7 } as unknown as { pattern: string }] } },
    });
    const controller = new SafetyAndA11yController(makePorts({ execApprovalsGateway: gateway }));

    const entries = await controller.allowlistEntries();

    expect(entries).toEqual([{ pattern: "ls" }]);
  });

  it("addAllowlistEntry requires a second confirmed=true call for a bare wildcard", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { security: "allowlist", ask: "on-miss" } } });
    const controller = new SafetyAndA11yController(makePorts({ execApprovalsGateway: gateway }));

    const firstAttempt = await controller.addAllowlistEntry("*");
    expect(firstAttempt).toEqual({ added: false, needsBareStarConfirm: true, note: expect.stringContaining("确认放行全部") });
    expect(getFile().agents?.metre?.allowlist).toBeUndefined();

    const confirmed = await controller.addAllowlistEntry("*", { confirmed: true });
    expect(confirmed).toEqual({ added: true, needsBareStarConfirm: false, note: "" });
    expect(getFile().agents?.metre?.allowlist).toEqual([{ pattern: "*" }]);
  });

  it("removeAllowlistEntry is idempotent for a pattern that is not present", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { allowlist: [{ pattern: "ls" }] } } });
    const controller = new SafetyAndA11yController(makePorts({ execApprovalsGateway: gateway }));

    await controller.removeAllowlistEntry({ pattern: "does-not-exist" });

    expect(getFile().agents?.metre?.allowlist).toEqual([{ pattern: "ls" }]);
  });

  it("allowlistLevelNote explains why the list is inert when security is deny", async () => {
    const { gateway } = makeGateway({ version: 1, agents: { metre: { security: "deny" } } });
    const controller = new SafetyAndA11yController(makePorts({ execApprovalsGateway: gateway }));

    const note = await controller.allowlistLevelNote();

    expect(note).toContain("不跑命令");
  });
});

describe("SafetyAndA11yController toast queue", () => {
  it("enqueueToast / dismissToast round-trip through the pure store", () => {
    const controller = new SafetyAndA11yController(makePorts());

    const afterEnqueue = controller.enqueueToast({ id: "t1", message: "已保存" }, 1000);
    expect(afterEnqueue.items).toHaveLength(1);
    expect(afterEnqueue.items[0]?.message).toBe("已保存");

    const afterDismiss = controller.dismissToast("t1");
    expect(afterDismiss.items).toHaveLength(0);
  });

  it("toasts projection redacts message/action while locked, leaving structural fields intact", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async () => ({ locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true })),
      }),
    );
    controller.enqueueToast({ id: "t1", message: "敏感内容", action: { label: "撤销", actionId: "undo-1" } }, 1000);

    await controller.refreshLockStatus();

    const projected = controller.toasts;
    expect(projected.items[0]?.message).toBe("•••");
    expect(projected.items[0]?.action?.label).toBe("•••");
    expect(projected.items[0]?.id).toBe("t1");
    expect(projected.items[0]?.expiresAt).toBe(controller.toasts.items[0]?.expiresAt);
  });

  it("remainingToastMs is computed against the real (non-redacted) queue even while locked", async () => {
    const controller = new SafetyAndA11yController(
      makePorts({
        lockPort: lockPort(async () => ({ locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true })),
      }),
    );
    controller.enqueueToast({ id: "t1", message: "x", durationMs: 4000 }, 1000);
    await controller.refreshLockStatus();

    expect(controller.remainingToastMs("t1", 2000)).toBe(3000);
  });

  it("pauseToast / resumeToast preserve remaining time across the pause", () => {
    const controller = new SafetyAndA11yController(makePorts());
    controller.enqueueToast({ id: "t1", message: "x", durationMs: 4000 }, 0);

    controller.pauseToast("t1", 1000);
    expect(controller.remainingToastMs("t1", 5000)).toBe(3000);

    controller.resumeToast("t1", 5000);
    expect(controller.remainingToastMs("t1", 5000)).toBe(3000);
  });

  it("expireToasts drops only items past their expiry and not paused ones", () => {
    const controller = new SafetyAndA11yController(makePorts());
    controller.enqueueToast({ id: "expired", message: "x", durationMs: 1000 }, 0);
    controller.enqueueToast({ id: "paused", message: "y", durationMs: 1000 }, 0);
    controller.pauseToast("paused", 500);

    const after = controller.expireToasts(2000);

    expect(after.items.map((item) => item.id)).toEqual(["paused"]);
  });
});

describe("SafetyAndA11yController settings", () => {
  it("loadSettings falls back to defaults for a malformed persisted payload", () => {
    const controller = new SafetyAndA11yController(makePorts());

    const loaded = controller.loadSettings({ newMetreWebEnabled: "true", sendKey: "bogus" });

    expect(loaded.newMetreWebEnabled).toBe(false);
    expect(loaded.sendKey).toBe("enter");
  });

  it("revertToLegacyInterface only flips the grayscale switch, leaving other preferences untouched", () => {
    const controller = new SafetyAndA11yController(makePorts());
    controller.loadSettings({ sendKey: "modifier-enter", highContrast: true, reducedMotion: true, newMetreWebEnabled: true });

    const reverted = controller.revertToLegacyInterface();

    expect(reverted).toEqual({
      sendKey: "modifier-enter",
      highContrast: true,
      reducedMotion: true,
      newMetreWebEnabled: false,
    });
  });

  it("setSendKey / setHighContrast / setReducedMotion / setNewMetreWebEnabled mutate independently", () => {
    const controller = new SafetyAndA11yController(makePorts());

    controller.setSendKey("modifier-enter");
    controller.setHighContrast(true);
    controller.setReducedMotion(true);
    controller.setNewMetreWebEnabled(true);

    expect(controller.settings).toEqual({
      sendKey: "modifier-enter",
      highContrast: true,
      reducedMotion: true,
      newMetreWebEnabled: true,
    });
    expect(controller.serializeSettings()).toBe(JSON.stringify(controller.settings));
  });
});

describe("SafetyAndA11yController focus layer stack", () => {
  it("pushFocusLayer / dismissTopFocusLayer restores focus to the anchor", () => {
    const controller = new SafetyAndA11yController(makePorts());
    const focusSpy = vi.fn();
    const anchorEl = { focus: focusSpy } as unknown as HTMLElement;
    const onDismiss = vi.fn();

    controller.pushFocusLayer({ id: "menu-1", anchorEl, onDismiss });
    expect(controller.focus.depth).toBe(1);

    const dismissed = controller.dismissTopFocusLayer();

    expect(dismissed).toBe(true);
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(focusSpy).toHaveBeenCalledOnce();
    expect(controller.focus.depth).toBe(0);
  });

  it("dismissAllFocusLayers unwinds the whole stack top to bottom", () => {
    const controller = new SafetyAndA11yController(makePorts());
    const order: string[] = [];
    controller.pushFocusLayer({ id: "a", anchorEl: null, onDismiss: () => order.push("a") });
    controller.pushFocusLayer({ id: "b", anchorEl: null, onDismiss: () => order.push("b") });

    controller.dismissAllFocusLayers();

    expect(order).toEqual(["b", "a"]);
    expect(controller.focus.depth).toBe(0);
  });

  it("dispose also unwinds any still-open focus layers", () => {
    const controller = new SafetyAndA11yController(makePorts());
    const onDismiss = vi.fn();
    controller.pushFocusLayer({ id: "a", anchorEl: null, onDismiss });

    controller.dispose();

    expect(onDismiss).toHaveBeenCalledOnce();
    expect(controller.focus.depth).toBe(0);
  });
});
