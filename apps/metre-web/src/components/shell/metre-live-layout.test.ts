/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-live-layout.ts";
import { LIVE_LAYOUT_BREAKPOINT_PX, type MetreLiveLayout } from "./metre-live-layout.ts";
import { PANEL_WIDTH_STORAGE_KEY, SPLIT_BREAKPOINT } from "../panes/pane-split-store.ts";

interface MountOptions {
  readonly sidebarOpen?: boolean;
  readonly workbenchOpen?: boolean;
  readonly splitMode?: "dock" | "overlay";
}

async function mountLayout(
  options: MountOptions = {},
): Promise<{ container: HTMLDivElement; el: MetreLiveLayout }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`
      <metre-live-layout
        ?sidebar-open=${options.sidebarOpen ?? false}
        ?workbench-open=${options.workbenchOpen ?? false}
        split-mode=${options.splitMode ?? "dock"}
      >
        <div slot="topbar" data-testid="topbar">topbar</div>
        <div slot="sidebar" data-testid="sidebar">sidebar</div>
        <div slot="stage" data-testid="stage">stage</div>
        <div slot="composer" data-testid="composer">composer</div>
        <div slot="workbench" data-testid="workbench">workbench</div>
        <div slot="overlay" data-testid="overlay">overlay</div>
      </metre-live-layout>
    `,
    container,
  );
  const el = container.querySelector("metre-live-layout") as MetreLiveLayout;
  await el.updateComplete;
  return { container, el };
}

function shadowRoot(el: MetreLiveLayout): ShadowRoot {
  return el.shadowRoot as ShadowRoot;
}

function layoutStylesCssText(): string {
  const ctor = customElements.get("metre-live-layout") as typeof MetreLiveLayout | undefined;
  expect(ctor).toBeDefined();
  return (ctor as unknown as { styles: { cssText: string } }).styles.cssText;
}

function cssRuleBody(cssText: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rule = cssText.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  expect(rule?.[1], `missing CSS rule for ${selector}`).toBeDefined();
  return rule?.[1] ?? "";
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("metre-live-layout breakpoint contract", () => {
  it("keeps its dock/overlay breakpoint numerically equal to pane-split-store's SPLIT_BREAKPOINT", () => {
    expect(LIVE_LAYOUT_BREAKPOINT_PX).toBe(SPLIT_BREAKPOINT);
    expect(LIVE_LAYOUT_BREAKPOINT_PX).toBe(920);
  });
});

describe("metre-live-layout slot structure", () => {
  it("exposes all six named slots", async () => {
    const { el } = await mountLayout();
    const slotNames = Array.from(shadowRoot(el).querySelectorAll("slot")).map((slot) =>
      slot.getAttribute("name"),
    );
    expect(slotNames.toSorted()).toEqual(
      ["topbar", "sidebar", "stage", "composer", "workbench", "overlay"].toSorted(),
    );
  });

  it("projects light-DOM content assigned to each slot", async () => {
    const { el } = await mountLayout({ sidebarOpen: true, workbenchOpen: true });
    for (const name of ["topbar", "sidebar", "stage", "composer", "workbench", "overlay"]) {
      const slot = shadowRoot(el).querySelector<HTMLSlotElement>(`slot[name="${name}"]`);
      expect(slot).not.toBeNull();
      const assigned = slot?.assignedElements() ?? [];
      expect(assigned).toHaveLength(1);
      expect(assigned[0]?.getAttribute("data-testid")).toBe(name);
    }
  });
});

describe("metre-live-layout three full-height columns", () => {
  it("renders sidebar, center and workbench as siblings inside .row-body", async () => {
    const { el } = await mountLayout({ sidebarOpen: true, workbenchOpen: true });
    const body = shadowRoot(el).querySelector(".row-body");
    expect(body).not.toBeNull();
    const columns = Array.from(body?.children ?? []).map((child) => child.className);
    expect(columns).toEqual(["stack-sidebar", "stack-center", "stack-workbench"]);
    expect(body?.parentElement?.classList.contains("shell")).toBe(true);
  });

  it("nests topbar → stage → composer inside .stack-center in that exact order", async () => {
    const { el } = await mountLayout({ sidebarOpen: true, workbenchOpen: true });
    const center = shadowRoot(el).querySelector(".stack-center");
    expect(center).not.toBeNull();
    const rows = Array.from(center?.children ?? []).map((child) => child.className);
    expect(rows).toEqual(["row-topbar", "stack-stage", "row-composer"]);

    const topbarRow = shadowRoot(el).querySelector(".row-topbar");
    const body = shadowRoot(el).querySelector(".row-body");
    expect(topbarRow?.parentElement?.classList.contains("stack-center")).toBe(true);
    expect(body?.querySelector(".stack-sidebar")?.contains(topbarRow ?? null)).toBe(false);
    expect(body?.querySelector(".stack-workbench")?.contains(topbarRow ?? null)).toBe(false);
  });

  it("keeps the topbar row out of the stage/composer so growing content cannot push it down", async () => {
    const { el } = await mountLayout();
    const center = shadowRoot(el).querySelector(".stack-center");
    const topbarRow = shadowRoot(el).querySelector(".row-topbar");
    const stage = shadowRoot(el).querySelector(".stack-stage");
    expect(center?.contains(topbarRow ?? null)).toBe(true);
    expect(stage?.contains(topbarRow ?? null)).toBe(false);
    expect(center?.firstElementChild).toBe(topbarRow);
  });

  it("stretches all three columns to the full .row-body height", () => {
    const cssText = layoutStylesCssText();
    const body = cssRuleBody(cssText, ".row-body");
    expect(body).toMatch(/flex\s*:\s*1\s+1\s+auto\s*;/);
    expect(body).toMatch(/min-height\s*:\s*0\s*;/);
    expect(body).toMatch(/display\s*:\s*flex\s*;/);
    expect(body).toMatch(/position\s*:\s*relative\s*;/);
    expect(body).toMatch(/overflow\s*:\s*hidden\s*;/);

    const center = cssRuleBody(cssText, ".stack-center");
    expect(center).toMatch(/flex\s*:\s*1 1 auto\s*;/);
    expect(center).toMatch(/display\s*:\s*flex\s*;/);
    expect(center).toMatch(/flex-direction\s*:\s*column\s*;/);
    expect(center).toMatch(/min-height\s*:\s*0\s*;/);
    expect(center).toMatch(/background\s*:\s*var\(--metre-bg\)\s*;/);
    // Match the shared `.stack-sidebar, .stack-workbench` block explicitly:
    // cssRuleBody(cssText, ".stack-sidebar") would find the later docked rule.
    const sidebarWorkbench = cssText.match(/\.stack-sidebar,\s*\.stack-workbench\s*\{([^}]*)\}/);
    expect(sidebarWorkbench?.[1], "missing shared sidebar/workbench CSS rule").toBeDefined();
    expect(sidebarWorkbench?.[1]).toMatch(/min-height\s*:\s*0\s*;/);
    expect(sidebarWorkbench?.[1]).toMatch(/display\s*:\s*flex\s*;/);
    expect(sidebarWorkbench?.[1]).toMatch(/flex-direction\s*:\s*column\s*;/);
  });

  it("draws hairline dividers and distinct surfaces at the column boundaries", () => {
    const sidebar = cssRuleBody(
      layoutStylesCssText(),
      '.shell[data-split-mode="dock"] .stack-sidebar',
    );
    const workbench = cssRuleBody(
      layoutStylesCssText(),
      '.shell[data-split-mode="dock"] .stack-workbench',
    );
    expect(sidebar).toMatch(/border-right\s*:\s*1px solid var\(--metre-line\)\s*;/);
    expect(sidebar).toMatch(/background\s*:\s*var\(--metre-sidebar\)\s*;/);
    expect(workbench).toMatch(/border-left\s*:\s*1px solid var\(--metre-line\)\s*;/);
    expect(workbench).toMatch(/background\s*:\s*var\(--metre-bg\)\s*;/);
  });
});

