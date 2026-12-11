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
  options: { short?: boolean; onPlacement?: (el: HTMLDivElement) => void } = {},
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
  // JSDOM doesn't lay out. Model only the earlier/later clamp, keyed to the
  // real shadow roots committing their first message bubbles. The old
  // provisional height below is a surrogate, not a measured browser height.
  function height() {
    const rendered = currentRows();
    if (!rendered.length || options.short) {
      return 650;
    }
    return rendered.every((row) => row.shadowRoot?.querySelector(".message-body--user"))
      ? 12_262
      : 10_594;
  }
  let top = 0;
  let placed = false;
  Object.defineProperties(scroll, {
    clientHeight: { get: () => 650, configurable: true },
    scrollHeight: { get: height, configurable: true },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, height() - 650));
        if (!placed && top > 0) {
          placed = true;
          queueMicrotask(() => options.onPlacement?.(scroll));
        }
      },
      configurable: true,
    },
  });
  async function settle() {
    await el.updateComplete;
    await Promise.all(currentRows().map((row) => row.updateComplete));
    await el.updateComplete;
  }
  return { el, scroll, settle };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("metre-timeline first async content anchoring", () => {
  it("settles first untouched history after the actual row elements commit", async () => {
    const { el, scroll, settle } = await initialEmptyTimeline();
    el.items = rows();
    await settle();
    expect(scroll.scrollHeight).toBe(12_262);
    expect(scroll.scrollTop).toBe(11_612);
  });

  it("leaves an unscrollable initial history where it is", async () => {
    const { el, scroll, settle } = await initialEmptyTimeline({ short: true });
    el.items = rows();
    await settle();
    expect(scroll.scrollHeight).toBe(650);
    expect(scroll.scrollTop).toBe(0);
  });

  it("does not finish the correction after the reader uses a pointer before child settlement", async () => {
    const { el, scroll, settle } = await initialEmptyTimeline({
      onPlacement: (port) => port.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    });
    el.items = rows();
    await settle();
    expect(scroll.scrollTop).toBe(9_944);
  });

  it("does not override a changed scroll offset during first content commit", async () => {
    const { el, scroll, settle } = await initialEmptyTimeline({
      onPlacement: (port) => {
        port.scrollTop = 600;
        port.dispatchEvent(new Event("scroll"));
      },
    });
    el.items = rows();
    await settle();
    expect(scroll.scrollTop).toBe(600);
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
