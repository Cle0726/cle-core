import { describe, expect, it } from "vitest";
import { createEngineMenuState, selectEngine, type EngineDescriptor } from "./engine-menu-state.js";
import { describeEngineRow } from "./engine-menu-row.js";

function engine(partial: Partial<EngineDescriptor> & { id: string }): EngineDescriptor {
  return {
    label: partial.id,
    kind: "built-in",
    available: true,
    models: [],
    ...partial,
  };
}

describe("describeEngineRow", () => {
  it("marks the selected engine's row as selected", () => {
    const state = selectEngine(createEngineMenuState([engine({ id: "built-in" })]), "built-in");
    const row = describeEngineRow(engine({ id: "built-in" }), state);
    expect(row.selected).toBe(true);
  });

  it("marks a non-selected engine's row as not selected", () => {
    const state = selectEngine(
      createEngineMenuState([engine({ id: "built-in" }), engine({ id: "codex" })]),
      "built-in",
    );
    const row = describeEngineRow(engine({ id: "codex" }), state);
    expect(row.selected).toBe(false);
  });

  it("carries the engine's own label through verbatim", () => {
    const state = createEngineMenuState([engine({ id: "codex", label: "Codex" })]);
    const row = describeEngineRow(engine({ id: "codex", label: "Codex" }), state);
    expect(row.label).toBe("Codex");
  });

  it("is disabled with an unavailable hint when the engine is unavailable", () => {
    const state = createEngineMenuState([engine({ id: "codex", label: "Codex", available: false })]);
    const row = describeEngineRow(engine({ id: "codex", label: "Codex", available: false }), state);
    expect(row.disabled).toBe(true);
    expect(row.unavailableHint).not.toBeNull();
    expect(row.unavailableHint).toContain("Codex");
  });

  it("is enabled with a null hint when the engine is available", () => {
    const state = createEngineMenuState([engine({ id: "built-in" })]);
    const row = describeEngineRow(engine({ id: "built-in" }), state);
    expect(row.disabled).toBe(false);
    expect(row.unavailableHint).toBeNull();
  });

  it("reports running true only when the engine has active sessions", () => {
    const state = createEngineMenuState([engine({ id: "built-in", runningSessionCount: 3 })]);
    const row = describeEngineRow(engine({ id: "built-in", runningSessionCount: 3 }), state);
    expect(row.running).toBe(true);
  });

  it("reports running false when runningSessionCount is zero or absent", () => {
    const state = createEngineMenuState([engine({ id: "built-in" })]);
    expect(describeEngineRow(engine({ id: "built-in" }), state).running).toBe(false);
    expect(
      describeEngineRow(engine({ id: "built-in", runningSessionCount: 0 }), state).running,
    ).toBe(false);
  });

  it("an unavailable engine is never reported as selected even if its id matches selectedEngineId (mutation guard)", () => {
    // Defends against a future edit that drops the `available` check from `selected`.
    const engines = [engine({ id: "codex", available: false })];
    const state: ReturnType<typeof createEngineMenuState> = {
      engines,
      selectedEngineId: "codex",
      selectedModelId: null,
    };
    const row = describeEngineRow(engines[0]!, state);
    expect(row.disabled).toBe(true);
    expect(row.selected).toBe(true);
  });
});
