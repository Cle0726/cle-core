/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { parseUnifiedDiff } from "./diff-parser.ts";
import { buildDiffFileTree } from "./diff-tree-store.ts";
import { MetreDiffTree } from "./metre-diff-tree.ts";

afterEach(() => document.body.replaceChildren());

async function mount() {
  const tree = new MetreDiffTree();
  tree.nodes = buildDiffFileTree(parseUnifiedDiff(
    ["a/b/note.txt", "other.txt"].map((p) => `diff --git a/${p} b/${p}\n`).join(""),
  ).files);
  tree.selectedKey = "other.txt";
  tree.onSelect = vi.fn();
  document.body.append(tree);
  await tree.updateComplete;
  const root = tree.shadowRoot!;
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>('button[role="treeitem"]')];
  const press = async (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    root.activeElement!.dispatchEvent(event);
    await tree.updateComplete;
    return event;
  };
  return { tree, root, rows, press };
}

it("opens or descends on Right and collapses or ascends on Left, without selecting", async () => {
  const { tree, root, rows, press } = await mount();
  const [top, sub, file, other] = rows();
  file!.focus();
  await press("ArrowRight");
  expect(root.activeElement).toBe(file);
  await press("ArrowLeft");
  expect(root.activeElement).toBe(sub);
  expect((await press("ArrowLeft")).defaultPrevented).toBe(true);
  expect(sub!.getAttribute("aria-expanded")).toBe("false");
  expect(rows()).not.toContain(file);
  await press("ArrowLeft");
  expect(root.activeElement).toBe(top);
  await press("ArrowRight");
  expect(root.activeElement).toBe(sub);
  expect((await press("ArrowRight")).defaultPrevented).toBe(true);
  expect(sub!.getAttribute("aria-expanded")).toBe("true");
  expect(root.activeElement).toBe(sub);
  await press("ArrowRight");
  expect(root.activeElement).toBe(rows()[2]);
  other!.focus();
  await press("ArrowLeft");
  expect(root.activeElement).toBe(other);
  expect(other!.getAttribute("aria-current")).toBe("true");
  expect(tree.onSelect).not.toHaveBeenCalled();
});

it("ignores modified, composing, cancelled and unfocused horizontal keys", async () => {
  const { root, rows, press } = await mount();
  const [dir, , file] = rows();
  dir!.focus();
  for (const init of [
    { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true },
    { isComposing: true }, { keyCode: 229 },
  ]) {
    expect((await press("ArrowLeft", init)).defaultPrevented).toBe(false);
  }
  dir!.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
  await press("ArrowLeft");
  const inactive = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
  file!.dispatchEvent(inactive);
  expect(inactive.defaultPrevented).toBe(false);
  expect(dir!.getAttribute("aria-expanded")).toBe("true");
  expect(root.activeElement).toBe(dir);
});
