/* @vitest-environment jsdom */
import { nothing, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import { getWorkboardState } from "../../lib/workboard/index.ts";
import { renderWorkboard } from "./view.ts";

const draftText = "尚未提交的合成草稿";
let container: HTMLDivElement | undefined;

function beginDraft() {
  const host = {};
  getWorkboardState(host).loaded = true;
  const root = document.createElement("div");
  container = root;
  document.body.append(root);
  const props = {
    host,
    client: null,
    connected: true,
    pluginEnabled: true,
    agentsList: null,
    sessions: [],
    onOpenSession: () => undefined,
    onRequestUpdate: () => render(renderWorkboard(props), root),
  } satisfies Parameters<typeof renderWorkboard>[0];
  render(renderWorkboard(props), root);
  const opener = root.querySelector<HTMLButtonElement>(".workboard-toolbar__actions .primary")!;
  opener.focus();
  opener.click();
  const title = root.querySelector<HTMLInputElement>(".workboard-draft__title")!;
  title.value = draftText;
  title.dispatchEvent(new Event("input", { bubbles: true }));
  title.focus();
  return { root, opener, title };
}

function key(target: HTMLElement, value: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: value,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  if (container) {
    render(nothing, container);
    container.remove();
    container = undefined;
  }
});

describe("Workboard draft composition keys", () => {
  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "keeps a draft and text focus on IME Escape %j, but permits ordinary dismissal",
    async (options) => {
      const { root, opener, title } = beginDraft();
      expect(key(title, "Escape", options).defaultPrevented).toBe(false);
      expect(root.querySelector(".workboard-draft")).not.toBeNull();
      expect(title.value).toBe(draftText);
      expect(document.activeElement).toBe(title);

      expect(key(title, "Escape").defaultPrevented).toBe(true);
      expect(root.querySelector(".workboard-draft")).toBeNull();
      await Promise.resolve();
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      expect(document.activeElement).toBe(opener);
    },
  );

  it("does not dismiss the open in-dialog selector or draft during composition", () => {
    const { root } = beginDraft();
    const select = root.querySelector<HTMLDetailsElement>(".workboard-draft .workboard-select")!;
    const trigger = select.querySelector<HTMLElement>("summary")!;
    trigger.focus();
    key(trigger, "ArrowDown");
    const active = document.activeElement as HTMLElement;
    expect(select.contains(active)).toBe(true);
    expect(select.open).toBe(true);
    expect(key(active, "Escape", { isComposing: true }).defaultPrevented).toBe(false);
    expect(select.open).toBe(true);
    expect(document.activeElement).toBe(active);

    expect(key(active, "Escape").defaultPrevented).toBe(true);
    expect(select.open).toBe(false);
    expect(root.querySelector(".workboard-draft")).not.toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
