// K8-2: gateway RPC coverage for the sanitized external-provider availability
// and model catalog handlers. Tests inject fake probe deps so no real CLI is
// launched, and assert that raw stdout/stderr (including simulated secrets)
// never escapes into a response payload.
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { ErrorCodes } from "../../../packages/gateway-protocol/src/index.js";
import { PROBEABLE_EXTERNAL_PROVIDERS } from "../agents-bridge/provider-availability.js";
import {
  CORE_GATEWAY_METHOD_SPECS,
  resolveCoreOperatorGatewayMethodScope,
} from "../methods/core-descriptors.js";
import { listGatewayMethods } from "../server-methods-list.js";
import { coreGatewayHandlers } from "../server-methods.js";
import {
  agentsBridgeAvailabilityHandlers,
  createAgentsBridgeAvailabilityHandlers,
} from "./agents-bridge-availability.js";
import type { GatewayRequestHandlers, RespondFn } from "./types.js";

type Handler = NonNullable<GatewayRequestHandlers[string]>;

interface CallResult {
  readonly ok: boolean;
  readonly payload: unknown;
  readonly error: unknown;
}

async function call(handler: Handler | undefined, params: unknown): Promise<CallResult> {
  expect(handler).toBeTypeOf("function");
  let result: CallResult = { ok: false, payload: undefined, error: undefined };
  const respond = ((ok: boolean, payload: unknown, error?: unknown) => {
    result = { ok, payload, error };
  }) as RespondFn;
  await handler?.({ params: params as Record<string, unknown>, respond } as Parameters<Handler>[0]);
  return result;
}

function respondCodes(results: readonly CallResult[]): unknown[] {
  return results.map(({ error }) => {
    expect(error).toBeTypeOf("object");
    return (error as { code?: unknown }).code;
  });
}

const ALL_PROVIDERS = [...PROBEABLE_EXTERNAL_PROVIDERS];

function fakeDeps(
  overrides: {
    readonly installed?: boolean;
    readonly loggedIn?: boolean | null;
    readonly version?: string;
    readonly exitCode?: number;
    readonly outputs?: (provider: string, args: readonly string[]) => string;
  } = {},
) {
  const calls: Array<{
    binaryName: string;
    args: readonly string[];
    options: { timeoutMs: number };
  }> = [];
  const installed = overrides.installed ?? true;
  const loggedIn = overrides.loggedIn === undefined ? true : overrides.loggedIn;
  const version = overrides.version ?? "1.2.3";
  const deps = {
    now: () => 1_700_000_000_000,
    resolveBinary: async (binaryName: string) =>
      installed ? `/usr/local/bin/${binaryName}` : null,
    execCommand: async (
      binaryPath: string,
      args: readonly string[],
      options: { timeoutMs: number },
    ) => {
      const binaryName = binaryPath.split("/").at(-1) ?? binaryPath;
      calls.push({ binaryName, args, options });
      const isLogin = args.includes("status") || args.includes("login");
      const text =
        overrides.outputs?.(binaryName, args) ??
        (isLogin
          ? loggedIn === true
            ? "logged in"
            : loggedIn === false
              ? "not logged in"
              : "unexpected state"
          : `claude code ${version}`);
      return { exitCode: overrides.exitCode ?? 0, stdout: text, stderr: "" };
    },
  };
  return { deps, calls };
}

