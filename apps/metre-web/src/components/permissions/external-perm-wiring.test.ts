// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANTIGRAVITY_RUNTIME_POLICY,
  type ExecApprovalsGateway,
  type RuntimeModeId,
  type RuntimePolicy,
} from "./perm-policy.js";
import {
  buildExternalBridgePolicy,
  clampExternalRuntimeMode,
  resolveLivePermChipsProps,
} from "./external-perm-wiring.js";
import "./metre-perm-chips.js";
import type { MetrePermChips } from "./metre-perm-chips.js";
import type { EngineMenuState } from "../engine-menu/engine-menu-state.js";
import { createExternalEngineDispatch } from "../../controllers/external-engine-dispatch.js";

const APPROVAL_POLICY: RuntimePolicy = { maxRuntimeMode: "approval-required" };
const AUTO_POLICY: RuntimePolicy = { maxRuntimeMode: "auto" };
const BUILT_IN_ENGINES: (string | null | undefined)[] = [undefined, null, "", "  ", "built-in"];
const EXTERNAL_ENGINES: string[] = ["claude", "codex"];

const mounted: HTMLElement[] = [];

function makeGatewaySpy() {
  const get = vi.fn();
  const set = vi.fn();
  const gateway = { get, set } as unknown as ExecApprovalsGateway;
  return { gateway, get, set };
}

async function settle(el: MetrePermChips): Promise<void> {
  await el.updateComplete;
  await Promise.resolve();
  await el.updateComplete;
}

async function mountChips(
  props: ReturnType<typeof resolveLivePermChipsProps>,
): Promise<MetrePermChips> {
  const el = document.createElement("metre-perm-chips") as MetrePermChips;
  Object.assign(el, props);
  document.body.append(el);
  mounted.push(el);
  await settle(el);
  return el;
}

function root(el: MetrePermChips): ParentNode {
  return el.shadowRoot ?? el;
}

function queryAll<T extends Element>(el: MetrePermChips, selector: string): T[] {
  const inside = Array.from(root(el).querySelectorAll<T>(selector));
  const outside = Array.from(document.querySelectorAll<T>(selector));
  return [...new Set([...inside, ...outside])];
}

function text(node: Element | null | undefined): string {
  return (node?.textContent ?? "").replace(/\s+/g, "");
}

async function openRuntimeModeMenu(el: MetrePermChips): Promise<HTMLElement[]> {
  const runtimeChip = root(el).querySelector<HTMLButtonElement>(
    'button[data-chip-id="runtime-mode"]',
  );
  expect(runtimeChip).not.toBeNull();
  runtimeChip?.click();
  await settle(el);
  expect(queryAll(el, ".pk-perm-menu")).toHaveLength(1);
  return queryAll<HTMLElement>(el, ".pk-perm-option");
}

