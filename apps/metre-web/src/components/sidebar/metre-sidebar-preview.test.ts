/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import "../metre-app.js";
import {
  SIDEBAR_SELECT_EVENT,
  type MetreSidebarPanel,
} from "./metre-sidebar-panel.js";
import { buildSessionTree } from "../../state/session-tree-store.js";

const A = { key: "agent:internal:alpha", label: "正在整理的很长的一段资料", hasActiveRun: true };
const B = { key: "agent:internal:beta", label: "第二条长标题，用来确认不会读错行" };
const UNNAMED = { key: "agent:internal:unnamed" };

function row(panel: MetreSidebarPanel, key: string): HTMLButtonElement {
  return panel.shadowRoot!.querySelector<HTMLButtonElement>(`.row-main[data-key="${key}"]`)!;
}

function preview(panel: MetreSidebarPanel): HTMLElement | null {
  return panel.shadowRoot!.querySelector(".row-preview[data-open]");
}

async function mount() {
  const panel = document.createElement("metre-sidebar-panel");
  panel.roots = buildSessionTree([A, B, UNNAMED]);
  panel.selectedKey = A.key;
  document.body.append(panel);
  await panel.updateComplete;
  return panel;
}

function press(target: HTMLElement, key: string, extra: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...extra });
  target.dispatchEvent(event);
  return event;
}

