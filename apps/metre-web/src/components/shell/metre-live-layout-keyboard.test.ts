/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PANEL_WIDTH_STORAGE_KEY } from "../panes/pane-split-store.ts";
import "./metre-live-layout.ts";

afterEach(() => {
  document.body.replaceChildren();
  localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY);
  vi.unstubAllGlobals();
});

async function mountGrip() {
  vi.stubGlobal("innerWidth", 1440);
  localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "540");
  const layout = document.createElement("metre-live-layout");
  layout.sidebarOpen = true;
  layout.workbenchOpen = true;
  document.body.append(layout);
  await layout.updateComplete;
  const root = layout.shadowRoot!;
  const pane = root.querySelector<HTMLElement>(".stack-workbench")!;
  const grip = root.querySelector<HTMLElement>('[role="separator"]')!;
  root.querySelector<HTMLElement>(".row-body")!.getBoundingClientRect = () =>
    new DOMRect(0, 0, 1440);
  root.querySelector<HTMLElement>(".stack-sidebar")!.getBoundingClientRect = () =>
    new DOMRect(0, 0, 240);
  pane.getBoundingClientRect = () =>
    new DOMRect(
      0,
      0,
      Number.parseFloat(pane.style.getPropertyValue("--metre-workbench-preferred")) || 504,
    );
  layout.requestUpdate();
  await layout.updateComplete;
  await layout.updateComplete;
  grip.focus();
  return { layout, grip, root };
}

describe("Metre dock separator keyboard ownership", () => {
  it.each([
    { key: "Enter", init: { isComposing: true }, handled: false },
    { key: "ArrowLeft", init: { keyCode: 229 }, handled: false },
    { key: "Home", init: {}, handled: true },
  ])(
    "preserves the preferred width when $key belongs elsewhere",
    async ({ key, init, handled }) => {
      const { layout, grip, root } = await mountGrip();
      const event = new KeyboardEvent("keydown", { key, ...init, cancelable: true });
      if (handled) {
        event.preventDefault();
      }
      grip.dispatchEvent(event);
      await layout.updateComplete;
      await layout.updateComplete;
      expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe("540");
      expect(event.defaultPrevented).toBe(handled);
      expect(grip.getAttribute("aria-valuenow")).toBe("540");
      expect(root.activeElement).toBe(grip);
    },
  );
});
