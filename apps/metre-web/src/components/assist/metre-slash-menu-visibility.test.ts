/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { MetreSlashMenuView } from "./metre-slash-menu-view.ts";

afterEach(() => document.body.replaceChildren());

it("reveals the highlighted slash result at the nearest menu edge without moving focus", async () => {
  const editor = document.createElement("textarea");
  const view = new MetreSlashMenuView();
  view.commands = Array.from({ length: 6 }, (_, i) => ({ id: String(i), label: `Command ${i}` }));
  view.state = { isOpen: true, query: "", highlightedIndex: 0 };
  document.body.append(editor, view);
  await view.updateComplete;
  editor.focus();

  // jsdom has no layout. Model a bordered three-row viewport whose row positions track scrollTop.
  const menu = view.shadowRoot!.querySelector<HTMLElement>('[role="listbox"]')!;
  vi.spyOn(menu, "clientTop", "get").mockReturnValue(2);
  vi.spyOn(menu, "clientHeight", "get").mockReturnValue(90);
  vi.spyOn(menu, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 200, 94));
  for (const [i, row] of [...menu.querySelectorAll<HTMLElement>('[role="option"]')].entries()) {
    vi.spyOn(row, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 102 + i * 30 - menu.scrollTop, 200, 30),
    );
  }
  async function highlight(index: number) {
    view.state = { ...view.state, highlightedIndex: index };
    await view.updateComplete;
    expect(document.activeElement).toBe(editor);
    return menu.scrollTop;
  }

  expect(await highlight(2)).toBe(0); // already visible
  expect(await highlight(3)).toBe(30); // next row, just below the viewport
  expect(await highlight(2)).toBe(30); // moving within the viewport should not recenter it
  expect(await highlight(0)).toBe(0);
  expect(await highlight(5)).toBe(90); // wrap from first result to last
  expect(await highlight(0)).toBe(0); // wrap back
});