describe("metre-live-layout sidebar/workbench visibility", () => {
  it("hides the sidebar stack by default and shows it once sidebarOpen is set", async () => {
    const { el } = await mountLayout({ sidebarOpen: false });
    expect(shadowRoot(el).querySelector(".stack-sidebar")?.hasAttribute("hidden")).toBe(true);

    el.sidebarOpen = true;
    await el.updateComplete;
    expect(shadowRoot(el).querySelector(".stack-sidebar")?.hasAttribute("hidden")).toBe(false);
  });

  it("hides the workbench stack by default and shows it once workbenchOpen is set", async () => {
    const { el } = await mountLayout({ workbenchOpen: false });
    expect(shadowRoot(el).querySelector(".stack-workbench")?.hasAttribute("hidden")).toBe(true);

    el.workbenchOpen = true;
    await el.updateComplete;
    expect(shadowRoot(el).querySelector(".stack-workbench")?.hasAttribute("hidden")).toBe(false);
  });

  it("uses the shared dock preference, persists a drag and clears it on reset", async () => {
    vi.stubGlobal("innerWidth", 1440);
    localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "600");
    const writes = vi.spyOn(Storage.prototype, "setItem");
    try {
      const { el } = await mountLayout({ sidebarOpen: true, workbenchOpen: true });
      const root = shadowRoot(el);
      const row = root.querySelector<HTMLElement>(".row-body")!;
      const sidebar = root.querySelector<HTMLElement>(".stack-sidebar")!;
      const panel = root.querySelector<HTMLElement>(".stack-workbench")!;
      const grip = root.querySelector<HTMLElement>(".workbench-grip")!;
      row.getBoundingClientRect = () => ({ width: 1440 }) as DOMRect;
      sidebar.getBoundingClientRect = () => ({ width: 240 }) as DOMRect;
      panel.getBoundingClientRect = () => ({ width: 600 }) as DOMRect;
      grip.setPointerCapture = () => {};
      grip.hasPointerCapture = () => true;
      grip.releasePointerCapture = (id) => {
        grip.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: id }));
      };
      expect(panel.style.getPropertyValue("--metre-workbench-preferred")).toBe("600px");
      grip.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientX: 700, pointerId: 1 }));
      grip.dispatchEvent(new PointerEvent("pointermove", { clientX: 600, pointerId: 1 }));
      grip.dispatchEvent(new PointerEvent("pointerup", { clientX: 600, pointerId: 1 }));
      await el.updateComplete;
      expect(panel.style.getPropertyValue("--metre-workbench-preferred")).toBe("680px");
      expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe("680");
      expect(writes).toHaveBeenCalledExactlyOnceWith(PANEL_WIDTH_STORAGE_KEY, "680");

      grip.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      await el.updateComplete;
      expect(panel.style.getPropertyValue("--metre-workbench-preferred")).toBe("");
      expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBeNull();
      el.splitMode = "overlay";
      await el.updateComplete;
      expect(root.querySelector(".workbench-grip")).toBeNull();
      expect(panel.querySelector('slot[name="workbench"]')).not.toBeNull();
    } finally {
      writes.mockRestore();
      localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY);
    }
  });

  it("reconciles the shared width in another window without writing it back", async () => {
    localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "540");
    const writes = vi.spyOn(Storage.prototype, "setItem");
    const removes = vi.spyOn(Storage.prototype, "removeItem");
    try {
      const { el } = await mountLayout({ workbenchOpen: true, splitMode: "overlay" });
      const panel = shadowRoot(el).querySelector<HTMLElement>(".stack-workbench")!;
      const preferred = () => panel.style.getPropertyValue("--metre-workbench-preferred");
      expect(preferred()).toBe("540px");

      localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "620");
      writes.mockClear();
      const notify = (key: string | null, storageArea = localStorage) =>
        window.dispatchEvent(new StorageEvent("storage", { key, storageArea, newValue: "600" }));
      notify("unrelated/dock.widget.width");
      notify(PANEL_WIDTH_STORAGE_KEY, sessionStorage);
      await el.updateComplete;
      expect(preferred()).toBe("540px");

      notify(PANEL_WIDTH_STORAGE_KEY);
      await el.updateComplete;
      // Re-read the current value; the queued notification may already be stale.
      expect(preferred()).toBe("620px");
      expect(shadowRoot(el).querySelector(".workbench-grip")).toBeNull();
      el.splitMode = "dock";
      await el.updateComplete;
      expect(preferred()).toBe("620px");

      localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY);
      removes.mockClear();
      notify(null);
      await el.updateComplete;
      expect(preferred()).toBe("");
      expect(writes).not.toHaveBeenCalled();
      expect(removes).not.toHaveBeenCalled();
    } finally {
      writes.mockRestore();
      removes.mockRestore();
      localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY);
    }
  });

  it.each(["cancel", "unmoved", "commit"] as const)(
    "keeps an active drag stable during another window's width change and then handles %s",
    async (finish) => {
      vi.stubGlobal("innerWidth", 1440);
      localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "540");
      const writes = vi.spyOn(Storage.prototype, "setItem");
      try {
        const { el } = await mountLayout({ workbenchOpen: true });
        const root = shadowRoot(el);
        const panel = root.querySelector<HTMLElement>(".stack-workbench")!;
        const grip = root.querySelector<HTMLElement>(".workbench-grip")!;
        const preferred = () => panel.style.getPropertyValue("--metre-workbench-preferred");
        root.querySelector<HTMLElement>(".row-body")!.getBoundingClientRect = () =>
          ({ width: 1440 }) as DOMRect;
        panel.getBoundingClientRect = () => ({ width: Number.parseFloat(preferred()) }) as DOMRect;
        grip.setPointerCapture = () => {};
        grip.hasPointerCapture = () => false;
        const pointer = (type: string, x: number) =>
          grip.dispatchEvent(new PointerEvent(type, { button: 0, pointerId: 1, clientX: x }));

        pointer("pointerdown", 700);
        if (finish !== "unmoved") {
          pointer("pointermove", 620);
        }
        await el.updateComplete;
        const preview = finish === "unmoved" ? "540px" : "620px";
        expect(preferred()).toBe(preview);

        localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "700");
        writes.mockClear();
        window.dispatchEvent(new StorageEvent("storage", {
          key: PANEL_WIDTH_STORAGE_KEY, storageArea: localStorage, newValue: "700",
        }));
        await el.updateComplete;
        expect(preferred()).toBe(preview);
        expect(writes).not.toHaveBeenCalled();

        pointer(finish === "cancel" ? "pointercancel" : "pointerup", finish === "unmoved" ? 700 : 620);
        await el.updateComplete;
        if (finish === "commit") {
          expect(preferred()).toBe("620px");
          expect(writes).toHaveBeenCalledExactlyOnceWith(PANEL_WIDTH_STORAGE_KEY, "620");
        } else {
          expect(preferred()).toBe("700px");
          expect(writes).not.toHaveBeenCalled();
        }
      } finally {
        writes.mockRestore();
        localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY);
      }
    },
  );

  it.each(["pointercancel", "lostpointercapture", "overlay", "closed"] as const)(
    "abandons a partial resize on %s without persisting or retaining its preview",
    async (end) => {
      vi.stubGlobal("innerWidth", 1440);
      localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, "540");
      const writes = vi.spyOn(Storage.prototype, "setItem");
      try {
        const { el } = await mountLayout({ workbenchOpen: true });
        const root = shadowRoot(el);
        const panel = root.querySelector<HTMLElement>(".stack-workbench")!;
        const grip = root.querySelector<HTMLElement>(".workbench-grip")!;
        root.querySelector<HTMLElement>(".row-body")!.getBoundingClientRect = () =>
          ({ width: 1440 }) as DOMRect;
        panel.getBoundingClientRect = () =>
          ({ width: Number.parseFloat(panel.style.getPropertyValue("--metre-workbench-preferred")) }) as DOMRect;
        let heldPointer: number | null = null;
        grip.setPointerCapture = (id) => { heldPointer = id; };
        grip.hasPointerCapture = (id) => id === heldPointer;
        grip.releasePointerCapture = (id) => {
          heldPointer = null;
          grip.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: id }));
        };
        grip.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, clientX: 700 }));
        grip.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 2, clientX: 600 }));
        grip.dispatchEvent(new PointerEvent("pointermove", { pointerId: 2, clientX: 500 }));
        grip.dispatchEvent(new PointerEvent("pointerup", { pointerId: 2, clientX: 500 }));
        grip.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 2 }));
        await el.updateComplete;
        expect(heldPointer).toBe(1);
        expect(panel.style.getPropertyValue("--metre-workbench-preferred")).toBe("540px");
        expect(writes).not.toHaveBeenCalled();

        grip.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 600 }));
        await el.updateComplete;
        expect(panel.style.getPropertyValue("--metre-workbench-preferred")).toBe("640px");
        if (end === "overlay" || end === "closed") {
          if (end === "overlay") {
            el.splitMode = "overlay";
          } else {
            el.workbenchOpen = false;
          }
          await el.updateComplete;
          expect(root.querySelector(".workbench-grip")).toBeNull();
          el.splitMode = "dock";
          el.workbenchOpen = true;
        } else {
          grip.dispatchEvent(new PointerEvent(end, { pointerId: 1 }));
        }
        await el.updateComplete;
        expect(heldPointer).toBeNull();
        expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe("540");
        expect(panel.style.getPropertyValue("--metre-workbench-preferred")).toBe("540px");
        expect(writes).not.toHaveBeenCalled();
      } finally {
        writes.mockRestore();
        localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY);
      }
    },
  );

  it("disconnects every observed pane even when removed before the first render", async () => {
    const observers: MockResizeObserver[] = [];
    class MockResizeObserver {
      readonly observe = vi.fn();
      readonly disconnect = vi.fn();

      constructor() {
        observers.push(this);
      }
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    const detached = document.createElement("metre-live-layout") as MetreLiveLayout;
    document.body.append(detached);
    detached.remove();
    await detached.updateComplete;
    expect(observers).toHaveLength(0);

    document.body.append(detached);
    await detached.updateComplete;
    expect(observers).toHaveLength(1);
    expect(observers[0].observe).toHaveBeenCalledTimes(3);
    detached.remove();
    expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
    document.body.append(detached);
    await detached.updateComplete;
    expect(observers).toHaveLength(2);
    expect(observers[1].observe).toHaveBeenCalledTimes(3);
  });

  it.each([[920, 221, 342, 341, 358], [1024, 240, 390, 379, 405]])(
    "supports pointer and keyboard resizing at %ipx with the sidebar open",
    async (viewport, sidebarPx, current, min, max) => {
      vi.stubGlobal("innerWidth", viewport);
      try {
        const { el } = await mountLayout({ sidebarOpen: true, workbenchOpen: true });
        const root = shadowRoot(el);
        const pane = root.querySelector<HTMLElement>(".stack-workbench")!;
        const grip = root.querySelector<HTMLElement>(".workbench-grip")!;
        root.querySelector<HTMLElement>(".row-body")!.getBoundingClientRect = () => ({ width: viewport }) as DOMRect;
        root.querySelector<HTMLElement>(".stack-sidebar")!.getBoundingClientRect = () => ({ width: sidebarPx }) as DOMRect;
        pane.getBoundingClientRect = () => ({
          width: Number.parseFloat(pane.style.getPropertyValue("--metre-workbench-preferred")) || current,
        }) as DOMRect;
        grip.setPointerCapture = () => {};
        grip.hasPointerCapture = () => false;
        el.requestUpdate();
        await el.updateComplete;
        await el.updateComplete;
        expect(grip.tabIndex).toBe(0);
        expect(root.getElementById(grip.getAttribute("aria-controls") ?? "")).toBe(pane);
        expect(grip.getAttribute("aria-valuemin")).toBe(String(min));
        expect(grip.getAttribute("aria-valuemax")).toBe(String(max));
        expect(grip.getAttribute("aria-valuenow")).toBe(String(current));

        grip.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientX: 700, pointerId: 1 }));
        grip.dispatchEvent(new PointerEvent("pointermove", { clientX: 600, pointerId: 1 }));
        grip.dispatchEvent(new PointerEvent("pointerup", { clientX: 600, pointerId: 1 }));
        await el.updateComplete;
        expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe(String(max));
        for (const [key, width] of [["Home", min], ["ArrowLeft", min + 16], ["End", max], ["ArrowRight", max - 16]] as const) {
          grip.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
          await el.updateComplete;
          await el.updateComplete;
          expect(grip.getAttribute("aria-valuenow")).toBe(String(width));
          expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe(String(width));
        }
        grip.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
        await el.updateComplete;
        expect(localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBeNull();
      } finally {
        localStorage.removeItem(PANEL_WIDTH_STORAGE_KEY);
      }
    },
  );

  it("always renders the stage stack regardless of sidebar/workbench visibility", async () => {
    const { el } = await mountLayout({ sidebarOpen: false, workbenchOpen: false });
    expect(shadowRoot(el).querySelector(".stack-stage")?.hasAttribute("hidden")).toBe(false);
  });
});

