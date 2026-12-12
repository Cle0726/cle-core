/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { MetreDiffPanel } from "./metre-diff-panel.ts";
import type { MetreDiffTree } from "./metre-diff-tree.ts";
import type { MetreDiffView } from "./metre-diff-view.ts";

afterEach(() => document.body.replaceChildren());

function filePatch(name: string, length: number): string {
  const body = Array.from({ length }, (_, i) => `+${name} line ${i + 1}`).join("\n");
  return `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -0,0 +1,${length} @@\n${body}\n`;
}

it("opens a different file at its header without losing position when reselecting or refreshing the same file", async () => {
  const panel = new MetreDiffPanel();
  const first = filePatch("a.txt", 80);
  panel.diffText = first + filePatch("b.txt", 80);
  document.body.append(panel);
  await panel.updateComplete;
  const tree = panel.shadowRoot!.querySelector<MetreDiffTree>("metre-diff-tree")!;
  const view = panel.shadowRoot!.querySelector<MetreDiffView>("metre-diff-view")!;
  const pane = panel.shadowRoot!.querySelector<HTMLElement>(".view-pane")!;
  const settle = async () => {
    await panel.updateComplete;
    await Promise.all([tree.updateComplete, view.updateComplete]);
  };
  const choose = async (name: string) => {
    const row = tree.shadowRoot!.querySelector<HTMLButtonElement>(`button[title="${name}"]`)!;
    row.click();
    await settle();
    expect(view.file?.newPath).toBe(name);
  };
  await settle();
  pane.scrollTop = 480;
  await choose("a.txt");
  expect(pane.scrollTop).toBe(480);
  await choose("b.txt");
  expect(pane.scrollTop).toBe(0);
  pane.scrollTop = 320;
  panel.diffText = first + filePatch("b.txt", 81);
  await settle();
  expect(view.file?.newPath).toBe("b.txt");
  expect(pane.scrollTop).toBe(320);
  await choose("b.txt");
  expect(pane.scrollTop).toBe(320);
  await choose("a.txt");
  expect(pane.scrollTop).toBe(0);
});
