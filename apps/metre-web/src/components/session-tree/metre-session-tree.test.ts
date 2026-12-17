/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { buildSessionTree } from "../../state/session-tree-store.js";
import { MetreSessionTree } from "./metre-session-tree.ts";

afterEach(() => document.body.replaceChildren());

it("keeps a tab stop after the focused session disappears", async () => {
  const tree = new MetreSessionTree();
  tree.roots = buildSessionTree([{ key: "a" }, { key: "b" }]);
  tree.focusedKey = "gone";
  tree.selectedKey = "b";
  document.body.append(tree);
  await tree.updateComplete;
  const stops = tree.shadowRoot!.querySelectorAll<HTMLElement>('[tabindex="0"]');
  expect(stops).toHaveLength(1);
  expect(stops[0]!.dataset.key).toBe("b");
});

it("moves from the actual focused row to a key containing a backslash", async () => {
  const tree = new MetreSessionTree();
  const key = "dir\\file";
  tree.roots = buildSessionTree([{ key: "a", updatedAt: 2 }, { key, updatedAt: 1 }]);
  document.body.append(tree);
  await tree.updateComplete;
  const rows = tree.shadowRoot!.querySelectorAll<HTMLButtonElement>("button");
  rows[0]!.focus();
  rows[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  await tree.updateComplete;
  expect(tree.shadowRoot!.activeElement).toBe(rows[1]);
});

it.each([false, true])("keeps focus on a surviving session after sibling removal (nested: %s)", async (nested) => {
  const tree = new MetreSessionTree();
  const siblings = ["a", "b", "c"].map((key, i) => ({
    key, updatedAt: 3 - i, parentSessionKey: nested ? "parent" : undefined,
  }));
  const parents = nested ? [{ key: "parent", updatedAt: 4 }] : [];
  const selected: string[] = [];
  tree.onSelect = (key) => selected.push(key);
  tree.roots = buildSessionTree([...parents, ...siblings]);
  document.body.append(tree);
  await tree.updateComplete;
  const button = tree.shadowRoot!.querySelector<HTMLButtonElement>('[data-key="b"]')!;
  button.focus();
  tree.roots = buildSessionTree([...parents, ...siblings.slice(1)]);
  await tree.updateComplete;
  expect(tree.shadowRoot!.activeElement).toBe(button);
  button.click();
  expect(selected).toEqual(["b"]);
  tree.roots = buildSessionTree([...parents, ...siblings.slice(2)]);
  await tree.updateComplete;
  expect(button.isConnected).toBe(false);
});
