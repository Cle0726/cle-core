import {
  ANTIGRAVITY_RUNTIME_POLICY,
  availableRuntimeModes,
  type ExecApprovalsGateway,
  type RuntimeModeId,
  type RuntimePolicy,
} from "./perm-policy.js";

export { ANTIGRAVITY_RUNTIME_POLICY };

export interface LivePermChipsWiringInput {
  readonly selectedEngineId?: string | null;
  readonly shellDisabled: boolean;
  readonly safetyRuntimePolicy?: RuntimePolicy | null;
  readonly selectedRuntimeMode?: RuntimeModeId | null;
  readonly execApprovalsGateway: ExecApprovalsGateway;
}

export interface LivePermChipsProps {
  readonly gateway: ExecApprovalsGateway | null;
  readonly runtimePolicy: RuntimePolicy | null;
  readonly runtimeMode: RuntimeModeId | null;
  readonly externalOnly: boolean;
  readonly disabled: boolean;
}

/**
 * Clamps a requested external-engine runtime mode to the tiers the policy allows.
 *
 * Falls back to the last (safest) allowed tier: `"approval-required"` when all four
 * tiers are allowed, or `"full-access"` for Antigravity.
 */
export function clampExternalRuntimeMode(
  policy: RuntimePolicy | null,
  requested: RuntimeModeId | null | undefined,
): RuntimeModeId | null {
  if (!policy) {
    return null;
  }

  const modes = availableRuntimeModes(policy);
  if (modes.length === 0) {
    return null;
  }

  if (requested && modes.some((mode) => mode.id === requested)) {
    return requested;
  }

  return modes[modes.length - 1]?.id ?? null;
}

function resolveExternalRuntimePolicy(
  engineId: string,
  safetyRuntimePolicy: RuntimePolicy | null | undefined,
): RuntimePolicy | null {
  return engineId === "antigravity" ? ANTIGRAVITY_RUNTIME_POLICY : (safetyRuntimePolicy ?? null);
}

/**
 * Resolves `<metre-perm-chips>` props for the live `MetreApp`.
 *
 * External engines never receive the built-in exec-approvals gateway: they do not
 * read built-in `exec.approvals`, so tier/allowlist writes there would be no-ops.
 */
export function resolveLivePermChipsProps(input: LivePermChipsWiringInput): LivePermChipsProps {
  const engineId = input.selectedEngineId?.trim() || "built-in";

  if (engineId === "built-in") {
    return {
      gateway: input.execApprovalsGateway,
      runtimePolicy: null,
      runtimeMode: null,
      externalOnly: false,
      disabled: input.shellDisabled,
    };
  }

  const runtimePolicy = resolveExternalRuntimePolicy(engineId, input.safetyRuntimePolicy);
  const runtimeMode = clampExternalRuntimeMode(runtimePolicy, input.selectedRuntimeMode);

  return {
    gateway: null,
    runtimePolicy,
    runtimeMode,
    externalOnly: true,
    disabled: input.shellDisabled || runtimePolicy === null,
  };
}

/**
 * Builds the runtime-mode policy forwarded to the gateway bridge for external engines.
 *
 * Returns `undefined` for the built-in engine or when no tier can be resolved.
 */
export function buildExternalBridgePolicy(input: {
  readonly selectedEngineId?: string | null;
  readonly safetyRuntimePolicy?: RuntimePolicy | null;
  readonly selectedRuntimeMode?: RuntimeModeId | null;
}): { readonly runtimeMode: RuntimeModeId; readonly maxRuntimeMode: RuntimeModeId } | undefined {
  const engineId = input.selectedEngineId?.trim() || "built-in";

  if (engineId === "built-in") {
    return undefined;
  }

  const runtimePolicy = resolveExternalRuntimePolicy(engineId, input.safetyRuntimePolicy);
  const runtimeMode = clampExternalRuntimeMode(runtimePolicy, input.selectedRuntimeMode);

  if (!runtimePolicy || !runtimeMode) {
    return undefined;
  }

  return { runtimeMode, maxRuntimeMode: runtimePolicy.maxRuntimeMode };
}
