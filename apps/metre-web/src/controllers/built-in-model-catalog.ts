// Built-in engine model catalog for the engine menu (K8-3 L5, front-end prep).
//
// Pure helpers only -- no DOM, no gateway access. They turn the gateway's
// `models.list` result into the built-in engine's model list inside
// `EngineMenuState`, and turn the menu selection back into the one-turn
// `model` that `chat.send` accepts (cle-core#469). The live shell wires these
// in with a few lines once the W5 composer wiring (#428) has landed, so this
// file deliberately touches neither main.ts nor metre-app.ts.
//
// Model ids are emitted as `provider/model` so the gateway's
// resolveModelRefFromString never has to guess the provider; the gateway
// still enforces `agents.defaults.models`, so nothing here is a security
// boundary -- it only keeps the menu honest about what it can offer.

import type { EngineMenuState, EngineModelOption } from "../components/engine-menu/engine-menu-state.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readNonEmptyString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Projects a `models.list` result (`{ models: [{ id, name, provider, alias?,
 * available? }] }`) onto built-in engine menu options. Entries the gateway
 * marks `available: false`, entries missing an id or provider, and duplicate
 * `provider/model` keys are dropped; order is preserved. Never throws -- any
 * unrecognized shape yields an empty list, which keeps the menu's model picker
 * hidden exactly as it is today.
 */
export function projectBuiltInModels(result: unknown): EngineModelOption[] {
  if (!isRecord(result) || !Array.isArray(result.models)) {
    return [];
  }
  const seen = new Set<string>();
  const options: EngineModelOption[] = [];
  for (const entry of result.models) {
    if (!isRecord(entry) || entry.available === false) {
      continue;
    }
    const provider = readNonEmptyString(entry, "provider");
    const modelId = readNonEmptyString(entry, "id");
    if (!provider || !modelId) {
      continue;
    }
    const id = `${provider}/${modelId}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const label = readNonEmptyString(entry, "alias") ?? readNonEmptyString(entry, "name") ?? modelId;
    options.push({ id, label });
  }
  return options;
}

/**
 * Returns `state` with the built-in engine's model list replaced by `models`.
 * A selected built-in model that is no longer offered is cleared to null so the
 * next send falls back to the gateway's own default instead of a stale pick.
 * Returns the input reference unchanged when there is no built-in engine.
 */
export function withBuiltInModels(
  state: EngineMenuState,
  models: readonly EngineModelOption[],
): EngineMenuState {
  const builtInIndex = state.engines.findIndex((engine) => engine.kind === "built-in");
  if (builtInIndex < 0) {
    return state;
  }
  const builtIn = state.engines[builtInIndex]!;
  const engines = state.engines.slice();
  engines[builtInIndex] = { ...builtIn, models: [...models] };
  const builtInSelected = state.selectedEngineId === builtIn.id;
  const selectionStillOffered =
    state.selectedModelId !== null && models.some((model) => model.id === state.selectedModelId);
  return {
    ...state,
    engines,
    selectedModelId: builtInSelected && !selectionStillOffered ? null : state.selectedModelId,
  };
}

/**
 * The one-turn `model` to put on `chat.send`, or undefined to let the gateway
 * pick. Only a model that belongs to the currently selected built-in engine
 * counts; an external-adapter selection travels over `agents.bridge.sendTurn`
 * instead and must never leak into `chat.send`.
 */
export function resolveBuiltInTurnModel(state: EngineMenuState | null | undefined): string | undefined {
  if (!state || !state.selectedEngineId || !state.selectedModelId) {
    return undefined;
  }
  const engine = state.engines.find((candidate) => candidate.id === state.selectedEngineId);
  if (!engine || engine.kind !== "built-in") {
    return undefined;
  }
  return engine.models.some((model) => model.id === state.selectedModelId)
    ? state.selectedModelId
    : undefined;
}
