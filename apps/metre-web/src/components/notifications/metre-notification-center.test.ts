/* @vitest-environment jsdom */
// Component-level coverage for metre-notification-center.ts (K8-3 W12
// wiring): rendering + all four state-transition event dispatches. This
// component owns no notification state itself -- every action here must
// forward as an event rather than mutate anything locally.

import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-notification-center.ts";
import { MetreNotificationCenter, describeNotificationKind } from "./metre-notification-center.ts";
import {
  clearNotification,
  enqueueNotification,
  type MetreNotification,
} from "./notification-store.ts";

async function mountCenter(items: readonly MetreNotification[] = []): Promise<{
  container: HTMLDivElement;
  el: MetreNotificationCenter;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-notification-center .items=${items}></metre-notification-center>`, container);
  const el = container.querySelector("metre-notification-center") as MetreNotificationCenter;
  await el.updateComplete;
  return { container, el };
}

const SAMPLE: MetreNotification = {
  id: "n1",
  kind: "approval_prompt",
  threadId: "agent:main:main",
  title: "待你审批",
  summary: "有新的待审批请求",
  createdAt: 0,
  read: false,
  count: 1,
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-notification-center", () => {
  it("renders the empty state when items is empty", async () => {
    const { el } = await mountCenter([]);
    expect(el.shadowRoot!.querySelector(".empty")?.textContent).toBe("暂无通知");
  });

  it("renders one list item per notification with only its source label, title and count", async () => {
    const { el } = await mountCenter([SAMPLE]);
    const item = el.shadowRoot!.querySelector("li")!;
    expect(item.getAttribute("data-read")).toBe("false");
    expect(item.querySelector(".kind")!.textContent).toBe(describeNotificationKind("approval_prompt"));
    expect(item.querySelector(".title")!.textContent!.trim()).toBe(SAMPLE.title);
    // No explanatory sentence under the title (Metre has no explainer copy).
    expect(item.querySelector(".summary")).toBeNull();
    expect(item.textContent).not.toContain(SAMPLE.summary);
  });

  it("shows the merge count only when greater than one", async () => {
    const { el: single } = await mountCenter([SAMPLE]);
    expect(single.shadowRoot!.querySelector(".count")).toBeNull();

    const { el: merged } = await mountCenter([{ ...SAMPLE, count: 3 }]);
    expect(merged.shadowRoot!.querySelector(".count")!.textContent).toBe("· 3");
  });

  it("keeps the merge count outside the text that is shortened", async () => {
    const title = "很长的通知标题".repeat(18);
    const item = { ...SAMPLE, title, count: 12 };
    const { el } = await mountCenter([item]);
    const row = el.shadowRoot!.querySelector("li")!;
    const text = row.querySelector(".title-label");
    const count = row.querySelector(".count");
    expect(row.getAttribute("aria-label")).toBe(title);
    expect(row.getAttribute("data-read")).toBe("false");
    expect(text?.textContent).toBe(title);
    expect(text?.nextElementSibling).toBe(count);
    expect(count?.textContent).toBe("· 12");
  });

  it("dispatches notification-mark-read with the item's id, and hides the mark-read button once read", async () => {
    const { el } = await mountCenter([SAMPLE]);
    let seenId: string | undefined;
    el.addEventListener("notification-mark-read", (event) => {
      seenId = (event as CustomEvent<{ id: string }>).detail.id;
    });
    el.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="标为已读"]')!.click();
    expect(seenId).toBe("n1");

    const { el: readEl } = await mountCenter([{ ...SAMPLE, read: true }]);
    expect(readEl.shadowRoot!.querySelector('[aria-label="标为已读"]')).toBeNull();
  });

  it("dispatches notification-clear with the item's id", async () => {
    const { el } = await mountCenter([SAMPLE]);
    let seenId: string | undefined;
    el.addEventListener("notification-clear", (event) => {
      seenId = (event as CustomEvent<{ id: string }>).detail.id;
    });
    el.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="清除"]')!.click();
    expect(seenId).toBe("n1");
  });

  it("dispatches notification-mark-all-read and notification-clear-all from the toolbar", async () => {
    const { el } = await mountCenter([SAMPLE]);
    const seen: string[] = [];
    el.addEventListener("notification-mark-all-read", () => seen.push("mark-all"));
    el.addEventListener("notification-clear-all", () => seen.push("clear-all"));
    const toolbarButtons = Array.from(
      el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".toolbar button"),
    );
    expect(toolbarButtons).toHaveLength(2);
    for (const button of toolbarButtons) {
      button.click();
    }
    expect(seen).toStrictEqual(["mark-all", "clear-all"]);
  });
});

describe("notification action ownership as the queue changes", () => {
  const a = { ...SAMPLE, id: "a", threadId: "fixture:a", title: "甲" };
  const b = { ...SAMPLE, id: "b", threadId: "fixture:b", title: "乙" };
  const c = { ...SAMPLE, id: "c", threadId: "fixture:c", title: "丙" };

  it.each([
    ["清除", "notification-clear"],
    ["标为已读", "notification-mark-read"],
  ])("keeps the focused %s action attached to its notification after a prepend", async (label, type) => {
    const { el } = await mountCenter([a, b]);
    const root = el.shadowRoot!;
    const button = root.querySelector<HTMLButtonElement>(
      `li[aria-label="乙"] button[aria-label="${label}"]`,
    )!;
    const ids: string[] = [];
    el.addEventListener(type, (event) => {
      ids.push((event as CustomEvent<{ id: string }>).detail.id);
    });
    button.focus();
    expect(root.activeElement).toBe(button);

    el.items = enqueueNotification({ items: el.items }, c).items;
    await el.updateComplete;
    expect(ids).toEqual([]);
    // Activate the still-focused control, as a keyboard user would.
    (root.activeElement as HTMLButtonElement | null)?.click();
    expect(ids).toEqual(["b"]);
    expect(root.activeElement).toBe(button);
  });

  it.each([
    ["mark read", "标为已读", [a, { ...b, read: true }, c], "乙"],
    ["clear middle", "清除", [a, c], "丙"],
    ["clear last", "清除", [a], "甲"],
  ] as const)("parks focus on a non-action row after %s", async (_, label, remaining, landing) => {
    const { el } = await mountCenter(landing === "甲" ? [a, b] : [a, b, c]);
    el.classList.add("notification-dropdown");
    const root = el.shadowRoot!;
    const actions: string[] = [];
    for (const type of ["notification-mark-read", "notification-clear"]) {
      el.addEventListener(type, (event) => {
        actions.push(`${event.type}:${(event as CustomEvent<{ id: string }>).detail.id}`);
        el.items = remaining;
      });
    }
    // jsdom does not synthesize the native button click for an Enter keydown.
    const pressEnter = () => {
      const target = root.activeElement;
      const key = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      if (target?.dispatchEvent(key) && target instanceof HTMLButtonElement) {
        target.click();
      }
    };
    root.querySelector<HTMLButtonElement>(`li[aria-label="乙"] button[aria-label="${label}"]`)!.focus();
    pressEnter();
    await el.updateComplete;

    const anchor = root.querySelector<HTMLElement>(`li[aria-label="${landing}"]`)!;
    expect(root.activeElement).toBe(anchor);
    expect(anchor.tabIndex).toBe(-1);
    pressEnter();
    expect(actions).toEqual([label === "清除" ? "notification-clear:b" : "notification-mark-read:b"]);
  });

  it("returns the emptied dropdown to its region without stealing focus from outside", async () => {
    const { el } = await mountCenter([a]);
    el.classList.add("notification-dropdown");
    const root = el.shadowRoot!;
    root.querySelectorAll<HTMLButtonElement>(".toolbar button")[1]!.focus();
    el.items = [];
    await el.updateComplete;
    expect(root.activeElement).toBe(root.querySelector(".notification-region"));

    const external = document.createElement("button");
    document.body.append(external);
    external.focus();
    el.items = [a];
    await el.updateComplete;
    expect(document.activeElement).toBe(external);
  });

  it("does not silently transfer a removed row's focused action to the next notification", async () => {
    const { el } = await mountCenter([a, b, c]);
    const root = el.shadowRoot!;
    const button = root.querySelector<HTMLButtonElement>('li[aria-label="乙"] button[aria-label="清除"]')!;
    const ids: string[] = [];
    el.addEventListener("notification-clear", (event) => {
      ids.push((event as CustomEvent<{ id: string }>).detail.id);
    });
    button.focus();
    expect(root.activeElement).toBe(button);
    el.items = clearNotification({ items: el.items }, b.id).items;
    await el.updateComplete;
    (root.activeElement as HTMLButtonElement | null)?.click();
    expect(ids).toEqual([]);
    expect(button.isConnected).toBe(false);
  });
});

it("describes row actions with the visible notification title after insertion", async () => {
  const { el } = await mountCenter([SAMPLE]);
  el.items = [{ ...SAMPLE, id: "second", title: "新通知" }, SAMPLE];
  await el.updateComplete;
  const root = el.shadowRoot!;
  const actions = root.querySelectorAll(".actions button");
  expect(actions).toHaveLength(4);
  for (const action of actions) {
    const title = action.closest("li")!.querySelector(".title-label");
    expect(root.getElementById(action.getAttribute("aria-describedby") ?? "")).toBe(title);
  }
});
