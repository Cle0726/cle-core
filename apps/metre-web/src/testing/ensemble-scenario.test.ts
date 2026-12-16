/* @vitest-environment jsdom */
import { render } from "lit";
import { describe, expect, it } from "vitest";
import { FocusManager } from "../a11y/focus-manager.js";
import { renderScenario } from "../components/metre-app-scenario.js";
import { buildScenarioAppSnapshot } from "./scenario-app-model.js";
import { loadScenarioFixture } from "./scenario-loader.js";

// Exercise the screenshot table itself, without mounting the application shell.
function readTable(overrides: Record<string, unknown> = {}) {
  const loaded = loadScenarioFixture("mw-ensemble-all");
  const { fixture } = loaded;
  const snapshot = buildScenarioAppSnapshot({
    ...loaded,
    fixture: { ...fixture, content: { ...fixture.content, ...overrides } },
  });
  const root = document.createElement("div");
  render(renderScenario(snapshot, new FocusManager(), { catStatus: "idle", guideText: "" }, "dock"), root);
  const rows = root.querySelectorAll<HTMLTableRowElement>('[data-testid="ensemble-board"] tr');
  return Array.from(rows, (row) => Array.from(row.cells, (cell) => cell.textContent?.trim()));
}

describe("mw-ensemble-all usage column", () => {
  it("keeps all 16 default rows and their original labels", () => {
    const [heading, ...rows] = readTable();
    expect(heading).toEqual(["会话", "状态", "用量"]);
    expect(rows).toHaveLength(16);
    expect(rows[0]).toEqual(["会话 1", "运行中", "120 词元"]);
    expect(rows.at(-1)).toEqual(["会话 16", "运行中", "1920 词元"]);
  });

  it("keeps non-linear usage, including zero, attached to each reordered session", () => {
    const rows = Array.from({ length: 16 }, (_, i) => ({
      id: `session-${i}`,
      sessionLabelZh: `会话 ${i}`,
      statusZh: "已完成",
      usageLabelZh: `${i * i} 词元`,
      atMs: i,
    })).toReversed();
    expect(readTable({ rows }).slice(1)).toEqual(
      rows.map((row) => [row.sessionLabelZh, row.statusZh, row.usageLabelZh]),
    );
  });

  it("does not append a cell when the usage column is omitted", () => {
    const [heading, ...rows] = readTable({ columnsZh: ["会话", "状态"] });
    expect(heading).toEqual(["会话", "状态"]);
    expect(rows).toHaveLength(16);
    for (const row of rows) {
      expect(row).toHaveLength(2);
    }
  });
});