describe("createAgentsBridgeAvailabilityHandlers", () => {
  it("default export exposes exactly the two read-only method names", () => {
    expect(Object.keys(agentsBridgeAvailabilityHandlers).toSorted()).toEqual([
      "agents.bridge.availability",
      "agents.bridge.catalog",
    ]);
  });

  it("factory returns an independent, fresh handler map", () => {
    const first = createAgentsBridgeAvailabilityHandlers();
    const second = createAgentsBridgeAvailabilityHandlers();
    expect(first).not.toBe(second);
    expect(Object.keys(first).toSorted()).toEqual(Object.keys(second).toSorted());
  });

  describe("agents.bridge.availability", () => {
    it("returns all three providers on an empty params object", async () => {
      const { deps } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        {},
      );
      expect(result.ok).toBe(true);
      const payload = result.payload as { providers: readonly { provider: string }[] };
      expect(payload.providers.map(({ provider }) => provider).toSorted()).toEqual(
        [...ALL_PROVIDERS].toSorted(),
      );
    });

    it("returns all three providers when no params are given", async () => {
      const { deps } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        undefined,
      );
      expect(result.ok).toBe(true);
      expect((result.payload as { providers: readonly unknown[] }).providers).toHaveLength(3);
    });

    it("returns all three providers when provider is undefined", async () => {
      const { deps } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { provider: undefined },
      );
      expect(result.ok).toBe(true);
      expect((result.payload as { providers: readonly unknown[] }).providers).toHaveLength(3);
    });

    it("reports the ready status for an installed, logged-in provider", async () => {
      const { deps } = fakeDeps({ loggedIn: true });
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { provider: "claude" },
      );
      expect(result.ok).toBe(true);
      const payload = result.payload as {
        provider: { status: string; installed: boolean; loggedIn: boolean | null };
        providers: readonly unknown[];
      };
      expect(payload.provider.status).toBe("ready");
      expect(payload.provider.installed).toBe(true);
      expect(payload.provider.loggedIn).toBe(true);
      expect(payload.providers).toHaveLength(1);
    });

    it("reports the not_installed status and Chinese install guidance", async () => {
      const { deps } = fakeDeps({ installed: false });
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { provider: "codex" },
      );
      expect(result.ok).toBe(true);
      const report = (result.payload as { provider: Record<string, unknown> }).provider;
      expect(report.status).toBe("not_installed");
      expect(report.installed).toBe(false);
      expect(String(report.installGuidanceZh)).toContain("安装");
    });

    it("reports the not_logged_in status and Chinese login guidance", async () => {
      const { deps } = fakeDeps({ loggedIn: false });
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { provider: "antigravity" },
      );
      expect(result.ok).toBe(true);
      const report = (result.payload as { provider: Record<string, unknown> }).provider;
      expect(report.status).toBe("not_logged_in");
      expect(report.loggedIn).toBe(false);
      expect(String(report.loginGuidanceZh)).toContain("登录");
    });

    it("reports the unknown status without echoing unexpected output", async () => {
      const { deps } = fakeDeps({ loggedIn: null, exitCode: 2 });
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { provider: "claude" },
      );
      expect(result.ok).toBe(true);
      const report = (result.payload as { provider: Record<string, unknown> }).provider;
      expect(report.status).toBe("unknown");
      expect(report.loggedIn).toBeNull();
      expect(JSON.stringify(result.payload)).not.toContain("unexpected state");
    });

    it("returns the same report in provider and providers for a single query", async () => {
      const { deps } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { provider: "codex" },
      );
      const payload = result.payload as {
        provider: unknown;
        providers: readonly unknown[];
      };
      expect(payload.providers).toEqual([payload.provider]);
      expect(JSON.stringify(result.payload)).toContain("用你自己的订阅");
    });

    it("supports all three single-provider names", async () => {
      for (const provider of ALL_PROVIDERS) {
        const { deps } = fakeDeps();
        const result = await call(
          createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
          { provider },
        );
        expect(result.ok).toBe(true);
        expect((result.payload as { provider: { provider: string } }).provider.provider).toBe(
          provider,
        );
      }
    });
  });

  describe("agents.bridge.catalog", () => {
    it("returns three items by default", async () => {
      const { deps } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.catalog"],
        {},
      );
      expect(result.ok).toBe(true);
      const items = (result.payload as { items: readonly unknown[] }).items;
      expect(items).toHaveLength(3);
    });

    it("returns exactly one item for a single provider", async () => {
      const { deps } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.catalog"],
        { provider: "codex" },
      );
      expect(result.ok).toBe(true);
      const items = (result.payload as { items: readonly { provider: string }[] }).items;
      expect(items).toHaveLength(1);
      expect(items[0]?.provider).toBe("codex");
    });

    it("every item carries the subscription badge and Chinese guidance", async () => {
      const { deps } = fakeDeps({ loggedIn: false });
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.catalog"],
        {},
      );
      const items = (
        result.payload as {
          items: readonly { subscriptionBadgeZh: string; guidanceZh: string | null }[];
        }
      ).items;
      for (const item of items) {
        expect(item.subscriptionBadgeZh).toBe("用你自己的订阅");
        expect(item.guidanceZh).toBeTypeOf("string");
        expect(item.guidanceZh ?? "").toMatch(/[一-龥]/);
      }
    });

    it("maps readiness into the available flag", async () => {
      const ready = await call(
        createAgentsBridgeAvailabilityHandlers(fakeDeps({ loggedIn: true }).deps)[
          "agents.bridge.catalog"
        ],
        { provider: "claude" },
      );
      const notReady = await call(
        createAgentsBridgeAvailabilityHandlers(fakeDeps({ loggedIn: false }).deps)[
          "agents.bridge.catalog"
        ],
        { provider: "claude" },
      );
      const itemOf = (result: CallResult) =>
        (result.payload as { items: readonly { available: boolean; id: string }[] }).items[0];
      expect(itemOf(ready)?.available).toBe(true);
      expect(itemOf(ready)?.id).toBe("external:claude");
      expect(itemOf(notReady)?.available).toBe(false);
    });

    it("keeps the badge when a provider is not installed", async () => {
      const { deps } = fakeDeps({ installed: false });
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.catalog"],
        { provider: "antigravity" },
      );
      const item = (
        result.payload as {
          items: readonly { subscriptionBadgeZh: string; guidanceZh: string | null }[];
        }
      ).items[0];
      expect(item?.subscriptionBadgeZh).toBe("用你自己的订阅");
      expect(item?.guidanceZh ?? "").toContain("安装");
    });
  });

  describe("invalid parameters", () => {
    const invalidProviders = [
      ["unknown provider", "bogus"],
      ["empty provider", ""],
      ["blank provider", "   "],
      ["numeric provider", 42],
      ["object provider", {}],
      ["array provider", []],
    ] as const;

    for (const [label, provider] of invalidProviders) {
      for (const method of ["agents.bridge.availability", "agents.bridge.catalog"] as const) {
        it(`${method} rejects ${label} with INVALID_REQUEST`, async () => {
          const { deps } = fakeDeps();
          const result = await call(createAgentsBridgeAvailabilityHandlers(deps)[method], {
            provider,
          });
          expect(result.ok).toBe(false);
          expect(result.payload).toBeUndefined();
          expect(respondCodes([result])).toEqual([ErrorCodes.INVALID_REQUEST]);
        });
      }
    }

    const invalidTimeouts = [
      ["negative", -1],
      ["zero", 0],
      ["NaN", Number.NaN],
      ["Infinity", Number.POSITIVE_INFINITY],
      ["fractional", 1.5],
      ["string", "1000"],
    ] as const;

    for (const [label, timeoutMs] of invalidTimeouts) {
      for (const method of ["agents.bridge.availability", "agents.bridge.catalog"] as const) {
        it(`${method} rejects ${label} timeoutMs with INVALID_REQUEST`, async () => {
          const { deps } = fakeDeps();
          const result = await call(createAgentsBridgeAvailabilityHandlers(deps)[method], {
            timeoutMs,
          });
          expect(result.ok).toBe(false);
          expect(result.payload).toBeUndefined();
          expect(respondCodes([result])).toEqual([ErrorCodes.INVALID_REQUEST]);
        });
      }
    }
  });

  describe("dependency handling", () => {
    it("passes timeoutMs through to every execCommand call", async () => {
      const { deps, calls } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { timeoutMs: 1234 },
      );
      expect(result.ok).toBe(true);
      expect(calls.length).toBeGreaterThan(0);
      for (const entry of calls) {
        expect(entry.options.timeoutMs).toBe(1234);
      }
    });

    it("does not mutate the injected default deps when timeoutMs is provided", async () => {
      const { deps } = fakeDeps();
      expect("timeoutMs" in deps).toBe(false);
      await call(createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"], {
        timeoutMs: 4321,
      });
      expect("timeoutMs" in deps).toBe(false);
      await call(createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"], {});
      expect("timeoutMs" in deps).toBe(false);
    });

    it("calls a getter deps function lazily on every method invocation", async () => {
      const first = fakeDeps({ loggedIn: true });
      const second = fakeDeps({ loggedIn: false });
      const getter = vi.fn().mockReturnValueOnce(first.deps).mockReturnValueOnce(second.deps);
      const handlers = createAgentsBridgeAvailabilityHandlers(getter);
      const before = await call(handlers["agents.bridge.availability"], { provider: "claude" });
      const after = await call(handlers["agents.bridge.availability"], { provider: "claude" });
      expect(getter).toHaveBeenCalledTimes(2);
      expect((before.payload as { provider: { status: string } }).provider.status).toBe("ready");
      expect((after.payload as { provider: { status: string } }).provider.status).toBe(
        "not_logged_in",
      );
    });

    it("a throwing single-provider probe does not affect the other providers", async () => {
      const base = fakeDeps();
      const deps = {
        ...base.deps,
        resolveBinary: async (binaryName: string) => {
          if (binaryName === "codex") {
            throw new Error("probe failed");
          }
          return base.deps.resolveBinary(binaryName);
        },
      };
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        {},
      );
      expect(result.ok).toBe(true);
      const providers = (
        result.payload as {
          providers: readonly { provider: string; status: string }[];
        }
      ).providers;
      expect(providers.map(({ provider }) => provider).toSorted()).toEqual(
        [...ALL_PROVIDERS].toSorted(),
      );
      const codex = providers.find(({ provider }) => provider === "codex");
      expect(codex?.status).toBe("not_installed");
      expect(providers.filter(({ status }) => status === "ready")).toHaveLength(2);
    });

    it("answers INVALID_REQUEST when the deps getter throws", async () => {
      const handlers = createAgentsBridgeAvailabilityHandlers(() => {
        throw new Error("deps unavailable");
      });
      const result = await call(handlers["agents.bridge.availability"], {});
      expect(result.ok).toBe(false);
      expect(respondCodes([result])).toEqual([ErrorCodes.INVALID_REQUEST]);
    });
  });

  describe("security red lines", () => {
    const SECRETS = [
      "sk-ant-api03-SUPERSECRETTOKEN123456789",
      "ghp_SUPERSECRETAPIKEY1234567890",
      "Authorization: Bearer SUPERSECRETBEARER123",
    ] as const;

    it("never leaks simulated token/key stdout or stderr into any RPC payload", async () => {
      const base = fakeDeps();
      const deps = {
        ...base.deps,
        execCommand: async (
          _binaryPath: string,
          _args: readonly string[],
          _options: { timeoutMs: number },
        ) => ({
          exitCode: 1,
          stdout: `claude code 1.2.3\n${SECRETS[0]}\n${SECRETS[2]}`,
          stderr: `${SECRETS[1]}\nnot logged in`,
        }),
      };
      for (const [method, params] of [
        ["agents.bridge.availability", {}],
        ["agents.bridge.availability", { provider: "claude" }],
        ["agents.bridge.catalog", {}],
        ["agents.bridge.catalog", { provider: "claude" }],
      ] as const) {
        const result = await call(createAgentsBridgeAvailabilityHandlers(deps)[method], params);
        expect(result.ok).toBe(true);
        const serialized = JSON.stringify({ payload: result.payload, error: result.error });
        for (const secret of SECRETS) {
          expect(serialized).not.toContain(secret);
        }
        expect(serialized).not.toContain("SUPERSECRET");
      }
    });

    it("does not include raw stdout or stderr keys in any sanitized report", async () => {
      const { deps } = fakeDeps();
      const result = await call(
        createAgentsBridgeAvailabilityHandlers(deps)["agents.bridge.availability"],
        { provider: "claude" },
      );
      const serialized = JSON.stringify(result.payload);
      expect(serialized).not.toContain("stdout");
      expect(serialized).not.toContain("stderr");
    });

    it("module source contains no node:fs import and no forbidden UI markers", async () => {
      const source = await readFile(
        new URL("./agents-bridge-availability.ts", import.meta.url),
        "utf8",
      );
      expect(source).not.toContain('node:fs"');
      expect(source).not.toContain("'node:fs'");
      expect(source).not.toContain("window.__");
      expect(source).not.toContain("globalThis.__");
      expect(source).not.toContain("!important");
      expect(source).not.toContain("T3");
      expect(source).not.toContain("t3code");
    });
  });
});

describe("gateway catalog and scope boundary", () => {
  it("registers availability and catalog RPCs with operator.read scope", () => {
    const methods = listGatewayMethods();
    for (const name of ["agents.bridge.availability", "agents.bridge.catalog"] as const) {
      expect(CORE_GATEWAY_METHOD_SPECS.some((spec) => spec.name === name)).toBe(true);
      expect(methods).toContain(name);
      expect(resolveCoreOperatorGatewayMethodScope(name)).toBe("operator.read");
      expect(typeof coreGatewayHandlers[name]).toBe("function");
    }
  });
});
