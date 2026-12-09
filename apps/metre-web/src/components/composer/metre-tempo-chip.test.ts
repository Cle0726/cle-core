/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-tempo-chip.ts";
import { MetreTempoChip, MetreTempoChangeEvent } from "./metre-tempo-chip.ts";
import { TEMPO_PERIOD_MS, TEMPO_TIER_LABEL, TEMPO_TIER_ORDER, type TempoTier } from "./composer-tempo.ts";

async function mount(tier: TempoTier = "off"): Promise<{ container: HTMLDivElement; el: MetreTempoChip }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-tempo-chip .tier=${tier}></metre-tempo-chip>`, container);
  const el = container.querySelector("metre-tempo-chip") as MetreTempoChip;
  await el.updateComplete;
  return { container, el };
}

function trigger(el: MetreTempoChip): HTMLButtonElement {
  return el.shadowRoot!.querySelector(".trigger") as HTMLButtonElement;
}

function popover(el: MetreTempoChip): HTMLElement | null {
  return el.shadowRoot!.querySelector("#metre-tempo-popover");
}

async function open(el: MetreTempoChip): Promise<void> {
  trigger(el).click();
  await el.updateComplete;
}

function keydown(el: MetreTempoChip, key: string): void {
  popover(el)!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-tempo-chip", () => {
  it("only offers active model tiers and leaves controlled selection to the host", async () => {
    const { el } = await mount("low");
    el.controlled = true;
    el.inherited = true;
    el.allowed = ["off", "low", "high"];
    await el.updateComplete;
    expect(trigger(el).textContent).toContain("默认");
    const picks: TempoTier[] = [];
    el.addEventListener(MetreTempoChangeEvent.eventType, (event) => picks.push(event.detail.tier));
    await open(el);
    expect(popover(el)?.getAttribute("aria-valuemax")).toBe("2");
    keydown(el, "End");
    keydown(el, "Enter");
    await el.updateComplete;
    expect(picks).toEqual(["high"]);
    expect(el.tier).toBe("low");
    expect(trigger(el).textContent).toContain("默认");
    el.disabled = true;
    await el.updateComplete;
    await open(el);
    expect(popover(el)).toBeNull();
  });

  describe("trigger rendering across all 9 tiers", () => {
    for (const tier of TEMPO_TIER_ORDER) {
      it(`renders the ${tier} tier's label and period`, async () => {
        const { el } = await mount(tier);
        const btn = trigger(el);
        expect(btn.textContent).toContain(TEMPO_TIER_LABEL[tier]);
        expect(btn.getAttribute("style")).toContain(`--metre-tempo-period: ${TEMPO_PERIOD_MS[tier]}ms`);

        const dot = el.shadowRoot!.querySelector(".dot")!;
        if (tier === "off") {
          expect(dot.hasAttribute("data-pulse")).toBe(false);
        } else {
          expect(dot.hasAttribute("data-pulse")).toBe(true);
        }
      });
    }
  });

  it("starts collapsed with aria-expanded false and no popover rendered", async () => {
    const { el } = await mount("medium");
    expect(trigger(el).getAttribute("aria-expanded")).toBe("false");
    expect(popover(el)).toBeNull();
  });

  it("opens the popover on trigger click with role=slider and correct aria-valuetext", async () => {
    const { el } = await mount("medium");
    await open(el);

    expect(trigger(el).getAttribute("aria-expanded")).toBe("true");
    const pop = popover(el);
    expect(pop).not.toBeNull();
    expect(pop!.getAttribute("role")).toBe("slider");
    expect(pop!.getAttribute("aria-valuetext")).toBe("Andante · 中思考");
    expect(pop!.getAttribute("aria-valuemin")).toBe("0");
    expect(pop!.getAttribute("aria-valuemax")).toBe(String(TEMPO_TIER_ORDER.length - 1));
  });

  it("closes again on a second trigger click without committing a change", async () => {
    const { el } = await mount("low");
    await open(el);
    trigger(el).click();
    await el.updateComplete;

    expect(trigger(el).getAttribute("aria-expanded")).toBe("false");
    expect(popover(el)).toBeNull();
    expect(el.tier).toBe("low");
  });

  it("steps forward with ArrowRight and updates aria-valuetext", async () => {
    const { el } = await mount("low");
    await open(el);

    keydown(el, "ArrowRight");
    await el.updateComplete;

    expect(popover(el)!.getAttribute("aria-valuetext")).toBe("Andante · 中思考");
  });

  it("steps backward with ArrowLeft and updates aria-valuetext", async () => {
    const { el } = await mount("medium");
    await open(el);

    keydown(el, "ArrowLeft");
    await el.updateComplete;

    expect(popover(el)!.getAttribute("aria-valuetext")).toBe("Andante · 低思考");
  });

  it("clamps at the top edge: ArrowRight on the last tier (ultra) stays on ultra", async () => {
    const { el } = await mount("ultra");
    await open(el);

    keydown(el, "ArrowRight");
    await el.updateComplete;

    expect(popover(el)!.getAttribute("aria-valuenow")).toBe(String(TEMPO_TIER_ORDER.length - 1));
  });

  it("clamps at the bottom edge: ArrowLeft on the first tier (off) stays on off", async () => {
    const { el } = await mount("off");
    await open(el);

    keydown(el, "ArrowLeft");
    await el.updateComplete;

    expect(popover(el)!.getAttribute("aria-valuenow")).toBe("0");
  });

  it("jumps to the first tier on Home", async () => {
    const { el } = await mount("xhigh");
    await open(el);

    keydown(el, "Home");
    await el.updateComplete;

    expect(popover(el)!.getAttribute("aria-valuenow")).toBe("0");
  });

  it("jumps to the last tier on End", async () => {
    const { el } = await mount("minimal");
    await open(el);

    keydown(el, "End");
    await el.updateComplete;

    expect(popover(el)!.getAttribute("aria-valuenow")).toBe(String(TEMPO_TIER_ORDER.length - 1));
  });

  it("closes on Escape without committing and returns focus to the trigger", async () => {
    const { el } = await mount("low");
    await open(el);
    keydown(el, "ArrowRight");
    await el.updateComplete;

    let fired = false;
    el.addEventListener(MetreTempoChangeEvent.eventType, () => {
      fired = true;
    });

    keydown(el, "Escape");
    await el.updateComplete;

    expect(popover(el)).toBeNull();
    expect(el.tier).toBe("low");
    expect(fired).toBe(false);
    expect(el.shadowRoot!.activeElement).toBe(trigger(el));
  });

  it("commits on Enter and dispatches metre-tempo-change with the new tier", async () => {
    const { el } = await mount("low");
    await open(el);
    keydown(el, "ArrowRight");
    await el.updateComplete;

    let detail: { tier: TempoTier } | undefined;
    el.addEventListener(MetreTempoChangeEvent.eventType, (event) => {
      detail = (event as MetreTempoChangeEvent).detail;
    });

    keydown(el, "Enter");
    await el.updateComplete;

    expect(popover(el)).toBeNull();
    expect(el.tier).toBe("medium");
    expect(detail).toEqual({ tier: "medium" });
  });

  it("commits on Space the same way as Enter", async () => {
    const { el } = await mount("off");
    await open(el);
    keydown(el, "ArrowRight");
    await el.updateComplete;

    let detail: { tier: TempoTier } | undefined;
    el.addEventListener(MetreTempoChangeEvent.eventType, (event) => {
      detail = (event as MetreTempoChangeEvent).detail;
    });

    keydown(el, " ");
    await el.updateComplete;

    expect(el.tier).toBe("minimal");
    expect(detail).toEqual({ tier: "minimal" });
  });

  it("does not dispatch metre-tempo-change when committing with no actual tier change", async () => {
    const { el } = await mount("medium");
    await open(el);

    let fired = false;
    el.addEventListener(MetreTempoChangeEvent.eventType, () => {
      fired = true;
    });

    keydown(el, "Enter");
    await el.updateComplete;

    expect(el.tier).toBe("medium");
    expect(fired).toBe(false);
  });

  it("re-opening the popover resets the pending tier back to the committed tier", async () => {
    const { el } = await mount("low");
    await open(el);
    keydown(el, "ArrowRight");
    keydown(el, "ArrowRight");
    await el.updateComplete;
    keydown(el, "Escape");
    await el.updateComplete;

    await open(el);
    expect(popover(el)!.getAttribute("aria-valuetext")).toBe("Andante · 低思考");
  });

  it("declares the OS-level prefers-reduced-motion fallback that disables the pulse animation", () => {
    const cssText = MetreTempoChip.styles.toString();
    expect(cssText).toMatch(/@media \(prefers-reduced-motion:\s*reduce\)/);
    expect(cssText).toContain("animation: none");
  });

  it("honors the host-level data-reduce-motion override independent of the OS media query", () => {
    const cssText = MetreTempoChip.styles.toString();
    expect(cssText).toContain(':host([data-reduce-motion]) .dot[data-pulse]');
  });

  it("references only CSS custom properties for color, never a hardcoded brand hex", () => {
    const cssText = MetreTempoChip.styles.toString();
    expect(cssText).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
