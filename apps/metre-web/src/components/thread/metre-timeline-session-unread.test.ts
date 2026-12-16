/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { MetreTimeline } from "./metre-timeline.ts";
import type { ThreadTurnItem } from "../../state/thread-store.ts";

function row(threadId: string, sequence: number): ThreadTurnItem {
  return {
    type: "event",
    id: "ev-" + sequence,
    sequence,
    threadId,
    kind: "assistant_message",
    envelope: { threadId, sequence, kind: "assistant_message", payload: { text: "row " + sequence } },
  };
}
function rows(threadId: string, count: number): ThreadTurnItem[] {
  return Array.from({ length: count }, (_, index) => row(threadId, index + 1));
}
const badge = (el: MetreTimeline) =>
  el.shadowRoot?.querySelector(".unread-badge")?.textContent?.trim() ?? null;

async function readingA() {
  const el = new MetreTimeline();
  el.pinStorage = null;
  el.sessionKey = "A";
  el.items = rows("A", 2);
  document.body.append(el);
  await el.updateComplete;
  const viewport = el.shadowRoot!.querySelector<HTMLDivElement>(".scroll")!;
  Object.defineProperties(viewport, {
    scrollHeight: { value: 1200, configurable: true },
    clientHeight: { value: 200, configurable: true },
  });
  viewport.scrollTop = 100;
  viewport.dispatchEvent(new Event("scroll"));
  await el.updateComplete;
  el.items = rows("A", 3);
  await el.updateComplete;
  expect(badge(el)).toBe("1");
  return { el, viewport };
}

afterEach(() => {
  document.body.replaceChildren();
});

it.each([3, 6])("does not transfer the old badge to a new conversation with %i existing rows", async (size) => {
  const { el, viewport } = await readingA();
  el.sessionKey = "B";
  el.items = rows("B", size);
  await el.updateComplete;
  expect(badge(el)).toBeNull();
  expect(viewport.scrollTop).toBe(100);
  el.items = [...el.items, row("B", size + 1)];
  await el.updateComplete;
  expect(badge(el)).toBe("1");
});

it("resets on selection, even if the prior rows are still painted and the new history arrives later", async () => {
  const { el } = await readingA();
  el.sessionKey = "B";
  await el.updateComplete;
  expect(badge(el)).toBeNull();
  el.items = [];
  await el.updateComplete;
  el.items = rows("B", 6);
  await el.updateComplete;
  expect(badge(el)).toBeNull();
  el.items = [...el.items, row("B", 7)];
  await el.updateComplete;
  expect(badge(el)).toBe("1");
});