describe("metre-live-layout split-mode contract", () => {
  it("defaults to dock mode and reflects it onto the host attribute", async () => {
    const { el } = await mountLayout();
    expect(el.splitMode).toBe("dock");
    expect(el.getAttribute("split-mode")).toBe("dock");
    expect(shadowRoot(el).querySelector(".shell")?.getAttribute("data-split-mode")).toBe("dock");
  });

  it("reflects overlay mode onto both the host attribute and the inner data-split-mode hook", async () => {
    const { el } = await mountLayout({ splitMode: "overlay" });
    expect(el.getAttribute("split-mode")).toBe("overlay");
    expect(shadowRoot(el).querySelector(".shell")?.getAttribute("data-split-mode")).toBe(
      "overlay",
    );
  });
});

describe("metre-live-layout fills flex parents without percentage-height collapse", () => {
  it("makes the host a flex column so a min-height: 100vh parent can stretch it", () => {
    const host = cssRuleBody(layoutStylesCssText(), ":host");
    expect(host).toMatch(/display\s*:\s*flex\s*;/);
    expect(host).toMatch(/flex-direction\s*:\s*column\s*;/);
    expect(host).toMatch(/min-height\s*:\s*0\s*;/);
    expect(host).toMatch(/background\s*:\s*var\(--metre-bg\)\s*;/);
  });

  it("flexes the shell to fill the host instead of resolving height: 100% against an indefinite height", () => {
    const cssText = layoutStylesCssText();
    const shell = cssRuleBody(cssText, ".shell");
    expect(shell).toMatch(/flex\s*:\s*1\s+1\s+auto\s*;/);
    expect(shell).toMatch(/flex-direction\s*:\s*column\s*;/);
    expect(shell).toMatch(/min-height\s*:\s*0\s*;/);
    expect(shell).not.toMatch(/height\s*:\s*100%\s*;/);
  });
});

