/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-telemetry-bar.ts";
import {
  MetreTelemetryCompactEvent,
  MetreTelemetryOpenUsageEvent,
  type MetreTelemetryBar,
} from "./metre-telemetry-bar.ts";
import { contextCapacityOf, type ContextCapacity } from "./context.ts";
import type { LatencySummary } from "./latency.ts";
import type { UsageTotals } from "./usage.ts";

interface MountOptions {
  context?: ContextCapacity | null;
  latency?: LatencySummary | null;
  usage?: UsageTotals | null;
  compact?: boolean;
}

async function mountBar(options: MountOptions = {}): Promise<{ container: HTMLDivElement; el: MetreTelemetryBar }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-telemetry-bar
      .context=${options.context ?? null}
      .latency=${options.latency ?? null}
      .usage=${options.usage ?? null}
      ?compact=${options.compact ?? false}
    ></metre-telemetry-bar>`,
    container,
  );
  const el = container.querySelector("metre-telemetry-bar") as MetreTelemetryBar;
  await el.updateComplete;
  return { container, el };
}

function bar(el: MetreTelemetryBar): HTMLDivElement | null {
  return el.shadowRoot!.querySelector(".bar");
}

function compactTrigger(el: MetreTelemetryBar): HTMLButtonElement | null {
  return el.shadowRoot!.querySelector("button.compact-trigger");
}

function usageButton(el: MetreTelemetryBar): HTMLButtonElement | null {
  return el.shadowRoot!.querySelector("button.usage-button");
}

function contextSegment(el: MetreTelemetryBar): HTMLSpanElement | null {
  return el.shadowRoot!.querySelector('.segment[role="status"]');
}

function lowCapacity(): ContextCapacity {
  return contextCapacityOf(1000, 10000)!;
}

function highCapacity(): ContextCapacity {
  return contextCapacityOf(9500, 10000, {
    compactionBudget: { window: 10000, threshold: 9000, triggerRatio: 0.9 },
  })!;
}

function midCapacity(): ContextCapacity {
  return contextCapacityOf(6000, 10000)!;
}

function latencySummary(overrides: Partial<LatencySummary> = {}): LatencySummary {
  return {
    sampleCount: 3,
    avgFirstTokenMs: 420,
    avgTotalMs: 2100,
    p95TotalMs: 3000,
    ...overrides,
  };
}

function usageTotals(overrides: Partial<UsageTotals> = {}): UsageTotals {
  return {
    input: 12000,
    output: 3000,
    cacheRead: 8000,
    cacheWrite: 500,
    costUsd: 0.42,
    ...overrides,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-telemetry-bar empty state", () => {
  it("renders nothing when context, latency and usage are all null", async () => {
    const { el } = await mountBar();

    expect(bar(el)).toBeNull();
    expect(el.shadowRoot!.querySelector(".segment")).toBeNull();
    expect(el.shadowRoot!.querySelector("button")).toBeNull();
  });

  it("hides the latency segment when the sample count is zero (no 0ms noise)", async () => {
    const { el } = await mountBar({ latency: latencySummary({ sampleCount: 0, avgTotalMs: null, avgFirstTokenMs: null }) });

    expect(el.shadowRoot!.textContent).not.toContain("0ms");
    expect(el.shadowRoot!.textContent).not.toContain("NaN");
    expect(el.shadowRoot!.textContent).not.toContain("undefined");
  });

  it("hides the usage segment when both token totals and cost are zero/null", async () => {
    const { el } = await mountBar({ usage: usageTotals({ input: 0, output: 0, costUsd: null }) });

    expect(usageButton(el)).toBeNull();
  });

  it("renders the context segment alone without the latency or usage segments", async () => {
    const { el } = await mountBar({ context: lowCapacity() });

    expect(bar(el)).not.toBeNull();
    expect(contextSegment(el)).not.toBeNull();
    expect(usageButton(el)).toBeNull();
  });
});

describe("metre-telemetry-bar normal (low watermark) state", () => {
  it("shows the plain muted watermark class and percent, with no compact-context trigger", async () => {
    const { el } = await mountBar({ context: lowCapacity() });

    const segment = contextSegment(el)!;
    expect(segment.classList.contains("watermark-low")).toBe(true);
    expect(segment.textContent).toContain("10%");
    expect(compactTrigger(el)).toBeNull();
  });
});

describe("metre-telemetry-bar mid watermark state", () => {
  it("switches to the mid warning class but still shows no compaction trigger", async () => {
    const { el } = await mountBar({ context: midCapacity() });

    const segment = contextSegment(el)!;
    expect(segment.classList.contains("watermark-mid")).toBe(true);
    expect(compactTrigger(el)).toBeNull();
  });
});

describe("compaction warnings follow the displayed context window", () => {
  it("clears a previous model's warning without losing the current session's usage", async () => {
    const previousBudget = { window: 100_000, threshold: 90_000, triggerRatio: 0.9 };
    const { el } = await mountBar({
      context: contextCapacityOf(90_000, 100_000, { compactionBudget: previousBudget }),
    });
    expect(compactTrigger(el)).not.toBeNull();

    // The model window changed before its new budget arrived.
    for (const [used, percent, tier] of [[90_000, 45, "low"], [120_000, 60, "mid"]] as const) {
      el.context = contextCapacityOf(used, 200_000, { approximate: true, compactionBudget: previousBudget });
      await el.updateComplete;
      const status = contextSegment(el)!;
      expect(status.textContent).toContain(`${percent}% (约)`);
      expect(status.classList.contains(`watermark-${tier}`)).toBe(true);
      expect(status.title).not.toContain("90%");
      expect(compactTrigger(el)).toBeNull();
    }

    el.context = contextCapacityOf(170_000, 200_000, {
      compactionBudget: { window: 200_000, threshold: 180_000, triggerRatio: 0.9 },
    });
    await el.updateComplete;
    expect(contextSegment(el)!.title).toContain("90%");
    expect(compactTrigger(el)).not.toBeNull();
  });
});

describe("metre-telemetry-bar high watermark (near auto-compaction) state", () => {
  it("shows the danger watermark class and a compaction trigger button", async () => {
    const { el } = await mountBar({ context: highCapacity() });

    const segment = contextSegment(el)!;
    expect(segment.classList.contains("watermark-high")).toBe(true);
    expect(compactTrigger(el)).not.toBeNull();
  });

  it.each([null, lowCapacity(), midCapacity()])("ignores stale compaction clicks for %o", async (next) => {
    const { el } = await mountBar({ context: highCapacity() });
    const handler = vi.fn();
    el.addEventListener(MetreTelemetryCompactEvent.eventType, handler);
    el.context = next;
    compactTrigger(el)!.click();
    expect(handler).not.toHaveBeenCalled();
    await el.updateComplete;
    expect(compactTrigger(el)).toBeNull();

    el.context = highCapacity();
    await el.updateComplete;
    compactTrigger(el)!.click();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("dispatches a bubbling, composed metre-telemetry-compact event when the trigger is clicked", async () => {
    const { el } = await mountBar({ context: highCapacity() });
    const handler = vi.fn();
    document.body.addEventListener(MetreTelemetryCompactEvent.eventType, handler);

    compactTrigger(el)!.click();

    expect(handler).toHaveBeenCalledOnce();
    const event = handler.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

describe("metre-telemetry-bar latency rendering", () => {
  it("renders the averaged first-token and total latency when samples exist", async () => {
    const { el } = await mountBar({ latency: latencySummary({ avgFirstTokenMs: 420, avgTotalMs: 2100 }) });

    const text = el.shadowRoot!.textContent ?? "";
    expect(text).toContain("420ms");
    expect(text).toContain("2.1s");
  });

  it("omits the first-token figure in compact mode, showing only the total", async () => {
    const { el } = await mountBar({ latency: latencySummary({ avgFirstTokenMs: 420, avgTotalMs: 2100 }), compact: true });

    const text = el.shadowRoot!.textContent ?? "";
    expect(text).not.toContain("420ms");
    expect(text).toContain("2.1s");
  });
});

describe("metre-telemetry-bar usage rendering and event", () => {
  it("renders a combined token count and cost label", async () => {
    const { el } = await mountBar({ usage: usageTotals({ input: 12000, output: 3000, costUsd: 0.42 }) });

    const button = usageButton(el)!;
    expect(button.textContent).toContain("15K");
    expect(button.textContent).toContain("$0.42");
  });

  it("shows only the token count in compact mode", async () => {
    const { el } = await mountBar({ usage: usageTotals({ input: 12000, output: 3000 }), compact: true });

    const button = usageButton(el)!;
    expect(button.textContent?.trim()).toBe("15K");
  });

  it("dispatches a bubbling, composed metre-telemetry-open-usage event when the usage region is clicked", async () => {
    const { el } = await mountBar({ usage: usageTotals() });
    const handler = vi.fn();
    document.body.addEventListener(MetreTelemetryOpenUsageEvent.eventType, handler);

    usageButton(el)!.click();

    expect(handler).toHaveBeenCalledOnce();
    const event = handler.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("still shows the usage region when only a cost is known and token totals are zero", async () => {
    const { el } = await mountBar({ usage: usageTotals({ input: 0, output: 0, costUsd: 0.01 }) });

    expect(usageButton(el)).not.toBeNull();
  });
});

describe("metre-telemetry-bar compact mode layout", () => {
  it("applies the compact class to the root bar when the compact attribute is set", async () => {
    const { el } = await mountBar({ context: lowCapacity(), compact: true });

    expect(bar(el)!.classList.contains("compact")).toBe(true);
  });

  it("does not apply the compact class when the attribute is absent", async () => {
    const { el } = await mountBar({ context: lowCapacity(), compact: false });

    expect(bar(el)!.classList.contains("compact")).toBe(false);
  });

  it("shows a bare percent (no 上下文 label prefix) for the context segment in compact mode", async () => {
    const { el } = await mountBar({ context: lowCapacity(), compact: true });

    expect(contextSegment(el)!.textContent).not.toContain("上下文");
    expect(contextSegment(el)!.textContent).toContain("10%");
  });
});

describe("metre-telemetry-bar hygiene", () => {
  it("never emits !important anywhere in its stylesheet", () => {
    const ctor = customElements.get("metre-telemetry-bar") as unknown as { styles: unknown };
    const css = String(ctor.styles);
    expect(css).not.toContain("!important");
    expect(css).toContain("prefers-reduced-motion");
  });

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mountBar({
      context: highCapacity(),
      latency: latencySummary(),
      usage: usageTotals(),
    });

    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });
});
