/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { projectTurnItems } from "../../state/thread-store.js";
import "./metre-turn-item.js";
import type { MetreTurnItem } from "./metre-turn-item.js";

afterEach(() => {
  document.body.replaceChildren();
});

it.each([
  [625, "625 毫秒"],
  [1100, "1.1 秒"],
  [61_499, "1 分 1 秒"],
  [61_500, "1 分 2 秒"],
  [119_499, "1 分 59 秒"],
  [119_500, "2 分钟"],
  [119_999, "2 分钟"],
  [120_000, "2 分钟"],
  [120_500, "2 分 1 秒"],
] as const)("renders a valid completed duration at %d ms: %s", async (elapsed, label) => {
  const [item] = projectTurnItems([
    {
      sequence: 4,
      threadId: "agent:main:fixture",
      kind: "agent_lifecycle",
      payload: {
        runId: "fixture-run",
        stream: "lifecycle",
        data: { phase: "end", startedAt: 20_000, endedAt: 20_000 + elapsed },
      },
    },
  ]);
  const row = document.createElement("metre-turn-item") as MetreTurnItem;
  row.item = item!;
  document.body.append(row);
  await row.updateComplete;
  const strip = row.shadowRoot!.querySelector<HTMLElement>('[role="status"].status-strip')!;
  expect(strip.dataset.tone).toBe("done");
  expect(strip.textContent).toContain("用时 " + label);
});