describe("metre-live-layout docked three-stack width fit", () => {
  const dockRule = (selector: string): string =>
    cssRuleBody(layoutStylesCssText(), `.shell[data-split-mode="dock"] ${selector}`);

  it("sizes the docked sidebar independently from the shared --metre-panel-min contract", () => {
    const sidebar = dockRule(".stack-sidebar");
    expect(sidebar).toMatch(/width\s*:\s*min\(var\(--metre-sidebar-width,\s*240px\),\s*24vw\)\s*;/);
    expect(sidebar).toMatch(/min-width\s*:\s*210px\s*;/);
    expect(sidebar).toMatch(/max-width\s*:\s*300px\s*;/);
    expect(sidebar).not.toMatch(/--metre-panel-min/);
    expect(dockRule(".stack-workbench")).toMatch(/--metre-panel-min/);
  });

  it("clamps workbench and center minimums with 37vw so 920px-1024px docks fit all three stacks", () => {
    const workbench = dockRule(".stack-workbench");
    const center = dockRule(".stack-center");
    expect(workbench).toMatch(/min-width\s*:\s*min\(var\(--metre-panel-min,\s*390px\),\s*37vw\)\s*;/);
    expect(center).toMatch(/min-width\s*:\s*min\(var\(--metre-chat-min,\s*520px\),\s*37vw\)\s*;/);

    // CSS min() resolves to the smaller operand; verify the three-stack budget at
    // each dock width assuming the sidebar's max (240px default) and workbench's
    // The preferred dock basis shrinks to its clamped minimum.
    for (const viewport of [920, 1024]) {
      const sidebarPx = Math.min(240, 0.24 * viewport);
      const workbenchPx = Math.min(390, 0.37 * viewport);
      const centerPx = Math.min(520, 0.37 * viewport);
      expect(sidebarPx + workbenchPx + centerPx).toBeLessThanOrEqual(viewport);
    }
  });

  it("keeps the center intrinsic width from shrinking the requested dock width", () => {
    expect(dockRule(".stack-center")).toMatch(/flex-basis\s*:\s*0px\s*;/);
  });

  it("preserves the 390px/520px panel minimums on 1440px+ wide screens", () => {
    const viewport = 1440;
    const wideSidebar = Math.min(240, 0.24 * viewport);
    const wideWorkbench = Math.min(390, 0.37 * viewport);
    const wideCenterMin = Math.min(520, 0.37 * viewport);
    expect(wideSidebar).toBe(240);
    expect(wideWorkbench).toBe(390);
    expect(wideCenterMin).toBe(520);
    // The dock center grows into the leftover width, so the three columns
    // tile the viewport exactly: 240 + 810 + 390 = 1440.
    expect(wideSidebar + (viewport - wideSidebar - wideWorkbench) + wideWorkbench).toBe(viewport);
    expect(dockRule(".stack-center")).toMatch(/min-width\s*:\s*min\(var\(--metre-chat-min,\s*520px\),\s*37vw\)\s*;/);
    const workbench = dockRule(".stack-workbench");
    expect(workbench).toMatch(/min-width\s*:\s*min\(var\(--metre-panel-min,\s*390px\),\s*37vw\)/);
    expect(workbench).toMatch(/--metre-workbench-preferred/);
    expect(workbench).toMatch(/calc\(\(100% - var\(--metre-sidebar-reserved, 0px\)\) \* 0\.42\)/);
    expect(dockRule(".stack-workbench")).toMatch(/max-width\s*:\s*var\(--metre-panel-max,\s*900px\)\s*;/);
  });
});

