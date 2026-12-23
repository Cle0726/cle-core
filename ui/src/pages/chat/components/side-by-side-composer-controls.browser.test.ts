import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createComposerTrayController } from "../../../lib/composer-extensions/tray.ts";
import { renderSideBySideComposerControls } from "./side-by-side-composer-controls.ts";

const roots: HTMLElement[] = [];
const cleanups: Array<() => void> = [];

function fixture() {
  const root = document.createElement("section");
  root.className = "agent-chat__input";
  root.innerHTML = `<div class="agent-chat__composer-combobox"><textarea></textarea></div>
    <div class="agent-chat__composer-actions"></div>`;
  document.body.append(root);
  roots.push(root);
  const onToggle = vi.fn();
  const draw = (on: boolean) =>
    render(
      renderSideBySideComposerControls({
        toggleState: { on, why: "", disabled: false },
        pickRow: null,
        onToggle,
        onPickChange: vi.fn(),
      }),
      root.querySelector(".agent-chat__composer-actions")!,
    );
  draw(false);
  return { root, input: root.querySelector("textarea")!, onToggle, draw };
}

afterEach(() => {
  for (const dispose of cleanups.splice(0)) {
    dispose();
  }
  for (const root of roots.splice(0)) {
    root.remove();
  }
});

it("directly arming side-by-side returns focus only to its own composer", async () => {
  const first = fixture();
  const own = fixture();
  await page.getByRole("button", { name: "并排答" }).nth(1).click();
  expect(first.onToggle).not.toHaveBeenCalled();
  expect(own.onToggle).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(own.input);
  own.draw(true);
  await page.getByRole("button", { name: "并排答" }).nth(1).click();
  expect(own.onToggle).toHaveBeenCalledTimes(2);
  expect(document.activeElement).not.toBe(own.input);
});

it("the real native tray forwards the side-by-side toggle without moving focus to the composer", async () => {
  const f = fixture();
  const tray = createComposerTrayController({ document, window });
  cleanups.push(tray.dispose);
  await userEvent.click(f.root.querySelector<HTMLButtonElement>(".pinkie-tray-btn")!);
  const row = document.querySelector<HTMLButtonElement>(
    '.pinkie-tray__row[data-key="sidebyside"] .pinkie-tray__item',
  )!;
  await userEvent.click(row);
  expect(f.onToggle).toHaveBeenCalledOnce();
  expect(document.activeElement).not.toBe(f.input);
  expect(
    document.activeElement?.closest('.pinkie-tray__row[data-key="sidebyside"]'),
  ).not.toBeNull();
});
