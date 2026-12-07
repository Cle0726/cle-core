/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-live-layout.ts";
import { LIVE_LAYOUT_BREAKPOINT_PX, type MetreLiveLayout } from "./metre-live-layout.ts";
import { SPLIT_BREAKPOINT } from "../panes/pane-split-store.ts";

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

describe("metre-live-layout topbar is always first", () => {
  it("renders the topbar row as the shell's first child, ahead of sidebar/stage/workbench/composer", async () => {
    const { el } = await mountLayout({ sidebarOpen: true, workbenchOpen: true });
    const shell = shadowRoot(el).querySelector(".shell");
    expect(shell?.firstElementChild?.classList.contains("row-topbar")).toBe(true);
  });

  it("keeps the topbar row out of the flexible body so growing content cannot push it down", async () => {
    const { el } = await mountLayout();
    const topbarRow = shadowRoot(el).querySelector(".row-topbar");
    const bodyRow = shadowRoot(el).querySelector(".row-body");
    expect(topbarRow?.parentElement?.classList.contains("shell")).toBe(true);
    expect(bodyRow?.contains(topbarRow)).toBe(false);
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
    expect(sidebar).toMatch(/width\s*:\s*min\(var\(--metre-sidebar-width,\s*260px\),\s*24vw\)\s*;/);
    expect(sidebar).toMatch(/min-width\s*:\s*220px\s*;/);
    expect(sidebar).toMatch(/max-width\s*:\s*320px\s*;/);
    expect(sidebar).not.toMatch(/--metre-panel-min/);
    expect(dockRule(".stack-workbench")).toMatch(/--metre-panel-min/);
  });

  it("clamps workbench and stage minimums with 37vw so 920px-1024px docks fit all three stacks", () => {
    const workbench = dockRule(".stack-workbench");
    const stage = dockRule(".stack-stage");
    expect(workbench).toMatch(/min-width\s*:\s*min\(var\(--metre-panel-min,\s*400px\),\s*37vw\)\s*;/);
    expect(stage).toMatch(/min-width\s*:\s*min\(var\(--metre-chat-min,\s*520px\),\s*37vw\)\s*;/);

    // CSS min() resolves to the smaller operand; verify the three-stack budget at
    // each dock width assuming the sidebar's max (260px default) and workbench's
    // flex basis (400px default) shrinks to its clamped minimum.
    for (const viewport of [920, 1024]) {
      const sidebarPx = Math.min(260, 0.24 * viewport);
      const workbenchPx = Math.min(400, 0.37 * viewport);
      const stagePx = Math.min(520, 0.37 * viewport);
      expect(sidebarPx + workbenchPx + stagePx).toBeLessThanOrEqual(viewport);
    }
  });

  it("preserves the 400px/520px panel minimums on 1440px+ wide screens", () => {
    const viewport = 1440;
    const wideSidebar = Math.min(260, 0.24 * viewport);
    const wideWorkbench = Math.min(400, 0.37 * viewport);
    const wideStage = Math.min(520, 0.37 * viewport);
    expect(wideSidebar).toBe(260);
    expect(wideWorkbench).toBe(400);
    expect(wideStage).toBe(520);
    expect(wideSidebar + wideWorkbench + wideStage).toBeLessThanOrEqual(viewport);
    expect(dockRule(".stack-workbench")).toMatch(/max-width\s*:\s*var\(--metre-panel-max,\s*900px\)\s*;/);
  });
});

describe("metre-live-layout overlay pointer-events contract", () => {
  function overlayStylesCssText(): string {
    const ctor = customElements.get("metre-live-layout") as typeof MetreLiveLayout | undefined;
    expect(ctor).toBeDefined();
    return (ctor as unknown as { styles: { cssText: string } }).styles.cssText;
  }

  it("keeps the empty overlay layer itself transparent to clicks", () => {
    const cssText = overlayStylesCssText();
    const rule = cssText.match(/\.layer-overlay\s*\{([^}]*)\}/);
    expect(rule?.[1]).toMatch(/pointer-events\s*:\s*none\s*;/);
  });

  it("restores pointer events for overlays mounted into the overlay slot", () => {
    const cssText = overlayStylesCssText();
    const rule = cssText.match(/\.layer-overlay\s+::slotted\(\*\)\s*\{([^}]*)\}/);
    expect(rule?.[1]).toMatch(/pointer-events\s*:\s*auto\s*;/);
  });
});

describe("metre-live-layout zero !important contract", () => {
  it("never declares !important anywhere in its static styles", () => {
    const styleSheets = Array.isArray(
      (globalThis as unknown as { MetreLiveLayoutStylesProbe?: unknown }).MetreLiveLayoutStylesProbe,
    )
      ? []
      : [];
    void styleSheets;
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
