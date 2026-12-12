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
