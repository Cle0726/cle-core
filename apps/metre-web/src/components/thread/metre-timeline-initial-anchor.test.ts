/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import type { ThreadTurnItem } from "../../state/thread-store.ts";
import type { MetreTurnItem } from "./metre-turn-item.ts";
import "./metre-timeline.ts";
import type { MetreTimeline } from "./metre-timeline.ts";

const SESSION = "agent:metre:first-fixture";

function rows(threadId = SESSION): readonly ThreadTurnItem[] {
  return [1, 2, 3].map((sequence) => ({
    type: "event" as const,
    id: "ev-" + sequence,
    sequence,
    threadId,
    kind: "user_message",
    envelope: {
      sequence,
      threadId,
      kind: "user_message",
      payload: { role: "user", text: "Synthetic row " + sequence },
    },
  }));
}

async function initialEmptyTimeline(
  options: { short?: boolean; onRowsBound?: (scroll: HTMLDivElement, timeline: MetreTimeline) => void } = {},
) {
  const el = document.createElement("metre-timeline") as MetreTimeline;
  el.sessionKey = SESSION;
  el.pinStorage = null;
  document.body.append(el);
  await el.updateComplete;
  const scroll = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
  const currentRows = () => [
    ...el.shadowRoot!.querySelectorAll<MetreTurnItem>("metre-turn-item"),
  ];
  // JSDOM doesn't lay out. Replay the two heights and browser-owned anchor
  // movement observed in the hosted diagnostic (3366 / 2716 → 12262 / 9944).
  // Tie the transition to actual row bodies committing in their shadow roots.
  function height() {
    const rendered = currentRows();
    if (!rendered.length || options.short) {
      return 650;
    }
    return rendered.every((row) => row.shadowRoot?.querySelector(".message-body--user"))
      ? 12_262
      : 3366;
  }
  const ordinaryWrites: number[] = [];
  const instantCalls: ScrollToOptions[] = [];
  let top = 0;
  let modeledBrowserAnchor = false;
  let rowsBound = false;
  Object.defineProperties(scroll, {
    clientHeight: { get: () => 650, configurable: true },
    scrollHeight: { get: height, configurable: true },
    scrollTop: {
      get: () => {
        const currentHeight = height();
        if (!rowsBound && currentHeight === 3366) {
          rowsBound = true;
          queueMicrotask(() => options.onRowsBound?.(scroll, el));
        }
        if (modeledBrowserAnchor && top === 2716 && currentHeight === 12_262) {
          top = 9944;
        }
        return top;
      },
      set: (value: number) => {
        ordinaryWrites.push(value);
        const currentHeight = height();
        top = Math.max(0, Math.min(value, currentHeight - 650));
        modeledBrowserAnchor ||= currentHeight === 3366 && top === 2716;
      },
      configurable: true,
    },
  });
  Object.defineProperty(scroll, "scrollTo", {
    value: (request: ScrollToOptions) => {
      instantCalls.push(request);
      top = Math.max(0, Math.min(request.top ?? 0, height() - 650));
    },
    configurable: true,
  });
  async function settle() {
    await el.updateComplete;
    await Promise.all(currentRows().map((row) => row.updateComplete));
    await el.updateComplete;
  }
  return { el, scroll, settle, ordinaryWrites, instantCalls };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("metre-timeline first async content anchoring", () => {
  it("defers provisional scroll and places untouched history instantly after row commit", async () => {
    const { el, scroll, settle, ordinaryWrites, instantCalls } = await initialEmptyTimeline();
    el.items = rows();
    await settle();
    expect(scroll.scrollHeight).toBe(12_262);
    expect(scroll.scrollTop).toBe(11_612);
    expect(ordinaryWrites).toEqual([]);
    expect(instantCalls).toEqual([{ top: 12_262, behavior: "instant" }]);
  });

  it("also defers incidental renders while the elected placement is pending", async () => {
    const { el, settle, ordinaryWrites, instantCalls } = await initialEmptyTimeline({
      onRowsBound: (_scroll, timeline) => timeline.requestUpdate(),
    });
    el.items = rows();
    await settle();
    expect(ordinaryWrites).toEqual([]);
    expect(instantCalls).toEqual([{ top: 12_262, behavior: "instant" }]);
  });

  it("leaves an unscrollable initial history where it is", async () => {
    const { el, scroll, settle, ordinaryWrites, instantCalls } = await initialEmptyTimeline({ short: true });
    el.items = rows();
    await settle();
    expect(scroll.scrollHeight).toBe(650);
    expect(scroll.scrollTop).toBe(0);
    expect(ordinaryWrites).toEqual([]);
    expect(instantCalls).toEqual([]);
  });

  it("does not finish the correction after the reader uses a pointer before child settlement", async () => {
    const { el, scroll, settle, instantCalls } = await initialEmptyTimeline({
      onRowsBound: (port) => port.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    });
    el.items = rows();
    await settle();
    expect(scroll.scrollTop).toBe(0);
    expect(instantCalls).toEqual([]);
  });

  it("does not override a changed scroll offset during first content commit", async () => {
    const { el, scroll, settle, instantCalls } = await initialEmptyTimeline({
      onRowsBound: (port) => {
        port.scrollTop = 600;
        port.dispatchEvent(new Event("scroll"));
      },
    });
    el.items = rows();
    await settle();
    expect(scroll.scrollTop).toBe(600);
    expect(instantCalls).toEqual([]);
  });

  it("leaves an explicit restore in a replacement session during the pending placement alone", async () => {
    const nextSession = "agent:metre:restored-fixture";
    const { el, scroll, settle, instantCalls } = await initialEmptyTimeline({
      onRowsBound: (port, timeline) => {
        timeline.sessionKey = nextSession;
        timeline.items = rows(nextSession);
        port.scrollTop = 600;
        port.dispatchEvent(new Event("scroll"));
      },
    });
    el.items = rows();
    await settle();
    expect(el.sessionKey).toBe(nextSession);
    expect(scroll.scrollTop).toBe(600);
    expect(instantCalls).toEqual([]);
  });

  it("keeps an intentional Back to Bottom click on the ordinary motion path", async () => {
    const { el, scroll, settle, ordinaryWrites, instantCalls } = await initialEmptyTimeline();
    el.items = rows();
    await settle();
    scroll.scrollTop = 600;
    scroll.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    el.shadowRoot!.querySelector<HTMLButtonElement>(".back-to-bottom")!.click();
    expect(scroll.scrollTop).toBe(11_612);
    expect(ordinaryWrites.at(-1)).toBe(12_262);
    expect(instantCalls).toEqual([{ top: 12_262, behavior: "instant" }]);
  });

  it("does not replay an initial correction into a later reading position or session switch", async () => {
    const { el, scroll, settle } = await initialEmptyTimeline();
    el.items = rows();
    await settle();
    scroll.scrollTop = 600;
    scroll.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    const next = rows().slice(1);
    el.items = next;
    await settle();
    expect(scroll.scrollTop).toBe(600);
    el.sessionKey = "agent:metre:other-fixture";
    el.items = rows(el.sessionKey);
    await settle();
    expect(scroll.scrollTop).toBe(600);
  });
});
