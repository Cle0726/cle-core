/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import type { MetreBoardSnapshotView } from "../../controllers/board-controller.js";
import { projectLiveEnsembleBoardModel } from "./board-projection.js";
import { MetreEnsembleBoard, type EnsembleVoiceView } from "./metre-ensemble-board.js";

const local: EnsembleVoiceView = Object.freeze({
  threadId: "local",
  parentThreadId: null,
  title: "校对总谱",
  external: false,
  provider: " ",
  mark: "run",
  endedAt: null,
});

function board(provider: string | null) {
  const external = Object.freeze({ ...local, threadId: "external", external: true, provider });
  const voices = Object.freeze([local, external]);
  return Object.freeze({ voices, pendingCount: 0, loading: false, stale: false, elapsedLabel: "3 分钟" });
}

function snapshot(voices: readonly EnsembleVoiceView[]): MetreBoardSnapshotView {
  const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 };
  return {
    voices: voices.map((voice) => ({
      ...voice,
      model: null,
      status: "running",
      doing: true,
      startedAt: 1,
      requestAt: null,
      usage,
    })),
    generatedAt: 2,
    plan: [],
    pending: [],
    changes: [],
    measures: [],
    errors: [],
    usage,
    rawCount: voices.length,
    lastSequence: 2,
  };
}

describe.each(["board", "snapshot"])("external badges from a %s", (kind) => {
  it.each(["", " \t ", "　"])("keeps a same-name external voice identifiable for provider %j", async (provider) => {
    const model = board(provider);
    const source = kind === "board" ? model : snapshot(model.voices);
    const projected = projectLiveEnsembleBoardModel(source);
    const el = new MetreEnsembleBoard();
    el.model = projected;
    el.useLiveDetails = true;
    document.body.append(el);
    try {
      await el.updateComplete;
      const rows = el.shadowRoot!.querySelectorAll('[role="option"]');
      expect(rows).toHaveLength(2);
      expect(rows[0]!.querySelector(".badge-external")).toBeNull();
      expect(rows[1]!.querySelector(".badge-external")?.textContent).toBe("外部引擎");
      expect(projected.voices).toEqual([local, { ...model.voices[1], provider: null }]);
      expect(source.voices[1]!.provider).toBe(provider);
      if (kind === "board") {
        expect(projected.voices[0]).toBe(local);
        expect(projected.elapsedLabel).toBe(model.elapsedLabel);
      }
    } finally {
      el.remove();
    }
  });

  it.each([null, "  示例引擎  "])("preserves provider %j and reuses valid boards", (provider) => {
    const model = board(provider);
    const source = kind === "board" ? model : snapshot(model.voices);
    const projected = projectLiveEnsembleBoardModel(source);
    expect(projected.voices).toEqual(model.voices);
    if (kind === "board") {
      expect(projected).toBe(model);
    }
  });
});

it.each(["board", "snapshot"])("counts a settled run as completed in the %s view", async (kind) => {
  const voice = Object.freeze({ ...local, endedAt: 2 });
  const source = kind === "board" ? { ...board(null), voices: [voice] } : snapshot([voice]);
  const el = new MetreEnsembleBoard();
  el.model = projectLiveEnsembleBoardModel(source);
  el.useLiveDetails = true;
  document.body.append(el);
  try {
    await el.updateComplete;
    const text = (selector: string) => el.shadowRoot!.querySelector(selector)?.textContent?.trim();
    expect(text(".status-label")).toBe("已完成");
    expect(text(".stat-cell--running .stat-value")).toBe("0 / —");
    expect(text(".stat-cell--done .stat-value")).toBe("1 · 0");
    expect(source.voices[0]?.mark).toBe("run");
  } finally {
    el.remove();
  }
});
