/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { MetreDiffPanel } from "./metre-diff-panel.ts";
import type { MetreDiffView } from "./metre-diff-view.ts";

afterEach(() => document.body.replaceChildren());

it("provides one named keyboard stop for scrolling the diff preview", async () => {
  const panel = new MetreDiffPanel();
  panel.diffText = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n";
  document.body.append(panel);
  await panel.updateComplete;

  const pane = panel.shadowRoot!.querySelector<HTMLElement>(".view-pane")!;
  expect(pane.getAttribute("role")).toBe("region");
  expect(pane.getAttribute("aria-label")).toBe("代码差异");
  expect(pane.tabIndex).toBe(0);
  expect(pane.querySelector("[tabindex='0']")).toBeNull();
  pane.focus();
  expect(panel.shadowRoot!.activeElement).toBe(pane);
});

it("keeps the entire old and new paths in a rename header", async () => {
  const oldPath = "old/" + "a".repeat(190) + ".ts";
  const newPath = "new/" + "b".repeat(190) + ".ts";
  const panel = new MetreDiffPanel();
  panel.diffText = `diff --git a/${oldPath} b/${newPath}\nrename from ${oldPath}\nrename to ${newPath}\n`;
  document.body.append(panel);
  await panel.updateComplete;
  const view = panel.shadowRoot!.querySelector<MetreDiffView>("metre-diff-view")!;
  await view.updateComplete;

  const paths = view.shadowRoot!.querySelector(".path-header");
  expect(paths?.firstElementChild?.textContent).toBe(oldPath);
  expect(paths?.lastElementChild?.textContent).toBe(newPath);
});

it("skips the preview in sequential keyboard navigation when no file is available", async () => {
  const panel = new MetreDiffPanel();
  document.body.append(panel);
  await panel.updateComplete;

  expect(panel.shadowRoot!.querySelector<HTMLElement>(".view-pane")?.tabIndex).toBe(-1);
});