describe("metre-live-layout narrow overlay clearance contract", () => {
  it("clears the topbar and restores pointer events for docked drawers", () => {
    const cssText = layoutStylesCssText();
    const media = cssText.match(
      /@media\s*\(max-width:\s*919px\)\s*\{([\s\S]*?\.shell\[data-split-mode="overlay"\] \.stack-sidebar,[\s\S]*?\})\s*\}/,
    );
    expect(media?.[1]).toContain('.shell[data-split-mode="overlay"] .stack-sidebar,');
    expect(media?.[1]).toContain(".stack-workbench {");
    expect(media?.[1]).toMatch(/top\s*:\s*var\(--topbar-h,\s*0px\)\s*;/);
    expect(media?.[1]).toMatch(/z-index\s*:\s*var\(--metre-z-narrow-overlay,\s*60\)\s*;/);
  });

  it("keeps the topbar row above the stage but below approval overlays", () => {
    const cssText = layoutStylesCssText();
    expect(cssRuleBody(cssText, ".row-topbar")).toMatch(
      /z-index\s*:\s*var\(--metre-z-bar,\s*20\)\s*;/,
    );
    expect(cssRuleBody(cssText, ".row-composer")).toMatch(/z-index\s*:\s*10\s*;/);
  });
});

/** Every rule body inside the `(max-width: 919px)` block whose selector list ends in `selector`. */
function overlayRuleBodies(selector: string): string[] {
  const cssText = layoutStylesCssText();
  const start = cssText.search(/@media\s*\(max-width:\s*919px\)/);
  expect(start, "missing the narrow overlay media block").toBeGreaterThanOrEqual(0);
  const media = cssText.slice(start);
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Array.from(media.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g")), (m) => m[1] ?? "");
}

function someBody(bodies: readonly string[], pattern: RegExp): boolean {
  return bodies.some((body) => pattern.test(body));
}

describe("metre-live-layout narrow overlay drawers never stack on each other", () => {
  const sidebar = '.shell[data-split-mode="overlay"] .stack-sidebar';
  const workbench = '.shell[data-split-mode="overlay"] .stack-workbench';

  it("anchors the sidebar drawer to the left edge with a bounded width", () => {
    const bodies = overlayRuleBodies(sidebar);
    expect(someBody(bodies, /left\s*:\s*0\s*;/)).toBe(true);
    expect(someBody(bodies, /right\s*:\s*auto\s*;/)).toBe(true);
    expect(someBody(bodies, /width\s*:\s*min\(var\(--metre-sidebar-width,\s*240px\),\s*85vw\)\s*;/)).toBe(true);
  });

  it("anchors the workbench drawer to the right edge with a bounded width", () => {
    const bodies = overlayRuleBodies(workbench);
    expect(someBody(bodies, /right\s*:\s*0\s*;/)).toBe(true);
    expect(someBody(bodies, /left\s*:\s*auto\s*;/)).toBe(true);
    expect(someBody(bodies, /width\s*:\s*min\(360px,\s*85vw\)\s*;/)).toBe(true);
  });

  it("no longer stretches either drawer across the full width (left: 0 and right: 0 together)", () => {
    for (const selector of [sidebar, workbench]) {
      for (const body of overlayRuleBodies(selector)) {
        const fullWidth = /left\s*:\s*0\s*;/.test(body) && /right\s*:\s*0\s*;/.test(body);
        expect(fullWidth, `${selector} stretches edge to edge`).toBe(false);
      }
    }
  });

  it("paints both drawers opaque with a hairline edge so nothing shows through", () => {
    const side = overlayRuleBodies(sidebar);
    expect(someBody(side, /background\s*:\s*var\(--metre-sidebar\)\s*;/)).toBe(true);
    expect(someBody(side, /border-right\s*:\s*1px solid var\(--metre-line\)\s*;/)).toBe(true);
    const bench = overlayRuleBodies(workbench);
    expect(someBody(bench, /background\s*:\s*var\(--metre-bg\)\s*;/)).toBe(true);
    expect(someBody(bench, /border-left\s*:\s*1px solid var\(--metre-line\)\s*;/)).toBe(true);
  });

  it("hides the sidebar drawer while the workbench drawer is open, so the chat keeps its width", () => {
    const bodies = overlayRuleBodies(`:host([sidebar-open][workbench-open]) ${sidebar}`);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatch(/display\s*:\s*none\s*;/);
  });

  it("no longer squeezes three columns by capping the workbench to the sidebar's leftover room", () => {
    expect(overlayRuleBodies(`:host([sidebar-open]) ${workbench}`)).toHaveLength(0);
  });

  it("reflects sidebar-open onto the host so the cap selector can match", async () => {
    const { el } = await mountLayout({ sidebarOpen: true, workbenchOpen: true, splitMode: "overlay" });
    expect(el.hasAttribute("sidebar-open")).toBe(true);
    expect(el.hasAttribute("workbench-open")).toBe(true);
    expect(shadowRoot(el).querySelector(".shell")?.getAttribute("data-split-mode")).toBe("overlay");
  });
});

interface CssRule {
  readonly selectors: readonly string[];
  readonly body: string;
}

/** Inner text of the first `@media` block whose header matches `header`, brace-balanced. */
function mediaBlockInner(cssText: string, header: RegExp): string {
  const match = header.exec(cssText);
  expect(match, `missing media block ${String(header)}`).not.toBeNull();
  const open = cssText.indexOf("{", match?.index ?? 0);
  let depth = 0;
  for (let i = open; i < cssText.length; i += 1) {
    const ch = cssText[i];
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return cssText.slice(open + 1, i);
      }
    }
  }
  return cssText.slice(open + 1);
}

