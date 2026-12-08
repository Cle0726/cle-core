// Pure engine-directory projection for the engine/model picker (K8-3, engine-menu).
// No DOM, no gateway access, no third-party brand names -- this module only knows
// about an abstract "engine" (built-in or external-adapter capable) with its model
// list, availability, and running-session marker. The gateway/adapter layer is
// responsible for turning real agents-bridge data into `EngineDescriptor[]`.

export type EngineKind = "built-in" | "external-adapter";

/**
 * Per-engine capability flags mirroring the backend's
 * `ExternalProviderCapabilities` (K8-3 W4, src/gateway/agents-bridge/provider-availability.ts).
 * Absent/null on an engine (e.g. the built-in engine) means "not sourced from an
 * external-adapter capability probe", not "all false" -- callers must not infer
 * anything from a missing value.
 */
export interface EngineCapabilities {
  readonly supportsEffort: boolean;
  readonly supportsInterject: boolean;
  readonly supportsModelSelection: boolean;
  readonly supportsApproval: boolean;
}

export interface EngineModelOption {
  readonly id: string;
  readonly label: string;
}

export interface EngineDescriptor {
  readonly id: string;
  readonly label: string;
  readonly kind: EngineKind;
  readonly available: boolean;
  readonly unavailableHint?: string;
  readonly models: readonly EngineModelOption[];
  /** Present only for an external-adapter engine sourced from a real capability probe. */
  readonly capabilities?: EngineCapabilities | null;
  readonly runningSessionCount?: number;
}

export interface EngineMenuState {
  readonly engines: readonly EngineDescriptor[];
  readonly selectedEngineId: string | null;
  readonly selectedModelId: string | null;
}

/** Builds the initial menu state: no engine or model selected until the user picks one. */
export function createEngineMenuState(engines: readonly EngineDescriptor[]): EngineMenuState {
  return {
    engines,
    selectedEngineId: null,
    selectedModelId: null,
  };
}

export function findEngine(state: EngineMenuState, engineId: string): EngineDescriptor | null {
  return state.engines.find((engine) => engine.id === engineId) ?? null;
}

/** True once the engine reports one or more sessions currently running against it. */
export function isEngineRunning(engine: EngineDescriptor): boolean {
  return (engine.runningSessionCount ?? 0) > 0;
}

/** Chinese hint naming the engine, or null when the engine is available. */
export function describeUnavailable(engine: EngineDescriptor): string | null {
  if (engine.available) {
    return null;
  }
  return engine.unavailableHint ?? `${engine.label} 当前不可用`;
}

/**
 * Selects an engine. Rejects unavailable or unknown engine ids by returning
 * the input state unchanged (same reference, so callers can cheaply detect
 * a no-op). Carries the current model id over to the new engine when that
 * engine also offers a model with the same id; otherwise defaults to the new
 * engine's first model, or null when it has none.
 */
export function selectEngine(state: EngineMenuState, engineId: string): EngineMenuState {
  if (state.selectedEngineId === engineId) {
    return state;
  }
  const engine = findEngine(state, engineId);
  if (!engine || !engine.available) {
    return state;
  }
  const carriedModel = engine.models.find((model) => model.id === state.selectedModelId);
  const nextModel = carriedModel ?? engine.models[0] ?? null;
  return {
    ...state,
    selectedEngineId: engine.id,
    selectedModelId: nextModel ? nextModel.id : null,
  };
}

/**
 * Selects a model belonging to the currently selected engine. Rejects when no
 * engine is selected, the model id does not belong to it, or it is already
 * selected -- returning the input state unchanged in each case.
 */
export function selectModel(state: EngineMenuState, modelId: string): EngineMenuState {
  if (state.selectedModelId === modelId) {
    return state;
  }
  const engine = state.selectedEngineId ? findEngine(state, state.selectedEngineId) : null;
  if (!engine) {
    return state;
  }
  const model = engine.models.find((candidate) => candidate.id === modelId);
  if (!model) {
    return state;
  }
  return { ...state, selectedModelId: model.id };
}
