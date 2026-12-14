/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import "./metre-diff-panel.ts";
import type { MetreDiffPanel } from "./metre-diff-panel.ts";
import type { MetreDiffTree } from "./metre-diff-tree.ts";
import type { MetreDiffView } from "./metre-diff-view.ts";

const patchFor = (...names: string[]) =>
  names
    .map((name) =>
      [
        `diff --git a/${name} b/${name}`,
        `--- a/${name}`,
        `+++ b/${name}`,
        "@@ -1 +1 @@",
        `-${name}: old`,
        `+${name}: new`,
        "",
      ].join("\n"),
    )
    .join("");

async function mounted(names: string[]) {
  const panel = document.createElement("metre-diff-panel") as MetreDiffPanel;
  document.body.append(panel);
  const refresh = async (paths: string[]) => {
    panel.diffText = patchFor(...paths);
    await panel.updateComplete;
    const tree = panel.shadowRoot!.querySelector<MetreDiffTree>("metre-diff-tree")!;
    const view = panel.shadowRoot!.querySelector<MetreDiffView>("metre-diff-view")!;
    await Promise.all([tree.updateComplete, view.updateComplete]);
    return { tree, view };
  };
  return { panel, refresh, ...(await refresh(names)) };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("diff tree focus across incoming file-list updates", () => {
  it.each(["", "src/"])(
    "keeps the focused file when another sorts before it (prefix %j)",
    async (prefix) => {
      const b = prefix + "b.txt",
        c = prefix + "c.txt";
      const { panel, tree, view, refresh } = await mounted([b, c]);
      const buttons = () => [
        ...tree.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.file-row"),
      ];
      const original = buttons().find((row) => row.title === c)!;
      original.focus();
      expect(tree.shadowRoot!.activeElement).toBe(original);
      await refresh([prefix + "a.txt", b, c]);
      const active = tree.shadowRoot!.activeElement as HTMLButtonElement;
      // Activate the actually focused button; the panel must not show an adjacent hunk.
      active.click();
      await panel.updateComplete;
      await view.updateComplete;
      expect([
        active.title,
        view.shadowRoot!.querySelector(".path-header")!.textContent!.trim(),
      ]).toEqual([c, c]);
      expect(active).toBe(original);
      expect(view.shadowRoot!.querySelector("tr.add .content")!.textContent).toBe(c + ": new");
    },
  );

  it("does not transfer focus to a surviving row when its focused path disappears", async () => {
    const { tree, refresh } = await mounted(["same", "z.txt"]);
    const original = tree.shadowRoot!.querySelector<HTMLButtonElement>(
      'button.file-row[title="same"]',
    )!;
    original.focus();
    await refresh(["sibling", "z.txt"]);
    expect(original.isConnected).toBe(false);
    expect(tree.shadowRoot!.activeElement).toBeNull();
  });

  it("treats a directory and a file with the same path as different controls", async () => {
    const { tree, refresh } = await mounted(["docs/one.txt", "z.txt"]);
    // Native tree may contain both kinds simultaneously for file-to-directory patches.
    const directory = tree.shadowRoot!.querySelector<HTMLButtonElement>(
      "button.row[aria-expanded]",
    )!;
    directory.focus();
    await refresh(["docs", "docs/one.txt", "z.txt"]);
    expect(tree.shadowRoot!.activeElement).toBe(directory);
    expect(directory.getAttribute("aria-expanded")).toBe("true");
    const file = tree.shadowRoot!.querySelector<HTMLButtonElement>(
      'button.file-row[title="docs"]',
    )!;
    expect(file).not.toBe(directory);
    file.focus();
    await refresh(["docs/one.txt", "z.txt"]);
    expect(file.isConnected).toBe(false);
    expect(tree.shadowRoot!.activeElement).toBeNull();
  });
});

describe("diff tree vertical keyboard navigation", () => {
  const rowKey = (root: ShadowRoot, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init });
    root.activeElement!.dispatchEvent(event);
    return event;
  };

  it("moves focus in both directions through visible rows without changing the preview", async () => {
    const { panel, tree, view } = await mounted(["a/first.txt", "a/second.txt", "z.txt"]);
    const root = tree.shadowRoot!;
    const [dir, first, second, last] = [...root.querySelectorAll<HTMLButtonElement>('button[role="treeitem"]')];
    dir!.focus();
    const moves = [
      ["ArrowDown", first], ["ArrowDown", second], ["ArrowDown", last], ["ArrowDown", last],
      ["ArrowUp", second], ["ArrowUp", first], ["ArrowUp", dir], ["ArrowUp", dir],
    ] as const;
    for (const [key, row] of moves) {
      expect(rowKey(root, key).defaultPrevented).toBe(true);
      expect(root.activeElement).toBe(row);
      await panel.updateComplete;
      await Promise.all([tree.updateComplete, view.updateComplete]);
      expect(view.shadowRoot!.querySelector(".path-header")!.textContent!.trim()).toBe("a/first.txt");
      expect(first!.getAttribute("aria-current")).toBe("true");
    }
    expect(dir!.getAttribute("aria-expanded")).toBe("true");
    expect(first!.getAttribute("aria-current")).toBe("true");
  });

  it("skips folded descendants without opening the directory or selecting another file", async () => {
    const { tree, view } = await mounted(["a/deep/file.txt", "z.txt"]);
    const root = tree.shadowRoot!;
    const dir = root.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    dir.focus();
    dir.click();
    await tree.updateComplete;
    const last = root.querySelector<HTMLButtonElement>('[title="z.txt"]')!;
    rowKey(root, "ArrowDown");
    expect(root.activeElement).toBe(last);
    rowKey(root, "ArrowUp");
    expect(root.activeElement).toBe(dir);
    expect(dir.getAttribute("aria-expanded")).toBe("false");
    expect(view.shadowRoot!.querySelector(".path-header")!.textContent!.trim()).toBe("a/deep/file.txt");
  });

  it("leaves modified, composing, and already-handled arrows alone", async () => {
    const { tree } = await mounted(["a.txt", "b.txt"]);
    const root = tree.shadowRoot!;
    const first = root.querySelector<HTMLButtonElement>("button")!;
    first.focus();
    for (const init of [{ altKey: true }, { ctrlKey: true }, { shiftKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      expect(rowKey(root, "ArrowDown", init).defaultPrevented).toBe(false);
      expect(root.activeElement).toBe(first);
    }
    first.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    expect(rowKey(root, "ArrowDown").defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(first);
    expect(rowKey(root, "Tab").defaultPrevented).toBe(false);
    expect(rowKey(root, "Enter").defaultPrevented).toBe(false);
  });
});
