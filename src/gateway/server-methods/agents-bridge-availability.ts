// K8-2: read-only gateway RPCs exposing the sanitized local availability of the
// three external coding agents, plus a model catalog for `pinkie_models` and
// Metre sub-sessions.
//
// All probing lives in ../agents-bridge/provider-availability.ts. This module
// only validates plain params, selects a probe, and shapes the response. It
// never touches the file system and never forwards raw command output: every
// value in the payload comes from the sanitized report types of that module.
import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import {
  PROBEABLE_EXTERNAL_PROVIDERS,
  probeAllExternalProviders,
  probeExternalProviderAvailability,
  toExternalProviderCatalogItem,
  type ExternalProviderAvailability,
  type ExternalProviderCatalogItem,
  type ProviderProbeDeps,
} from "../agents-bridge/provider-availability.js";
import type { GatewayRequestHandlers } from "./types.js";

type ProbeableProvider = (typeof PROBEABLE_EXTERNAL_PROVIDERS)[number];

interface ProbeParams {
  readonly provider?: ProbeableProvider;
  readonly timeoutMs?: number;
}

type ParsedParams =
  | { readonly ok: true; readonly params: ProbeParams }
  | { readonly ok: false; readonly error: ReturnType<typeof errorShape> };

const INVALID_PROVIDER_MESSAGE = "Invalid provider: expected claude, codex or antigravity.";
const INVALID_TIMEOUT_MESSAGE = "Invalid timeoutMs: expected a positive finite integer.";
const PROBE_FAILED_MESSAGE = "External provider availability probe failed; please retry.";

function invalidParams(message: string): ParsedParams {
  return { ok: false, error: errorShape(ErrorCodes.INVALID_REQUEST, message) };
}

function parseParams(params: unknown): ParsedParams {
  const record = params && typeof params === "object" ? (params as Record<string, unknown>) : {};

  const rawProvider = record.provider;
  let provider: ProbeableProvider | undefined;
  if (rawProvider !== undefined) {
    if (typeof rawProvider !== "string") {
      return invalidParams(INVALID_PROVIDER_MESSAGE);
    }
    const trimmed = rawProvider.trim();
    if (
      trimmed.length === 0 ||
      !(PROBEABLE_EXTERNAL_PROVIDERS as readonly string[]).includes(trimmed)
    ) {
      return invalidParams(INVALID_PROVIDER_MESSAGE);
    }
    provider = trimmed as ProbeableProvider;
  }

  const rawTimeoutMs = record.timeoutMs;
  let timeoutMs: number | undefined;
  if (rawTimeoutMs !== undefined) {
    if (
      typeof rawTimeoutMs !== "number" ||
      !Number.isSafeInteger(rawTimeoutMs) ||
      rawTimeoutMs <= 0
    ) {
      return invalidParams(INVALID_TIMEOUT_MESSAGE);
    }
    timeoutMs = rawTimeoutMs;
  }

  return { ok: true, params: { provider, timeoutMs } };
}

/**
 * Resolves injected dependencies at call time, then applies a per-request
 * timeout override to a fresh object so the caller's defaults stay untouched.
 */
function resolveDeps(
  depsOrGetter: ProviderProbeDeps | (() => ProviderProbeDeps) | undefined,
  timeoutMs: number | undefined,
): ProviderProbeDeps {
  const base = typeof depsOrGetter === "function" ? depsOrGetter() : (depsOrGetter ?? {});
  if (timeoutMs === undefined) {
    return base;
  }
  return { ...base, timeoutMs };
}

function failedProbe() {
  return errorShape(ErrorCodes.INVALID_REQUEST, PROBE_FAILED_MESSAGE);
}

async function collectReports(
  params: ProbeParams,
  deps: ProviderProbeDeps,
): Promise<readonly ExternalProviderAvailability[]> {
  if (params.provider === undefined) {
    return await probeAllExternalProviders(deps);
  }
  const report = await probeExternalProviderAvailability(params.provider, deps);
  return [report];
}

export function createAgentsBridgeAvailabilityHandlers(
  depsOrGetter?: ProviderProbeDeps | (() => ProviderProbeDeps),
): GatewayRequestHandlers {
  return {
    "agents.bridge.availability": async ({ params, respond }) => {
      const parsed = parseParams(params);
      if (!parsed.ok) {
        respond(false, undefined, parsed.error);
        return;
      }
      let deps: ProviderProbeDeps;
      try {
        deps = resolveDeps(depsOrGetter, parsed.params.timeoutMs);
      } catch {
        respond(false, undefined, failedProbe());
        return;
      }
      try {
        if (parsed.params.provider === undefined) {
          const providers = await probeAllExternalProviders(deps);
          respond(true, { providers });
          return;
        }
        const report = await probeExternalProviderAvailability(parsed.params.provider, deps);
        respond(true, { provider: report, providers: [report] });
      } catch {
        respond(false, undefined, failedProbe());
      }
    },

    "agents.bridge.catalog": async ({ params, respond }) => {
      const parsed = parseParams(params);
      if (!parsed.ok) {
        respond(false, undefined, parsed.error);
        return;
      }
      let deps: ProviderProbeDeps;
      try {
        deps = resolveDeps(depsOrGetter, parsed.params.timeoutMs);
      } catch {
        respond(false, undefined, failedProbe());
        return;
      }
      try {
        const reports = await collectReports(parsed.params, deps);
        const items: readonly ExternalProviderCatalogItem[] = reports.map((report) =>
          toExternalProviderCatalogItem(report),
        );
        respond(true, { items });
      } catch {
        respond(false, undefined, failedProbe());
      }
    },
  };
}

export const agentsBridgeAvailabilityHandlers: GatewayRequestHandlers =
  createAgentsBridgeAvailabilityHandlers();
