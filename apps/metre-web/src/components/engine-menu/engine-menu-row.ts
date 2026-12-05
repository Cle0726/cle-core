// Pure per-row projection for the engine list in the engine menu view. Keeps
// the Lit component (metre-engine-menu.ts) a thin renderer: all branching on
// selected/disabled/running/unavailable-hint lives here where it is cheap to
// unit test, instead of inline in a template.

import { describeUnavailable, isEngineRunning, type EngineDescriptor, type EngineMenuState } from "./engine-menu-state.js";

export interface EngineMenuRow {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly running: boolean;
  readonly unavailableHint: string | null;
}

export function describeEngineRow(engine: EngineDescriptor, state: EngineMenuState): EngineMenuRow {
  return {
    id: engine.id,
    label: engine.label,
    selected: state.selectedEngineId === engine.id,
    disabled: !engine.available,
    running: isEngineRunning(engine),
    unavailableHint: describeUnavailable(engine),
  };
}
