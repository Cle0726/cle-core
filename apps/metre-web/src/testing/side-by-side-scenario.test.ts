/* @vitest-environment jsdom */
import { render } from "lit";
import { assert, expect, it } from "vitest";
import { FocusManager } from "../a11y/focus-manager.js";
import { renderScenario } from "../components/metre-app-scenario.js";
import { resolveScenarioFromQuery } from "./scenario-app-adapter.js";
import type { ScenarioAppSnapshot } from "./scenario-app-model.js";

function readColumns(snapshot: ScenarioAppSnapshot) {
  const root = document.createElement("div");
  const home = { catStatus: "idle", guideText: "" } as const;
  render(renderScenario(snapshot, new FocusManager(), home, "dock"), root);

  // Read the bound input only. Neither the comparison nor its controls need to mount.
  const cards = root.querySelectorAll("metre-compare");
  expect(cards).toHaveLength(1);
  const card = cards[0];
  assert(card && !card.isConnected);
  return card.model.sides.map(({ label, text, status }) => ({ label, text, status }));
}

it("mw-side-by-side passes the completed text to both columns", () => {
  const snapshot = resolveScenarioFromQuery("?scenario=mw-side-by-side");
  assert(snapshot?.compare);
  expect(readColumns(snapshot)).toEqual([
    { label: "方案一", text: "已完成", status: "complete" },
    { label: "方案二", text: "已完成", status: "complete" },
  ]);

  // The fixture supplies a single completion string shared by the two distinct columns.
  const compare = {
    ...snapshot.compare,
    leftColumnLabelZh: "甲组",
    rightColumnLabelZh: "乙组 · 2",
    completionStateZh: "两份回答均已完成",
  };
  expect(readColumns({ ...snapshot, compare })).toEqual([
    { label: "甲组", text: "两份回答均已完成", status: "complete" },
    { label: "乙组 · 2", text: "两份回答均已完成", status: "complete" },
  ]);
});