/** Flat rules of a media block, with each selector list split and whitespace-normalized. */
function mediaRules(inner: string): CssRule[] {
  const stripped = inner.replace(/\/\*[\s\S]*?\*\//g, "");
  return Array.from(stripped.matchAll(/([^{}]+)\{([^}]*)\}/g), (m) => ({
    selectors: (m[1] ?? "").split(",").map((s) => s.trim().replace(/\s+/g, " ")),
    body: m[2] ?? "",
  }));
}

const TABLET_REFLOW_HEADER = /@media\s*\(min-width:\s*600px\)\s*and\s*\(max-width:\s*919px\)/;
const NARROW_OVERLAY_HEADER = /@media\s*\(max-width:\s*919px\)/;
const SIDEBAR_INSET = /padding-left\s*:\s*min\(var\(--metre-sidebar-width,\s*240px\),\s*85vw\)\s*;/;
const CHAT_FLOOR_WIDTH = /min\(360px,\s*calc\(100%\s*-\s*360px\)\)\s*;/;
const WORKBENCH_INSET = /padding-right\s*:\s*min\(360px,\s*calc\(100%\s*-\s*360px\)\)\s*;/;

function tabletRuleFor(hostPrefix: string, target: string): CssRule | undefined {
  const selector = `${hostPrefix} .shell[data-split-mode="overlay"] ${target}`;
  return mediaRules(mediaBlockInner(layoutStylesCssText(), TABLET_REFLOW_HEADER)).find((rule) =>
    rule.selectors.includes(selector),
  );
}

