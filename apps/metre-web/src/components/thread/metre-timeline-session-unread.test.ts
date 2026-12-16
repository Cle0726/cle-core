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

async function reading(items: readonly ThreadTurnItem[]) {
  const el = new MetreTimeline();
  el.pinStorage = null;
  el.sessionKey = "A";
  el.items = items;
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
  return { el, viewport };
}

async function readingA() {
  const { el, viewport } = await reading(rows("A", 2));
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

it.each([
  { before: [1, 2, 3], after: [3, 4, 5, 6], expected: "3" },
  { before: [4, 5, 6], after: [1, 2, 3, 4, 5, 6], expected: null },
  { before: [4, 5, 6], after: [2, 3, 4, 5, 6, 9], expected: "1" },
])("counts new rows in $before → $after", async ({ before, after, expected }) => {
  const { el, viewport } = await reading(before.map((sequence) => row("A", sequence)));
  el.items = after.map((sequence) => row("A", sequence));
  await el.updateComplete;
  expect(badge(el)).toBe(expected);
  expect(viewport.scrollTop).toBe(100);

  el.items = [...el.items];
  await el.updateComplete;
  expect(badge(el)).toBe(expected);
});

it("adds new rows to existing unread, then clears it when the list shrinks", async () => {
  const { el } = await readingA();
  el.items = [3, 5, 7, 9].map((sequence) => row("A", sequence));
  await el.updateComplete;
  expect(badge(el)).toBe("4");
  el.items = el.items.slice(2);
  await el.updateComplete;
  expect(badge(el)).toBeNull();
});

it.each([
  { reason: "history", first: row("A", 0) },
  { reason: "another thread", first: row("B", 1) },
  { reason: "a fractional sequence", first: row("A", 1.5) },
  { reason: "a duplicate", first: row("A", 2) },
])("keeps the length fallback when the previous window contains $reason", async ({ first }) => {
  const { el } = await reading([first, row("A", 2), row("A", 3)]);
  el.items = [3, 4, 5, 6].map((sequence) => row("A", sequence));
  await el.updateComplete;
  expect(badge(el)).toBe("1");
});

it.each([
  { reason: "an optimistic row", last: row("A", 0) },
  { reason: "another thread", last: row("B", 6) },
  { reason: "an unsafe sequence", last: row("A", Number.MAX_SAFE_INTEGER + 1) },
  { reason: "an out-of-order row", last: row("A", 2) },
])("preserves accumulated unread on fallback for $reason", async ({ last }) => {
  const { el } = await readingA();
  el.items = [row("A", 3), row("A", 4), row("A", 5), last];
  await el.updateComplete;
  expect(badge(el)).toBe("2");
});
