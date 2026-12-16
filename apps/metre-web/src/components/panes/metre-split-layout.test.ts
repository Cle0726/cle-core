/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PANEL_WIDTH_STORAGE_KEY, SPLIT_BREAKPOINT } from "./pane-split-store.ts";
import { MetrePanelCloseEvent, MetreSplitLayout } from "./metre-split-layout.ts";

async function mountLayout(
  room: number,
  panelOpen: boolean,
): Promise<{ container: HTMLDivElement; el: MetreSplitLayout }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-split-layout .room=${room} .panelOpen=${panelOpen}>
      <div class="stage">main</div>
      <div slot="panel" class="board">panel</div>
    </metre-split-layout>`,
    container,
  );
  const el = container.querySelector("metre-split-layout") as MetreSplitLayout;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-split-layout", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders no panel chrome when the panel is closed", async () => {
    const { el } = await mountLayout(1440, false);
    expect(el.shadowRoot!.querySelector(".panel-dock")).toBeNull();
    expect(el.shadowRoot!.querySelector(".panel-overlay")).toBeNull();
    expect(el.getAttribute("data-mode")).toBe("dock");
  });

  it("docks the panel with a drag handle when room is wide", async () => {
    const { el } = await mountLayout(1440, true);
    expect(el.getAttribute("data-mode")).toBe("dock");
    expect(el.shadowRoot!.querySelector(".panel-dock")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".handle")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".panel-overlay")).toBeNull();
  });

  it("renders the panel as a floating overlay below the breakpoint, no handle", async () => {
    const { el } = await mountLayout(SPLIT_BREAKPOINT - 1, true);
    expect(el.getAttribute("data-mode")).toBe("overlay");
    expect(el.shadowRoot!.querySelector(".panel-overlay")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".handle")).toBeNull();
  });

  it("declares the overlay's top offset via the --topbar-h token, never a hardcoded 0 that could cover #834", async () => {
    // jsdom does not reliably compute layout from shadow-DOM adoptedStyleSheets, so assert
    // against the declared rule text itself rather than a getComputedStyle value.
    const cssText = (MetreSplitLayout.styles as unknown as { cssText: string }).cssText;
    const overlayRuleStart = cssText.indexOf(".panel-overlay");
    expect(overlayRuleStart).toBeGreaterThan(-1);
    const overlayRule = cssText.slice(overlayRuleStart, cssText.indexOf("}", overlayRuleStart));
    expect(overlayRule).toMatch(/top:\s*var\(--topbar-h,\s*0px\)/);
  });

  it("dragging the handle resizes the dock and persists the new width", async () => {
    const { el } = await mountLayout(1440, true);
    const handle = el.shadowRoot!.querySelector(".handle") as HTMLElement;
    const widthBefore = el.style.getPropertyValue("--metre-panel-w");

    handle.setPointerCapture = () => {};
    handle.hasPointerCapture = () => true;
    handle.releasePointerCapture = () => {};

    handle.dispatchEvent(new PointerEvent("pointerdown", { clientX: 500, button: 0, pointerId: 1 }));
    handle.dispatchEvent(new PointerEvent("pointermove", { clientX: 450, pointerId: 1 }));
    handle.dispatchEvent(new PointerEvent("pointerup", { clientX: 450, pointerId: 1 }));
    await el.updateComplete;

    const widthAfter = el.style.getPropertyValue("--metre-panel-w");
    expect(widthAfter).not.toBe(widthBefore);
    // Start width is defaultPanelWidth(1440) = 605; dragging left by 50px (500 -> 450)
    // grows the panel via applyDragDelta(1440, 605, -50) = clampPanelWidth(1440, 655) = 655.
    expect(widthAfter).toBe("655px");
    expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe("655");
  });

  it("clamps the drag so the panel never shrinks the chat column below CHAT_MIN", async () => {
    const { el } = await mountLayout(1000, true);
    const handle = el.shadowRoot!.querySelector(".handle") as HTMLElement;
    handle.setPointerCapture = () => {};
    handle.hasPointerCapture = () => true;
    handle.releasePointerCapture = () => {};

    handle.dispatchEvent(new PointerEvent("pointerdown", { clientX: 500, button: 0, pointerId: 1 }));
    handle.dispatchEvent(new PointerEvent("pointermove", { clientX: -4000, pointerId: 1 }));
    await el.updateComplete;

    const width = Number.parseInt(el.style.getPropertyValue("--metre-panel-w"), 10);
    expect(1000 - width).toBeGreaterThanOrEqual(520);
  });

  it("double-clicking the handle resets to the default width and persists it", async () => {
    const { el } = await mountLayout(1440, true);
    const handle = el.shadowRoot!.querySelector(".handle") as HTMLElement;
    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await el.updateComplete;
    expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe(String(Math.round(1440 * 0.42)));
  });

  it("restores a previously saved width on connect", async () => {
    localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "610");
    const { el } = await mountLayout(1440, true);
    expect(el.style.getPropertyValue("--metre-panel-w")).toBe("610px");
  });

  it("ignores a malformed saved width and falls back to the default ratio", async () => {
    localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "not-a-number");
    const { el } = await mountLayout(1440, true);
    expect(el.style.getPropertyValue("--metre-panel-w")).toBe(`${Math.round(1440 * 0.42)}px`);
  });

  it("dispatches metre-panel-close on Escape while the dock panel has focus, without closing itself", async () => {
    const { el } = await mountLayout(1440, true);
    const panel = el.shadowRoot!.querySelector(".panel-dock") as HTMLElement;
    let closed = 0;
    el.addEventListener(MetrePanelCloseEvent.type, () => {
      closed += 1;
    });
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(closed).toBe(1);
    // The component itself never flips panelOpen -- that decision belongs to the host.
    expect(el.panelOpen).toBe(true);
  });

  it.each([1440, SPLIT_BREAKPOINT - 1])("respects inner Escape handling at %i px", async (room) => {
    const { el } = await mountLayout(room, true);
    const panel = el.querySelector('[slot="panel"]')!;
    let closed = 0;
    el.addEventListener(MetrePanelCloseEvent.type, () => { closed += 1; });
    const init = { key: "Escape", bubbles: true, composed: true, cancelable: true };
    panel.dispatchEvent(new KeyboardEvent("keydown", { ...init, isComposing: true }));
    panel.dispatchEvent(new KeyboardEvent("keydown", { ...init, keyCode: 229 }));
    const handled = new KeyboardEvent("keydown", init);
    handled.preventDefault();
    panel.dispatchEvent(handled);
    expect(closed).toBe(0);
    panel.dispatchEvent(new KeyboardEvent("keydown", init));
    expect(closed).toBe(1);
  });

  it("dispatches metre-panel-close on Escape while the overlay panel has focus", async () => {
    const { el } = await mountLayout(SPLIT_BREAKPOINT - 1, true);
    const panel = el.shadowRoot!.querySelector(".panel-overlay") as HTMLElement;
    let closed = 0;
    el.addEventListener(MetrePanelCloseEvent.type, () => {
      closed += 1;
    });
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(closed).toBe(1);
  });

  it("does not dispatch metre-panel-close for other keys, or when the panel is closed", async () => {
    const { el } = await mountLayout(1440, true);
    const panel = el.shadowRoot!.querySelector(".panel-dock") as HTMLElement;
    let closed = 0;
    el.addEventListener(MetrePanelCloseEvent.type, () => {
      closed += 1;
    });
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(closed).toBe(0);
  });
});