afterEach(() => {
  for (const el of mounted.splice(0)) {
    el.remove();
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("resolveLivePermChipsProps", () => {
  describe.each(BUILT_IN_ENGINES)("built-in engine (%j)", (selectedEngineId) => {
    it("passes the exec approvals gateway through without a runtime policy", () => {
      const spy = makeGatewaySpy();
      const props = resolveLivePermChipsProps({
        selectedEngineId,
        execApprovalsGateway: spy.gateway,
        safetyRuntimePolicy: APPROVAL_POLICY,
        shellDisabled: false,
      });

      expect(props.gateway).toBe(spy.gateway);
      expect(props.runtimePolicy).toBeNull();
      expect(props.runtimeMode).toBeNull();
      expect(props.externalOnly).toBe(false);
      expect(props.disabled).toBe(false);
    });

    it("respects shellDisabled", () => {
      const props = resolveLivePermChipsProps({
        selectedEngineId,
        execApprovalsGateway: makeGatewaySpy().gateway,
        safetyRuntimePolicy: APPROVAL_POLICY,
        shellDisabled: true,
      });

      expect(props.disabled).toBe(true);
    });
  });

  describe.each(EXTERNAL_ENGINES)("external engine %s", (selectedEngineId) => {
    it("drops the gateway and defaults the runtime mode to approval-required", () => {
      const spy = makeGatewaySpy();
      const props = resolveLivePermChipsProps({
        selectedEngineId,
        execApprovalsGateway: spy.gateway,
        safetyRuntimePolicy: APPROVAL_POLICY,
        shellDisabled: false,
      });

      expect(props.gateway).toBeNull();
      expect(props.externalOnly).toBe(true);
      expect(props.disabled).toBe(false);
      expect(props.runtimePolicy).toEqual(APPROVAL_POLICY);
      expect(props.runtimeMode).toBe("approval-required");
      expect(spy.get).not.toHaveBeenCalled();
      expect(spy.set).not.toHaveBeenCalled();
    });

    it("respects a requested auto-accept-edits mode", () => {
      const props = resolveLivePermChipsProps({
        selectedEngineId,
        execApprovalsGateway: makeGatewaySpy().gateway,
        safetyRuntimePolicy: APPROVAL_POLICY,
        shellDisabled: false,
        selectedRuntimeMode: "auto-accept-edits",
      });

      expect(props.runtimeMode).toBe("auto-accept-edits");
    });

    it("clamps an out-of-range mode to the policy maximum", () => {
      const props = resolveLivePermChipsProps({
        selectedEngineId,
        execApprovalsGateway: makeGatewaySpy().gateway,
        safetyRuntimePolicy: AUTO_POLICY,
        shellDisabled: false,
        selectedRuntimeMode: "approval-required",
      });

      expect(props.runtimePolicy).toEqual(AUTO_POLICY);
      expect(props.runtimeMode).toBe("auto");
    });

    it.each([null, undefined])(
      "is disabled and never falls back to built-in when the policy is %j",
      (safetyRuntimePolicy) => {
        const spy = makeGatewaySpy();
        const props = resolveLivePermChipsProps({
          selectedEngineId,
          execApprovalsGateway: spy.gateway,
          safetyRuntimePolicy,
          shellDisabled: false,
        });

        expect(props.gateway).toBeNull();
        expect(props.externalOnly).toBe(true);
        expect(props.runtimePolicy).toBeNull();
        expect(props.runtimeMode).toBeNull();
        expect(props.disabled).toBe(true);
      },
    );

    it("respects shellDisabled", () => {
      const props = resolveLivePermChipsProps({
        selectedEngineId,
        execApprovalsGateway: makeGatewaySpy().gateway,
        safetyRuntimePolicy: APPROVAL_POLICY,
        shellDisabled: true,
      });

      expect(props.externalOnly).toBe(true);
      expect(props.disabled).toBe(true);
    });
  });

  describe("antigravity engine", () => {
    it("exposes a full-access ANTIGRAVITY_RUNTIME_POLICY", () => {
      expect(ANTIGRAVITY_RUNTIME_POLICY).toEqual({ maxRuntimeMode: "full-access" });
    });

    const safetyPolicies: (RuntimePolicy | null | undefined)[] = [
      null,
      undefined,
      APPROVAL_POLICY,
      AUTO_POLICY,
    ];

    it.each(safetyPolicies)(
      "always uses ANTIGRAVITY_RUNTIME_POLICY (safety policy %j)",
      (safetyRuntimePolicy) => {
        const props = resolveLivePermChipsProps({
          selectedEngineId: "antigravity",
          execApprovalsGateway: makeGatewaySpy().gateway,
          safetyRuntimePolicy,
          shellDisabled: false,
          selectedRuntimeMode: "approval-required",
        });

        expect(props.gateway).toBeNull();
        expect(props.externalOnly).toBe(true);
        expect(props.runtimePolicy).toEqual(ANTIGRAVITY_RUNTIME_POLICY);
        expect(props.runtimeMode).toBe("full-access");
        expect(props.disabled).toBe(false);
      },
    );

    it("respects shellDisabled", () => {
      const props = resolveLivePermChipsProps({
        selectedEngineId: "antigravity",
        execApprovalsGateway: makeGatewaySpy().gateway,
        safetyRuntimePolicy: null,
        shellDisabled: true,
      });

      expect(props.disabled).toBe(true);
    });
  });
});

describe("clampExternalRuntimeMode", () => {
  const requests: (RuntimeModeId | null | undefined)[] = [undefined, null, "auto-accept-edits"];

  it.each(requests)("returns null without a policy (requested %j)", (requested) => {
    expect(clampExternalRuntimeMode(null, requested)).toBeNull();
  });

  const cases: [RuntimePolicy, RuntimeModeId | null | undefined, RuntimeModeId][] = [
    [APPROVAL_POLICY, "auto-accept-edits", "auto-accept-edits"],
    [APPROVAL_POLICY, null, "approval-required"],
    [APPROVAL_POLICY, undefined, "approval-required"],
    [AUTO_POLICY, "full-access", "full-access"],
    [AUTO_POLICY, "approval-required", "auto"],
    [ANTIGRAVITY_RUNTIME_POLICY, "approval-required", "full-access"],
  ];

  it.each(cases)("clamps policy %j with requested %j to %j", (policy, requested, expected) => {
    expect(clampExternalRuntimeMode(policy, requested)).toBe(expected);
  });
});

describe("buildExternalBridgePolicy", () => {
  const undefinedCases: [string | null | undefined, RuntimePolicy | null | undefined][] = [
    ["built-in", APPROVAL_POLICY],
    [undefined, APPROVAL_POLICY],
    ["claude", null],
    ["codex", undefined],
  ];

  it.each(undefinedCases)(
    "returns undefined for engine %j with policy %j",
    (selectedEngineId, safetyRuntimePolicy) => {
      expect(
        buildExternalBridgePolicy({
          selectedEngineId,
          safetyRuntimePolicy,
          selectedRuntimeMode: "auto-accept-edits",
        }),
      ).toBeUndefined();
    },
  );

  it("keeps the selected mode for Claude", () => {
    expect(
      buildExternalBridgePolicy({
        selectedEngineId: "claude",
        safetyRuntimePolicy: APPROVAL_POLICY,
        selectedRuntimeMode: "auto-accept-edits",
      }),
    ).toEqual({
      runtimeMode: "auto-accept-edits",
      maxRuntimeMode: "approval-required",
    });
  });

  it("forces full-access for Antigravity even when a stricter mode is requested", () => {
    expect(
      buildExternalBridgePolicy({
        selectedEngineId: "antigravity",
        safetyRuntimePolicy: APPROVAL_POLICY,
        selectedRuntimeMode: "approval-required",
      }),
    ).toEqual({
      runtimeMode: "full-access",
      maxRuntimeMode: "full-access",
    });
  });
});

describe("<metre-perm-chips> external engines", () => {
  it("renders the 4-tier runtime-mode chip only and never touches exec approvals", async () => {
    const spy = makeGatewaySpy();
    const props = resolveLivePermChipsProps({
      selectedEngineId: "claude",
      execApprovalsGateway: spy.gateway,
      safetyRuntimePolicy: APPROVAL_POLICY,
      shellDisabled: false,
    });
    expect(props.gateway).toBeNull();
    expect(props.externalOnly).toBe(true);

    const el = await mountChips(props);

    expect(root(el).querySelectorAll('button[data-chip-id="runtime-mode"]')).toHaveLength(1);
    expect(root(el).querySelectorAll('button[data-chip-id="level"]')).toHaveLength(0);
    expect(root(el).querySelectorAll(".pk-perm-note")).toHaveLength(0);

    const details: unknown[] = [];
    el.addEventListener("metre-runtime-mode-change", (event) => {
      details.push((event as CustomEvent<unknown>).detail);
    });

    const options = await openRuntimeModeMenu(el);
    expect(options).toHaveLength(4);

    const target = options.find((node) => text(node).includes("改文件不问"));
    expect(target).toBeDefined();
    target?.click();
    await settle(el);

    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({ modeId: "auto-accept-edits" });
    expect(text(root(el).querySelector('button[data-chip-id="runtime-mode"]'))).toContain(
      "引擎：改文件不问",
    );
    expect(spy.get).not.toHaveBeenCalled();
    expect(spy.set).not.toHaveBeenCalled();
  });

  it("offers a single full-access option for Antigravity", async () => {
    const spy = makeGatewaySpy();
    const props = resolveLivePermChipsProps({
      selectedEngineId: "antigravity",
      execApprovalsGateway: spy.gateway,
      safetyRuntimePolicy: null,
      shellDisabled: false,
    });
    expect(props.runtimePolicy).toEqual(ANTIGRAVITY_RUNTIME_POLICY);

    const el = await mountChips(props);
    const options = await openRuntimeModeMenu(el);

    expect(options).toHaveLength(1);
    expect(text(options[0])).toContain("全放手");
    expect(spy.get).not.toHaveBeenCalled();
    expect(spy.set).not.toHaveBeenCalled();
  });
});

describe("createExternalEngineDispatch with the bridge policy", () => {
  it("passes the policy to agents.bridge.start and agents.bridge.sendTurn without exec.approvals.set", async () => {
    const expectedPolicy = {
      runtimeMode: "auto-accept-edits",
      maxRuntimeMode: "approval-required",
    };
    const request = vi.fn(
      async (method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> => {
        const threadId = typeof params?.threadId === "string" ? params.threadId : "main";
        if (method === "agents.bridge.getSession") {
          return { session: null };
        }
        if (method === "agents.bridge.start") {
          return {
            session: {
              threadId,
              provider: "claude",
              status: "open",
              providerThreadId: null,
              activeTurnId: null,
              pendingRequestIds: [],
              backgroundJobIds: [],
              startedAt: 0,
              closedAt: null,
            },
          };
        }
        if (method === "agents.bridge.sendTurn") {
          return { result: {} };
        }
        return { ok: true };
      },
    );
    const getPolicy = vi.fn(() =>
      buildExternalBridgePolicy({
        selectedEngineId: "claude",
        safetyRuntimePolicy: APPROVAL_POLICY,
        selectedRuntimeMode: "auto-accept-edits",
      }),
    );
    const menu: EngineMenuState = {
      engines: [],
      selectedEngineId: "claude",
      selectedModelId: null,
    };

    const dispatch = createExternalEngineDispatch({
      rpc: { request },
      getConnectionState: () => "connected",
      getMenu: () => menu,
      onError: vi.fn(),
      getPolicy,
    });
    await dispatch.request("chat.send", {
      sessionKey: "main",
      message: "你好",
      idempotencyKey: "idem-1",
    });

    const paramsFor = (name: string) =>
      request.mock.calls.filter(([method]) => method === name).map(([, params]) => params);

    expect(getPolicy).toHaveBeenCalled();
    expect(paramsFor("agents.bridge.start")).toHaveLength(1);
    expect(paramsFor("agents.bridge.start")[0]).toMatchObject({ policy: expectedPolicy });
    expect(paramsFor("agents.bridge.sendTurn")).toHaveLength(1);
    expect(paramsFor("agents.bridge.sendTurn")[0]).toMatchObject({ policy: expectedPolicy });
    expect(paramsFor("exec.approvals.set")).toHaveLength(0);
  });
});
