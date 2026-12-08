// apps/metre-web/src/components/permissions/perm-chips-wiring.ts
// live 壳挂 <metre-perm-chips> 时的纯接线：内置引擎走三档，外部引擎走按 maxRuntimeMode 封顶的四档。
import { ANTIGRAVITY_RUNTIME_POLICY, type RuntimePolicy } from "./perm-policy.js";

export const BUILT_IN_PERM_ENGINE_ID = "built-in";

export interface PermChipsWiringInputs {
  readonly selectedEngineId: string | null | undefined;
  /** 壳层整体是否禁用（守卫 / 锁定 / 未解锁）。 */
  readonly shellDisabled: boolean;
  /** safety 端口里的默认外部引擎封顶。 */
  readonly safetyRuntimePolicy: RuntimePolicy | null | undefined;
}

export interface PermChipsWiring {
  readonly disabled: boolean;
  /** null = 内置三档；非 null = 外部四档（已封顶）。 */
  readonly runtimePolicy: RuntimePolicy | null;
}

export function resolvePermChipsWiring(inputs: PermChipsWiringInputs): PermChipsWiring {
  const engineId = inputs.selectedEngineId ?? BUILT_IN_PERM_ENGINE_ID;
  if (engineId === BUILT_IN_PERM_ENGINE_ID) {
    return { disabled: inputs.shellDisabled, runtimePolicy: null };
  }
  const runtimePolicy = engineId === "antigravity" ? ANTIGRAVITY_RUNTIME_POLICY : (inputs.safetyRuntimePolicy ?? null);
  return { disabled: inputs.shellDisabled, runtimePolicy };
}
