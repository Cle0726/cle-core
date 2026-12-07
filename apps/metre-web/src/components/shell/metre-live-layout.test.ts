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