describe("metre-live-layout tablet overlay reflows the chat column between open drawers", () => {
  const targets = [".stack-stage", ".row-composer"] as const;

  it("insets the stage and composer by the open sidebar drawer's width (sidebar alone)", () => {
    for (const target of targets) {
      const rule = tabletRuleFor(":host([sidebar-open]:not([workbench-open]))", target);
      expect(rule, `no sidebar-open inset for ${target}`).toBeDefined();
      expect(rule?.body).toMatch(SIDEBAR_INSET);
    }
  });

  it("insets the stage and composer by the open workbench drawer's width", () => {
    for (const target of targets) {
      const rule = tabletRuleFor(":host([workbench-open])", target);
      expect(rule, `no workbench-open inset for ${target}`).toBeDefined();
      expect(rule?.body).toMatch(WORKBENCH_INSET);
    }
  });

  it("caps the workbench drawer so the chat column always keeps at least 360px", () => {
    const rules = mediaRules(mediaBlockInner(layoutStylesCssText(), TABLET_REFLOW_HEADER));
    const bench = rules.find((rule) =>
      rule.selectors.includes('.shell[data-split-mode="overlay"] .stack-workbench'),
    );
    expect(bench, "no tablet workbench width cap").toBeDefined();
    expect(bench?.body).toMatch(new RegExp(`(^|[;\\s])width\\s*:\\s*${CHAT_FLOOR_WIDTH.source}`));
  });

  it("drops the left inset once the open workbench pushes the sidebar away", () => {
    const rules = mediaRules(mediaBlockInner(layoutStylesCssText(), TABLET_REFLOW_HEADER));
    for (const rule of rules) {
      if (rule.selectors.some((s) => s.includes("[workbench-open]") && !s.includes(":not([workbench-open])"))) {
        expect(rule.body).not.toMatch(/padding-left\s*:/);
      }
    }
  });

  it("never insets the topbar, so the hamburger button keeps its place", () => {
    const rules = mediaRules(mediaBlockInner(layoutStylesCssText(), TABLET_REFLOW_HEADER));
    for (const rule of rules) {
      expect(rule.selectors.some((s) => s.includes(".row-topbar"))).toBe(false);
    }
  });

  it("leaves phone widths (< 600px) as plain covering drawers with no reflow padding", () => {
    const rules = mediaRules(mediaBlockInner(layoutStylesCssText(), NARROW_OVERLAY_HEADER));
    for (const rule of rules) {
      const touchesCenter = rule.selectors.some(
        (s) => s.endsWith(".stack-stage") || s.endsWith(".row-composer"),
      );
      if (touchesCenter) {
        expect(rule.body).not.toMatch(/padding-(left|right)\s*:/);
      }
    }
  });
});

describe("metre-live-layout overlay pointer-events contract", () => {
  it("keeps the empty overlay layer itself transparent to clicks", () => {
    const cssText = layoutStylesCssText();
    const rule = cssText.match(/\.layer-overlay\s*\{([^}]*)\}/);
    expect(rule?.[1]).toMatch(/pointer-events\s*:\s*none\s*;/);
  });

  it("restores pointer events for overlays mounted into the overlay slot", () => {
    const cssText = layoutStylesCssText();
    const rule = cssText.match(/\.layer-overlay\s+::slotted\(\*\)\s*\{([^}]*)\}/);
    expect(rule?.[1]).toMatch(/pointer-events\s*:\s*auto\s*;/);
  });
});

