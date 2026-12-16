/* @vitest-environment jsdom */
import { render } from "lit";
import { assert, expect, it } from "vitest";
import { FocusManager } from "../a11y/focus-manager.js";
import { renderScenario } from "../components/metre-app-scenario.js";
import { resolveScenarioFromQuery } from "./scenario-app-adapter.js";
import type { ScenarioAppSnapshot } from "./scenario-app-model.js";

async function readRecapLines(snapshot: ScenarioAppSnapshot) {
  const root = document.createElement("div");
  const home = { catStatus: "idle", guideText: "" } as const;
  render(renderScenario(snapshot, new FocusManager(), home, "dock"), root);

  // Mount only the display card. Inspect the stage input without connecting it.
  const stage = root.querySelector("metre-home-stage");
  const card = root.querySelector("metre-recap-bar");
  assert(stage && card && snapshot.recapBar);
  expect(stage.model.guideText).toBe("");
  if (snapshot.recapBar.emptyStateHintZh) {
    expect(root.textContent).not.toContain(snapshot.recapBar.emptyStateHintZh);
  }
  document.body.append(card);
  try {
    await card.updateComplete;
    assert(card.shadowRoot);
    return Array.from(card.shadowRoot.querySelectorAll(".line"), (line) => line.textContent);
  } finally {
    card.remove();
  }
}

it("mw-home-recap binds the summary before the full text without restoring the old guide", async () => {
  const snapshot = resolveScenarioFromQuery("?scenario=mw-home-recap");
  assert(snapshot?.recapBar);
  expect(await readRecapLines(snapshot)).toEqual([
    "本月回顾",
    "本月回顾：12 条会话、128 次工具调用",
  ]);

  const collapsedLabelZh = "十二月回顾";
  const expandedLabelZh = "十二月回顾：共 3 条会话";
  const recapBar = { ...snapshot.recapBar, collapsedLabelZh, expandedLabelZh };
  expect(await readRecapLines({ ...snapshot, recapBar })).toEqual([
    collapsedLabelZh,
    expandedLabelZh,
  ]);
});
