import { describe, expect, it } from "vitest";
import {
  createEngineMenuState,
  describeUnavailable,
  findEngine,
  isEngineRunning,
  selectEngine,
  selectModel,
  type EngineDescriptor,
} from "./engine-menu-state.js";

function engine(partial: Partial<EngineDescriptor> & { id: string }): EngineDescriptor {
  return {
    label: partial.id,
    kind: "built-in",
    available: true,
    models: [],
    ...partial,
  };
}

describe("createEngineMenuState", () => {
  it("starts with no engine or model selected by default", () => {
    const state = createEngineMenuState([engine({ id: "built-in" })]);
    expect(state.selectedEngineId).toBeNull();
    expect(state.selectedModelId).toBeNull();
    expect(state.engines).toHaveLength(1);
  });
});

describe("findEngine", () => {
  it("returns the engine with the matching id", () => {
    const state = createEngineMenuState([engine({ id: "built-in" }), engine({ id: "codex" })]);
    expect(findEngine(state, "codex")?.id).toBe("codex");
  });

  it("returns null when no engine matches", () => {
    const state = createEngineMenuState([engine({ id: "built-in" })]);
    expect(findEngine(state, "missing")).toBeNull();
  });
});

describe("isEngineRunning", () => {
  it("is false when runningSessionCount is absent or zero", () => {
    expect(isEngineRunning(engine({ id: "built-in" }))).toBe(false);
    expect(isEngineRunning(engine({ id: "built-in", runningSessionCount: 0 }))).toBe(false);
  });

  it("is true when runningSessionCount is positive", () => {
    expect(isEngineRunning(engine({ id: "built-in", runningSessionCount: 2 }))).toBe(true);
  });
});

describe("describeUnavailable", () => {
  it("returns null for an available engine", () => {
    expect(describeUnavailable(engine({ id: "built-in", available: true }))).toBeNull();
  });

  it("returns a Chinese hint naming the engine for an unavailable engine", () => {
    const hint = describeUnavailable(
      engine({ id: "codex", label: "Codex", available: false }),
    );
    expect(hint).not.toBeNull();
    expect(hint).toContain("Codex");
    expect(hint).toMatch(/[一-鿿]/);
  });
});

it("uses the supplied availability guidance", () => {
  expect(describeUnavailable(engine({ id: "external", available: false, unavailableHint: "\u8bf7\u5148\u767b\u5f55" }))).toBe("\u8bf7\u5148\u767b\u5f55");
});

describe("selectEngine", () => {
  it("selects an available engine and defaults to its first model", () => {
    const state = createEngineMenuState([
      engine({ id: "built-in", models: [{ id: "fast", label: "快" }, { id: "smart", label: "智能" }] }),
    ]);
    const next = selectEngine(state, "built-in");
    expect(next.selectedEngineId).toBe("built-in");
    expect(next.selectedModelId).toBe("fast");
  });

  it("rejects an unavailable engine and leaves state unchanged", () => {
    const state = createEngineMenuState([engine({ id: "codex", available: false })]);
    const next = selectEngine(state, "codex");
    expect(next).toBe(state);
  });

  it("rejects an unknown engine id and leaves state unchanged", () => {
    const state = createEngineMenuState([engine({ id: "built-in" })]);
    const next = selectEngine(state, "missing");
    expect(next).toBe(state);
  });

  it("is a no-op when selecting the already-selected engine", () => {
    const state = selectEngine(
      createEngineMenuState([engine({ id: "built-in", models: [{ id: "fast", label: "快" }] })]),
      "built-in",
    );
    const next = selectEngine(state, "built-in");
    expect(next).toBe(state);
  });

  it("keeps the current model when switching engines if the new engine offers the same model id", () => {
    const state = selectEngine(
      createEngineMenuState([
        engine({ id: "built-in", models: [{ id: "shared", label: "A" }] }),
        engine({ id: "codex", models: [{ id: "shared", label: "B" }] }),
      ]),
      "built-in",
    );
    const next = selectEngine(state, "codex");
    expect(next.selectedEngineId).toBe("codex");
    expect(next.selectedModelId).toBe("shared");
  });

  it("falls back to the new engine's first model when the old model id does not carry over", () => {
    const state = selectEngine(
      createEngineMenuState([
        engine({ id: "built-in", models: [{ id: "fast", label: "A" }] }),
        engine({ id: "codex", models: [{ id: "deep", label: "B" }] }),
      ]),
      "built-in",
    );
    const next = selectEngine(state, "codex");
    expect(next.selectedModelId).toBe("deep");
  });

  it("selects null model when the new engine has no models at all", () => {
    const state = selectEngine(
      createEngineMenuState([
        engine({ id: "built-in", models: [{ id: "fast", label: "A" }] }),
        engine({ id: "codex", models: [] }),
      ]),
      "built-in",
    );
    const next = selectEngine(state, "codex");
    expect(next.selectedModelId).toBeNull();
  });
});

describe("selectModel", () => {
  it("selects a model belonging to the currently selected engine", () => {
    const state = selectEngine(
      createEngineMenuState([
        engine({
          id: "built-in",
          models: [{ id: "fast", label: "快" }, { id: "smart", label: "智能" }],
        }),
      ]),
      "built-in",
    );
    const next = selectModel(state, "smart");
    expect(next.selectedModelId).toBe("smart");
  });

  it("rejects cached models while the selected engine is unavailable and allows them on recovery", () => {
    const adapter = engine({
      id: "external",
      kind: "external-adapter",
      models: [{ id: "fast", label: "快" }, { id: "smart", label: "智能" }],
    });
    const selected = selectEngine(createEngineMenuState([adapter]), adapter.id);
    const offline = { ...selected, engines: [{ ...adapter, available: false }] };
    expect(selectModel(offline, "smart")).toBe(offline);
    expect(offline.selectedModelId).toBe("fast");
    const recovered = { ...offline, engines: [adapter] };
    expect(selectModel(recovered, "smart").selectedModelId).toBe("smart");
  });

  it("is a no-op when no engine is selected", () => {
    const state = createEngineMenuState([
      engine({ id: "built-in", models: [{ id: "fast", label: "A" }] }),
    ]);
    const next = selectModel(state, "fast");
    expect(next).toBe(state);
  });

  it("rejects a model id that does not belong to the selected engine", () => {
    const state = selectEngine(
      createEngineMenuState([
        engine({ id: "built-in", models: [{ id: "fast", label: "A" }] }),
        engine({ id: "codex", models: [{ id: "deep", label: "B" }] }),
      ]),
      "built-in",
    );
    const next = selectModel(state, "deep");
    expect(next).toBe(state);
  });

  it("is a no-op when selecting the already-selected model", () => {
    const state = selectEngine(
      createEngineMenuState([
        engine({ id: "built-in", models: [{ id: "fast", label: "A" }] }),
      ]),
      "built-in",
    );
    const next = selectModel(state, "fast");
    expect(next).toBe(state);
  });
});
