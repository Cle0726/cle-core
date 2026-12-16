/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-timeline.ts";
import { isScrolledAwayFromBottom, type MetreTimeline } from "./metre-timeline.ts";
import type { MetreTurnItem } from "./metre-turn-item.ts";
import type { ThreadTurnItem } from "../../state/thread-store.ts";

function makeEventItem(sequence: number): ThreadTurnItem {
  return {
    type: "event",
    id: `ev-${sequence}`,
    sequence,
    threadId: "t1",
    kind: "assistant_message",
    envelope: {
      sequence,
      threadId: "t1",
      kind: "assistant_message",
      payload: `item-${sequence}`,
    },
  };
}

async function mountTimeline(
  items: readonly ThreadTurnItem[] = [],
): Promise<{ container: HTMLDivElement; el: MetreTimeline }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-timeline .items=${items}></metre-timeline>`, container);
  const el = container.querySelector("metre-timeline") as MetreTimeline;
  await el.updateComplete;
  return { container, el };
}

/** jsdom never computes layout, so scrollHeight/clientHeight always read 0
 * unless overridden on the instance -- scrollTop, in contrast, is a plain
 * stored value jsdom already supports setting/reading. */
function stubScrollMetrics(scrollEl: HTMLDivElement, scrollHeight: number, clientHeight: number): void {
  Object.defineProperty(scrollEl, "scrollHeight", { value: scrollHeight, configurable: true });
  Object.defineProperty(scrollEl, "clientHeight", { value: clientHeight, configurable: true });
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-timeline: empty and populated rendering", () => {
  it("shows the empty placeholder and no back-to-bottom button when there are no items", async () => {
    const { el } = await mountTimeline([]);
    expect(el.shadowRoot!.querySelector(".empty")?.textContent).toBe("暂无内容");
    expect(el.shadowRoot!.querySelectorAll("metre-turn-item").length).toBe(0);
    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
  });

  it("renders one metre-turn-item per item, passing each item through unmodified", async () => {
    const items = [makeEventItem(1), makeEventItem(2), makeEventItem(3)];
    const { el } = await mountTimeline(items);
    expect(el.shadowRoot!.querySelector(".empty")).toBeNull();
    const rendered = el.shadowRoot!.querySelectorAll("metre-turn-item");
    expect(rendered.length).toBe(3);
    expect((rendered[0] as MetreTurnItem).item).toEqual(items[0]);
    expect((rendered[2] as MetreTurnItem).item).toEqual(items[2]);
  });

  it("wraps rendered items in the centered reading column, omitted entirely in the empty state", async () => {
    const { el: empty } = await mountTimeline([]);
    expect(empty.shadowRoot!.querySelector(".column")).toBeNull();

    const { el: populated } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const column = populated.shadowRoot!.querySelector(".column");
    expect(column).not.toBeNull();
    expect(column!.querySelectorAll("metre-turn-item").length).toBe(2);
  });
});

describe("metre-timeline: stylesheet", () => {
  // A single backslash before a digit (e.g. content: "\2193") is an invalid
  // template-literal escape: the cooked string is undefined, Lit's css tag
  // stringifies it to "undefined", and the live shell renders the timeline
  // with no .column padding -- assistant text flush against the sidebar.
  it("ships the real css text, including the reading column's inset and the back-to-bottom arrow", () => {
    const ctor = customElements.get("metre-timeline") as unknown as { styles: { cssText: string } };
    const cssText = String(ctor.styles.cssText);
    expect(cssText).not.toBe("undefined");
    expect(cssText).toMatch(/\.column\s*\{[^}]*max-width:\s*760px[^}]*padding:\s*20px 28px 36px/);
    expect(cssText).toContain('content: "\\2193"');
  });
});

describe("metre-timeline: scroll anchor and back-to-bottom", () => {
  it("shows the back-to-bottom button once a scroll event reports the user is away from the bottom", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 0; // distanceFromBottom = 1000 - 0 - 200 = 800, well past tolerance
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    const button = el.shadowRoot!.querySelector(".back-to-bottom");
    expect(button?.textContent?.trim()).toBe("回到底部");
  });

  it("does not show the button when the scroll position is within tolerance of the bottom", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 795; // distanceFromBottom = 1000 - 795 - 200 = 5, within the 24px tolerance
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
  });

  it("clicking back-to-bottom re-pins to the bottom, hides the button, and scrolls fully down", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 0;
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".back-to-bottom")).not.toBeNull();

    const button = el.shadowRoot!.querySelector(".back-to-bottom") as HTMLButtonElement;
    button.click();
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
    expect(scrollEl.scrollTop).toBe(1000);
  });

  it("stays pinned to the bottom and autoscrolls when new items arrive while already at the bottom", async () => {
    const { el } = await mountTimeline([makeEventItem(1)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 500, 200);
    scrollEl.scrollTop = 0;

    el.items = [makeEventItem(1), makeEventItem(2)];
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
    expect(scrollEl.scrollTop).toBe(500);
  });

  it("keeps the back-to-bottom button visible when new items arrive after the user scrolled up", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 0;
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".back-to-bottom")).not.toBeNull();

    el.items = [makeEventItem(1), makeEventItem(2), makeEventItem(3)];
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".back-to-bottom")).not.toBeNull();
  });
});

describe("metre-timeline: isScrolledAwayFromBottom (pure helper)", () => {
  it("is false when within the threshold of the bottom", () => {
    expect(isScrolledAwayFromBottom({ scrollTop: 795, scrollHeight: 1000, clientHeight: 200 }, 24)).toBe(false);
  });

  it("is true when further than the threshold from the bottom", () => {
    expect(isScrolledAwayFromBottom({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 }, 24)).toBe(true);
  });

  it("treats the exact threshold distance as still at the bottom (inclusive boundary)", () => {
    expect(isScrolledAwayFromBottom({ scrollTop: 776, scrollHeight: 1000, clientHeight: 200 }, 24)).toBe(false);
  });

  it("defaults the threshold to the component's own tolerance when omitted", () => {
    expect(isScrolledAwayFromBottom({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 })).toBe(true);
    expect(isScrolledAwayFromBottom({ scrollTop: 1000, scrollHeight: 1000, clientHeight: 200 })).toBe(false);
  });
});

describe("metre-timeline: unread count", () => {
  it("shows no unread badge while pinned to the bottom as new items arrive", async () => {
    const { el } = await mountTimeline([makeEventItem(1)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 500, 200);
    scrollEl.scrollTop = 0;

    el.items = [makeEventItem(1), makeEventItem(2)];
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
    expect(el.shadowRoot!.querySelector(".unread-badge")).toBeNull();
  });

  it("accumulates an unread count for items that arrive while locked away from the bottom", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 0;
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".back-to-bottom")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".unread-badge")).toBeNull();

    el.items = [makeEventItem(1), makeEventItem(2), makeEventItem(3)];
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".unread-badge")?.textContent?.trim()).toBe("1");

    el.items = [makeEventItem(1), makeEventItem(2), makeEventItem(3), makeEventItem(4)];
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".unread-badge")?.textContent?.trim()).toBe("2");
  });

  it("counts fresh rows in a same-sized snapshot while the passive view reads above the bottom", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2), makeEventItem(3)]);
    el.sessionKey = "t1";
    el.pinStorage = null;
    await el.updateComplete;
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 100;
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    const fresh = [makeEventItem(3), makeEventItem(4), makeEventItem(5)];
    el.items = fresh;
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".unread-badge")?.textContent?.trim()).toBe("2");
    expect(scrollEl.scrollTop).toBe(100);

    // Same latest retained rows again (e.g. an empty follow-up replay) never double-count.
    el.items = [...fresh];
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".unread-badge")?.textContent?.trim()).toBe("2");
  });

  it("clears the unread count when back-to-bottom is clicked", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 0;
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    el.items = [makeEventItem(1), makeEventItem(2), makeEventItem(3)];
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".unread-badge")?.textContent?.trim()).toBe("1");

    const button = el.shadowRoot!.querySelector(".back-to-bottom") as HTMLButtonElement;
    button.click();
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
    expect(el.shadowRoot!.querySelector(".unread-badge")).toBeNull();
  });

  it("clears the unread count once the user manually scrolls back to the bottom", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 0;
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    el.items = [makeEventItem(1), makeEventItem(2), makeEventItem(3)];
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".unread-badge")?.textContent?.trim()).toBe("1");

    scrollEl.scrollTop = 800; // distanceFromBottom = 1000 - 800 - 200 = 0, at the bottom
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
    expect(el.shadowRoot!.querySelector(".unread-badge")).toBeNull();
  });

  it("resets the stale unread count when the item list shrinks while locked away from the bottom (session switch)", async () => {
    const { el } = await mountTimeline([makeEventItem(1), makeEventItem(2)]);
    const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
    stubScrollMetrics(scrollEl, 1000, 200);
    scrollEl.scrollTop = 0;
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    el.items = [makeEventItem(1), makeEventItem(2), makeEventItem(3)];
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".unread-badge")?.textContent?.trim()).toBe("1");

    // Switching to a different, shorter session's item list -- not new unread
    // messages, so the stale badge from the old session must not survive.
    el.items = [makeEventItem(101)];
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".unread-badge")).toBeNull();
  });
});

describe("metre-timeline: background jobs strip (W3)", () => {
  it("omits the background strip when backgroundJobs is empty and renders active jobs when populated", async () => {
    const { el } = await mountTimeline([makeEventItem(1)]);
    expect(el.shadowRoot!.querySelector('[data-testid="timeline-background-strip"]')).toBeNull();

    el.backgroundJobs = [
      { jobId: "job-1", detail: "编译任务", startedAt: 100 },
      { jobId: "job-2", startedAt: 200 },
    ];
    await el.updateComplete;

    const strip = el.shadowRoot!.querySelector('[data-testid="timeline-background-strip"]');
    expect(strip).not.toBeNull();
    expect(strip?.getAttribute("role")).toBe("status");
    expect(strip?.textContent).toContain("后台任务（2）");
    expect(strip?.textContent).toContain("job-1 · 编译任务");
    expect(strip?.textContent).toContain("job-2");
  });
});

describe("metre-timeline styles (VP-EMPTY)", () => {
  it("keeps a real stylesheet: the arrow escape must not void the css template", async () => {
    const { MetreTimeline } = await import("./metre-timeline.ts");
    const styles = MetreTimeline.styles as { cssText: string };
    // A bare backslash-digit escape inside css`` makes the cooked string
    // undefined, so Lit adopted a sheet whose whole text was "undefined".
    expect(styles.cssText.trim()).not.toBe("undefined");
    expect(styles.cssText).toContain(".empty");
    expect(styles.cssText).toContain("max-width: 760px");
    expect(styles.cssText).toContain(`content: "${String.fromCharCode(92)}2193"`);
  });

  it("renders the empty copy inside the centred empty block", async () => {
    const { container, el } = await mountTimeline([]);
    const empty = el.shadowRoot?.querySelector(".scroll > .empty");
    expect(empty?.textContent?.trim()).toBe("暂无内容");
    container.remove();
  });
});