describe("metre-live-layout zero !important contract", () => {
  it("never declares !important anywhere in its static styles", () => {
    const ctor = customElements.get("metre-live-layout") as typeof MetreLiveLayout | undefined;
    expect(ctor).toBeDefined();
    const styles = (ctor as unknown as { styles: { cssText: string } }).styles;
    expect(styles.cssText).not.toMatch(/!important/i);
  });
});

describe("metre-live-layout carries no third-party brand name", () => {
  it("has no banned brand string anywhere in its rendered shadow DOM", async () => {
    const { el } = await mountLayout();
    const banned = /openclaw|claude|anthropic|gpt|openai|碧翠/i;
    expect(shadowRoot(el).innerHTML).not.toMatch(banned);
  });
});


describe("phone workbench drawer background ownership in the mounted app", () => {
  // jsdom has no native Tab traversal. Assert inert on the actual flat-tree ancestors,
  // not simulated keyboard events or an assumption about CSS visibility.
  it.each([
    ["工作台", "metre-workbench-pane"],
    ["差异", "metre-diff-panel"],
    ["总谱", "metre-ensemble-board"],
    ["全部会话", "metre-all-sessions-board"],
  ] as const)("%s retains the same draft and releases its background on resize or close", async (label, paneName) => {
    await import("../metre-app.js");
    let width = 390;
    const queries = new Map<string, EventTarget & { readonly matches: boolean }>();
    function matches(query: string) {
      if (query === "(max-width: 919px)") return width <= 919;
      if (query === "(min-width: 600px)") return width >= 600;
      return false;
    }
    vi.stubGlobal("matchMedia", (query: string) => {
      let media = queries.get(query);
      if (!media) {
        media = Object.defineProperty(new EventTarget(), "matches", { get: () => matches(query) }) as EventTarget & { readonly matches: boolean };
        queries.set(query, media);
      }
      return media;
    });
    vi.stubGlobal("innerWidth", width);
    const app = document.createElement("metre-app");
    app.model = { connection: "disconnected", selectedKey: "fixture", sessions: [] };
    document.body.append(app);
    app.setComposerDraft("layout draft");
    await app.updateComplete;
    const root = app.shadowRoot!;
    const layout = root.querySelector("metre-live-layout")!;
    const topbar = root.querySelector("metre-topbar")!;
    const composer = root.querySelector("metre-composer-bar")!;
    const settle = async () => {
      await app.updateComplete;
      await Promise.all([layout.updateComplete, topbar.updateComplete, composer.updateComplete]);
    };
    await settle();
    const field = composer.shadowRoot!.querySelector("textarea")!;
    const main = layout.shadowRoot!;
    const opener = label === "全部会话"
      ? root.querySelector<HTMLButtonElement>(".sidebar-footer-all-sessions")!
      : [...topbar.shadowRoot!.querySelectorAll("button")].find(button => button.textContent?.trim() === label)!;
    const sidebar = topbar.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="切换侧边栏"]')!;
    function checkBackground(blocked: boolean) {
      for (const slot of ["stage", "composer", "topbar", "workbench", "overlay"]) {
        const host = main.querySelector<HTMLSlotElement>(`slot[name="${slot}"]`)!;
        expect(host.closest("[inert]") !== null, slot).toBe(blocked && (slot === "stage" || slot === "composer"));
      }
      expect(composer.shadowRoot!.querySelector("textarea") === field).toBe(true);
      expect(field.value).toBe("layout draft");
    }
    const resizeTo = async (next: number) => {
      const was = new Map([...queries.keys()].map(query => [query, matches(query)]));
      width = next;
      vi.stubGlobal("innerWidth", next);
      for (const [query, media] of queries) {
        if (was.get(query) !== media.matches) {
          media.dispatchEvent(Object.assign(new Event("change"), { matches: media.matches, media: query }));
        }
      }
      await settle();
    };
    checkBackground(false);
    opener.focus();
    opener.click();
    await settle();
    const pane = root.querySelector(paneName)!;
    expect(pane).not.toBeNull();
    await pane.updateComplete;
    expect(layout.workbenchOpen).toBe(true);
    expect(layout.splitMode).toBe("overlay");
    checkBackground(true);
    for (const [next, blocked, mode] of [[820, false, "overlay"], [1024, false, "dock"],
      [599.5, true, "overlay"], [600, false, "overlay"], [390, true, "overlay"]] as const) {
      await resizeTo(next);
      expect(root.querySelector(paneName) === pane).toBe(true);
      expect(layout.splitMode).toBe(mode);
      checkBackground(blocked);
    }
    const closer = label === "工作台" ? pane.shadowRoot!.querySelector<HTMLButtonElement>(".back-to-chat")! :
      label === "全部会话" ? sidebar : opener;
    closer.focus();
    closer.click();
    await settle();
    expect(layout.workbenchOpen).toBe(false);
    expect(root.querySelector(paneName)).toBeNull();
    checkBackground(false);
    expect(topbar.shadowRoot!.activeElement === (label === "全部会话" ? sidebar : opener)).toBe(true);
    if (label === "全部会话") expect(layout.sidebarOpen).toBe(true);
  });
});