describe("Metre sidebar's row preview", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows the focused row's full label and public status without selecting it", async () => {
    const panel = await mount();
    const select = vi.fn();
    panel.addEventListener(SIDEBAR_SELECT_EVENT, select);
    row(panel, A.key).focus();
    await panel.updateComplete;
    expect(preview(panel)?.textContent).toContain(A.label);
    expect(preview(panel)?.textContent).toContain("进行中");
    expect(preview(panel)?.textContent).not.toContain(A.key);
    expect(preview(panel)?.querySelector(".row-preview-copy")?.getAttribute("aria-hidden")).toBe("true");
    expect(preview(panel)?.querySelector("button,a,[tabindex='0']")).toBeNull();
    expect(row(panel, A.key).getAttribute("aria-selected")).toBe("true");
    expect(select).not.toHaveBeenCalled();
    const b = row(panel, B.key);
    b.focus();
    await panel.updateComplete;
    expect(preview(panel)?.textContent).toContain(B.label);
    expect(row(panel, A.key).getAttribute("aria-selected")).toBe("true");
    press(b, "Enter");
    expect(select).toHaveBeenCalledTimes(1);
    expect(select.mock.calls[0]?.[0].detail).toEqual({ key: B.key });
  });

  it("provides native hover text for the name without exposing internal IDs or opening the strip", async () => {
    const panel = await mount();
    const a = row(panel, A.key);
    const name = a.querySelector(".name")!;
    expect(name.getAttribute("title")).toBe(`${A.label} · 进行中`);
    expect(a.hasAttribute("title")).toBe(false);
    name.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, composed: true }));
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    const unnamed = row(panel, UNNAMED.key);
    expect(unnamed.querySelector(".name")?.hasAttribute("title")).toBe(false);
    expect(unnamed.hasAttribute("title")).toBe(false);
    unnamed.focus();
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
  });

  it("dismisses only this focused preview with Escape and leaves the same row focused", async () => {
    const panel = await mount();
    const a = row(panel, A.key);
    a.focus();
    await panel.updateComplete;
    expect(preview(panel)).not.toBeNull();
    expect(press(a, "Escape", { isComposing: true }).defaultPrevented).toBe(false);
    await panel.updateComplete;
    expect(preview(panel)).not.toBeNull();
    expect(press(a, "Escape").defaultPrevented).toBe(true);
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    expect(panel.shadowRoot?.activeElement).toBe(a);
    expect(press(a, "Escape").defaultPrevented).toBe(false);
  });

  it("does not restore stale previews after filtering, removing, or hiding the row", async () => {
    const panel = await mount();
    const b = row(panel, B.key);
    b.focus();
    await panel.updateComplete;
    expect(preview(panel)?.textContent).toContain(B.label);
    panel.filter = "running";
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    panel.filter = "all";
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();

    row(panel, A.key).focus();
    await panel.updateComplete;
    expect(preview(panel)?.textContent).toContain(A.label);
    panel.roots = buildSessionTree([B]);
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    panel.roots = buildSessionTree([A, B]);
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
  });

  it("does not revive the focus preview after the live sidebar viewport closes or changes mode", async () => {
    const panel = await mount();
    const a = row(panel, A.key);
    a.focus();
    await panel.updateComplete;
    expect(preview(panel)).not.toBeNull();
    panel.previewLayout = "overlay";
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    a.blur();
    a.focus();
    await panel.updateComplete;
    expect(preview(panel)).not.toBeNull();
    panel.previewLayout = null;
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    panel.previewLayout = "overlay";
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
  });

  it("does not dismiss a preview when a higher key handler has already consumed Escape", async () => {
    const panel = await mount();
    const a = row(panel, A.key);
    a.focus();
    await panel.updateComplete;
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true });
    e.preventDefault();
    a.dispatchEvent(e);
    await panel.updateComplete;
    expect(preview(panel)).not.toBeNull();
  });

  it("keeps the same preview strip outside the list and does not move keyboard scrolling", async () => {
    const panel = await mount();
    const b = row(panel, B.key);
    const list = b.closest<HTMLElement>(".list")!;
    const strip = list.nextElementSibling;
    expect(strip?.classList.contains("row-preview")).toBe(true);
    expect(preview(panel)).toBeNull();
    list.scrollTop = 40;
    b.focus();
    await panel.updateComplete;
    expect(preview(panel)).toBe(strip);
    expect(list.contains(strip)).toBe(false);
    expect(list.scrollTop).toBe(40);
    expect(panel.shadowRoot?.activeElement).toBe(b);
    press(b, "Escape");
    await panel.updateComplete;
    expect(list.nextElementSibling).toBe(strip);
    expect(preview(panel)).toBeNull();
  });

  it("adds a native scroll stop only for overflowing titles, with Tab/Escape preserving row order", async () => {
    const panel = await mount();
    const b = row(panel, B.key);
    const more = b.parentElement!.querySelector<HTMLButtonElement>(".more-btn")!;
    const copy = panel.shadowRoot!.querySelector<HTMLElement>(".row-preview-copy")!;
    Object.defineProperties(copy, { scrollHeight: { value: 160 }, clientHeight: { value: 48 } });
    expect(copy.tabIndex).toBe(-1);
    b.focus();
    await panel.updateComplete;
    await panel.updateComplete;
    expect(copy.tabIndex).toBe(0);
    expect(copy.getAttribute("aria-label")).toBe("会话标题预览");
    expect(press(b, "Tab").defaultPrevented).toBe(true);
    expect(panel.shadowRoot?.activeElement).toBe(copy);
    expect(press(copy, "PageDown").defaultPrevented).toBe(false);
    expect(press(copy, "Escape", { isComposing: true }).defaultPrevented).toBe(false);
    expect(press(copy, "Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(panel.shadowRoot?.activeElement).toBe(b);
    expect(preview(panel)).not.toBeNull();
    expect(press(b, "Tab").defaultPrevented).toBe(true);
    expect(press(copy, "Escape").defaultPrevented).toBe(true);
    await panel.updateComplete;
    expect(panel.shadowRoot?.activeElement).toBe(b);
    expect(preview(panel)).toBeNull();
    expect(copy.tabIndex).toBe(-1);

    b.blur();
    b.focus();
    await panel.updateComplete;
    await panel.updateComplete;
    expect(press(b, "Tab").defaultPrevented).toBe(true);
    expect(press(copy, "Tab").defaultPrevented).toBe(true);
    expect(panel.shadowRoot?.activeElement).toBe(more);
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
  });

  it.each(["短标题", ""])("returns focus if the same live title becomes %j", async (label) => {
    const panel = await mount();
    const b = row(panel, B.key);
    const copy = panel.shadowRoot!.querySelector<HTMLElement>(".row-preview-copy")!;
    let titleHeight = 160;
    Object.defineProperties(copy, {
      scrollHeight: { get: () => titleHeight },
      clientHeight: { value: 48 },
    });
    b.focus();
    await panel.updateComplete;
    await panel.updateComplete;
    press(b, "Tab");
    expect(panel.shadowRoot?.activeElement).toBe(copy);
    titleHeight = 30;
    panel.roots = buildSessionTree([A, { ...B, label }, UNNAMED]);
    await panel.updateComplete;
    await panel.updateComplete;
    expect(panel.shadowRoot?.activeElement).toBe(row(panel, B.key));
    expect(preview(panel)).toBeNull();
    expect(copy.tabIndex).toBe(-1);
    expect(row(panel, B.key).getAttribute("aria-selected")).toBe("false");
  });

  it("remeasures an open reader when its box resizes even without a dock/drawer mode change", async () => {
    let onResize = () => {};
    const observe = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { onResize = callback; }
      observe = observe;
      disconnect() {}
    });
    const panel = await mount();
    const b = row(panel, B.key);
    const copy = panel.shadowRoot!.querySelector<HTMLElement>(".row-preview-copy")!;
    let titleHeight = 35;
    Object.defineProperties(copy, {
      scrollHeight: { get: () => titleHeight },
      clientHeight: { value: 48 },
    });
    b.focus();
    await panel.updateComplete;
    expect(copy.tabIndex).toBe(-1);
    expect(observe).toHaveBeenCalledWith(copy);

    titleHeight = 160;
    onResize();
    await panel.updateComplete;
    expect(copy.tabIndex).toBe(0);
    press(b, "Tab");
    expect(panel.shadowRoot?.activeElement).toBe(copy);

    titleHeight = 35;
    onResize();
    await panel.updateComplete;
    expect(panel.previewLayout).toBe("dock");
    expect(panel.shadowRoot?.activeElement).toBe(b);
    expect(copy.tabIndex).toBe(-1);
    expect(preview(panel)).toBeNull();
  });

  it("clears previews when row actions take focus; their first Escape keeps its original owner", async () => {
    const panel = await mount();
    const a = row(panel, A.key);
    a.focus();
    await panel.updateComplete;
    expect(preview(panel)).not.toBeNull();
    const more = a.parentElement!.querySelector<HTMLButtonElement>(".more-btn")!;
    more.focus();
    more.click();
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    const first = panel.shadowRoot!.querySelector<HTMLButtonElement>(".context-menu-item:not(:disabled)")!;
    expect(first).not.toBeNull();
    expect(press(first, "Escape").defaultPrevented).toBe(false);
    await panel.updateComplete;
    expect(panel.shadowRoot?.activeElement).toBe(more);
    expect(preview(panel)).toBeNull();
  });

  it("honors mounted-app Escape and drawer visibility without a session jump", async () => {
    const media = new EventTarget();
    Object.defineProperty(media, "matches", { value: true });
    vi.stubGlobal("matchMedia", () => media);
    const app = document.createElement("metre-app");
    const jump = vi.fn();
    app.addEventListener("metre-session-jump", jump);
    app.model = { connection: "connected", selectedKey: A.key, sessions: [A, B] };
    document.body.append(app);
    await app.updateComplete;
    const panel = app.shadowRoot!.querySelector("metre-sidebar-panel")!;
    const topbar = app.shadowRoot!.querySelector("metre-topbar")!;
    await panel.updateComplete;
    await topbar.updateComplete;
    const b = row(panel, B.key);
    const toggle = topbar.shadowRoot!.querySelector<HTMLButtonElement>("[data-testid=topbar-nav-toggle]")!;
    expect(panel.previewLayout).toBe("overlay");
    expect(toggle).toBeDefined();
    b.focus();
    await panel.updateComplete;
    expect(preview(panel)?.textContent).toContain(B.label);
    expect(press(b, "Escape").defaultPrevented).toBe(true);
    await panel.updateComplete;
    expect(preview(panel)).toBeNull();
    expect(panel.shadowRoot?.activeElement).toBe(b);
    row(panel, A.key).focus();
    b.focus();
    await panel.updateComplete;
    expect(preview(panel)?.textContent).toContain(B.label);
    toggle.click();
    await app.updateComplete;
    await panel.updateComplete;
    expect(panel.previewLayout).toBeNull();
    expect(preview(panel)).toBeNull();
    toggle.click();
    await app.updateComplete;
    await panel.updateComplete;
    expect(panel.previewLayout).toBe("overlay");
    expect(preview(panel)).toBeNull();
    expect(jump).not.toHaveBeenCalled();
  });
});
