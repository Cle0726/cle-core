/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComposerQueueItem } from "../../state/composer-queue-store.ts";
import "./metre-queue-strip.ts";
import {
  MetreQueueStrip,
  QUEUE_CLEAR_EVENT,
  QUEUE_RESUME_EVENT,
  QUEUE_EDIT_EVENT,
  QUEUE_REMOVE_EVENT,
  QUEUE_REORDER_EVENT,
  QUEUE_STEER_EVENT,
} from "./metre-queue-strip.ts";

async function mountStrip(
  items: readonly ComposerQueueItem[] = [],
  disabled = false,
): Promise<{ container: HTMLDivElement; el: MetreQueueStrip }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-queue-strip .items=${items} ?disabled=${disabled}></metre-queue-strip>`,
    container,
  );
  const el = container.querySelector("metre-queue-strip") as MetreQueueStrip;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-queue-strip", () => {
  it.each(["collapsed", "expanded"])("keeps the visible steer name and describes its consequence: %s", async (state) => {
    await import("./metre-composer-bar.ts");
    const bar = document.createElement("metre-composer-bar");
    bar.connectionState = "offline";
    bar.queuedItems = [{ id: "one", text: "第一条" }, { id: "two", text: "第二条", kind: "steered" }];
    const intent = vi.fn();
    for (const type of [QUEUE_STEER_EVENT, QUEUE_REMOVE_EVENT, QUEUE_CLEAR_EVENT, "metre-composer-submit"]) {
      bar.addEventListener(type, intent);
    }
    document.body.append(bar);
    await bar.updateComplete;
    const strip = bar.shadowRoot!.querySelector("metre-queue-strip")!;
    await strip.updateComplete;
    if (state === "expanded") {
      strip.shadowRoot!.querySelector<HTMLButtonElement>(".toggle")!.click();
      await strip.updateComplete;
    }
    const buttons = [...strip.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.steer")];
    expect(buttons.map((button) => button.disabled)).toEqual(state === "expanded" ? [false, true] : [false]);
    for (const button of buttons) {
      const visible = button.textContent?.trim();
      expect(visible).toBe("插话");
      expect(button.getAttribute("aria-label") ?? visible).toBe(visible);
      expect(button.getAttribute("aria-description")).toBe("打断当前这一轮并马上发送");
    }
    expect(intent).not.toHaveBeenCalled();
  });

  it("renders nothing when queue is empty", async () => {
    const { el } = await mountStrip([]);
    expect(el.shadowRoot!.querySelector(".strip")).toBeNull();
  });

  it("renders a compact 30px bar for a single queued item with steer and cancel actions", async () => {
    const { el } = await mountStrip([{ id: "q1", text: "接着整理一下测试用例" }]);
    const bar = el.shadowRoot!.querySelector(".bar");
    expect(bar).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".count")?.textContent?.trim()).toBe("待发送 1");
    expect(el.shadowRoot!.querySelector(".peek")?.textContent).toContain("接着整理一下测试用例");

    const onSteer = vi.fn<(event: Event) => void>();
    const onRemove = vi.fn<(event: Event) => void>();
    el.addEventListener(QUEUE_STEER_EVENT, onSteer);
    el.addEventListener(QUEUE_REMOVE_EVENT, onRemove);

    (el.shadowRoot!.querySelector(".steer") as HTMLButtonElement).click();
    (el.shadowRoot!.querySelector(".remove") as HTMLButtonElement).click();

    expect(onSteer).toHaveBeenCalledOnce();
    expect((onSteer.mock.calls[0]![0] as CustomEvent<{ id: string }>).detail).toStrictEqual({ id: "q1" });
    expect(onRemove).toHaveBeenCalledOnce();
    expect((onRemove.mock.calls[0]![0] as CustomEvent<{ id: string }>).detail).toStrictEqual({ id: "q1" });
  });

  it("expands multiple items with reorder, edit, steer, remove, and clear events", async () => {
    const items: ComposerQueueItem[] = [
      { id: "q1", text: "第一条" },
      { id: "q2", text: "第二条", sendState: "failed" },
    ];
    const { el } = await mountStrip(items);

    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    toggle.click();
    await el.updateComplete;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    const rows = Array.from(el.shadowRoot!.querySelectorAll(".row"));
    expect(rows).toHaveLength(2);
    expect(rows[1]!.querySelector(".tag")?.textContent).toBe("发送失败");
    expect((rows[0]!.querySelector(".up") as HTMLButtonElement).disabled).toBe(true);
    expect((rows[1]!.querySelector(".down") as HTMLButtonElement).disabled).toBe(true);

    const onReorder = vi.fn<(event: Event) => void>();
    const onEdit = vi.fn<(event: Event) => void>();
    const onClear = vi.fn<(event: Event) => void>();
    el.addEventListener(QUEUE_REORDER_EVENT, onReorder);
    el.addEventListener(QUEUE_EDIT_EVENT, onEdit);
    el.addEventListener(QUEUE_CLEAR_EVENT, onClear);

    (rows[0]!.querySelector(".down") as HTMLButtonElement).click();
    (rows[1]!.querySelector(".edit") as HTMLButtonElement).click();
    (el.shadowRoot!.querySelector(".clear") as HTMLButtonElement).click();

    expect((onReorder.mock.calls[0]![0] as CustomEvent<{ id: string; direction: string }>).detail).toStrictEqual({
      id: "q1",
      direction: "down",
    });
    expect((onEdit.mock.calls[0]![0] as CustomEvent<{ id: string }>).detail).toStrictEqual({ id: "q2" });
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("disables steer when an item is already steered and shows status tag", async () => {
    const { el } = await mountStrip([{ id: "q1", text: "插话内容", kind: "steered" }]);
    expect(el.shadowRoot!.querySelector(".tag")?.textContent).toBe("确认追加中");
    expect((el.shadowRoot!.querySelector(".steer") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows one resume action and cannot move a neighbor past a pending delivery", async () => {
    const { el } = await mountStrip([
      { id: "a", text: "first", sendState: "unconfirmed" },
      { id: "b", text: "second" },
    ]);
    el.paused = true;
    await el.updateComplete;
    el.shadowRoot!.querySelector<HTMLButtonElement>(".toggle")!.click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelectorAll(".resume")).toHaveLength(1);
    expect(el.shadowRoot!.querySelector<HTMLButtonElement>('[data-id="b"] .up')?.disabled).toBe(
      true,
    );
    expect(el.shadowRoot!.querySelector<HTMLButtonElement>('[data-id="a"] .remove')?.disabled).toBe(
      true,
    );
    const resume = vi.fn();
    el.addEventListener(QUEUE_RESUME_EVENT, resume);
    el.shadowRoot!.querySelector<HTMLButtonElement>(".resume")!.click();
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("keeps 30px bar height contract with zero !important and zero hardcoded hex colors", () => {
    const cssText = String(MetreQueueStrip.styles);
    expect(cssText).toContain("height: 30px");
    expect(cssText).not.toContain("!important");
    expect(cssText).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it.each(["up", "down"] as const)("keeps consecutive %s activations on the same queued message", async (direction) => {
    const { el } = await mountStrip(["a", "b", "c", "d"].map((id) => ({ id, text: id })));
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".toggle")!.click();
    await el.updateComplete;
    const id = direction === "up" ? "c" : "b";
    const button = root.querySelector<HTMLButtonElement>(`[data-id="${id}"] .${direction}`)!;
    button.focus();
    const intents: string[] = [];
    el.addEventListener(QUEUE_REORDER_EVENT, (event) => {
      const detail = (event as CustomEvent<{ id: string; direction: "up" | "down" }>).detail;
      intents.push(detail.id);
      const from = el.items.findIndex(item => item.id === detail.id);
      const to = from + (detail.direction === "up" ? -1 : 1);
      const reordered = [...el.items];
      [reordered[from], reordered[to]] = [reordered[to]!, reordered[from]!];
      el.items = reordered;
    });

    const activateFocus = () => (root.activeElement as HTMLButtonElement | null)?.click();
    activateFocus();
    await el.updateComplete;
    const focusAfterFirst = root.activeElement?.closest<HTMLElement>(".row")?.dataset.id;
    activateFocus();
    await el.updateComplete;
    expect([focusAfterFirst, ...intents]).toEqual([id, id, id]);
    expect(el.items.map(item => item.id)).toEqual(direction === "up" ? ["c", "a", "b", "d"] : ["a", "c", "d", "b"]);
    expect(button.disabled).toBe(true);
  });

  it("does not transfer cancellation focus to a neighbor when an item drains", async () => {
    const { el } = await mountStrip(["a", "b", "c"].map(id => ({id,text:id})));
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".toggle")!.click();
    await el.updateComplete;
    const button = root.querySelector<HTMLButtonElement>('[data-id="b"] .remove')!;
    button.focus();
    const removed = vi.fn();
    el.addEventListener(QUEUE_REMOVE_EVENT, removed);
    el.items = el.items.filter(item => item.id !== "b");
    await el.updateComplete;
    (root.activeElement as HTMLButtonElement | null)?.click();
    expect(removed).not.toHaveBeenCalled();
    expect(button.isConnected).toBe(false);
  });

  it("does not reclaim focus after the user has moved outside before a queue reorder paints", async () => {
    const {el,container} = await mountStrip(["a", "b", "c"].map(id => ({id,text:id})));
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".toggle")!.click();
    await el.updateComplete;
    root.querySelector<HTMLButtonElement>('[data-id="b"] .edit')!.focus();
    el.items = [el.items[1]!, el.items[0]!, el.items[2]!];
    const outside = document.createElement("button");
    container.append(outside);
    outside.focus();
    await el.updateComplete;
    expect(document.activeElement).toBe(outside);
  });


  it("keeps the same button if moving its row temporarily drops DOM focus", async () => {
    const { el } = await mountStrip(["a", "b", "c"].map((id) => ({ id, text: id })));
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".toggle")!.click();
    await el.updateComplete;
    const list = root.querySelector<HTMLOListElement>("ol")!;
    const button = root.querySelector<HTMLButtonElement>('[data-id="c"] .edit')!;
    button.focus();
    const insert = list.insertBefore.bind(list);
    let moved = false;
    // Some engines blur a focused descendant when insertBefore relocates its row.
    // jsdom does not reliably reproduce that native side effect.
    list.insertBefore = (node, before) => {
      if (node.contains(button) && node.parentNode === list) {
        moved = true;
        button.blur();
      }
      return insert(node, before);
    };
    el.items = [el.items[2]!, el.items[0]!, el.items[1]!];
    await el.updateComplete;
    expect(moved).toBe(true);
    expect(root.activeElement).toBe(button);
  });

});

describe("queue changes before repaint", () => {
  it.each(["disabled", "removed", "unconfirmed", "other session"])("ignores stale row actions when %s", async (mode) => {
    const row = { id: "a", sessionKey: "one", text: "草稿" };
    const { el } = await mountStrip([row]);
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".toggle")!.click();
    await el.updateComplete;
    const intent = vi.fn();
    for (const name of [QUEUE_REMOVE_EVENT, QUEUE_STEER_EVENT, QUEUE_EDIT_EVENT]) {
      el.addEventListener(name, intent);
    }
    if (mode === "disabled") {
      el.disabled = true;
    }
    if (mode === "removed") {
      el.items = [];
    }
    if (mode === "unconfirmed") {
      el.items = [{ ...row, sendState: "unconfirmed" }];
    }
    if (mode === "other session") {
      el.items = [{ ...row, sessionKey: "two" }];
    }
    for (const selector of [".remove", ".steer", ".edit"]) {
      root.querySelector<HTMLButtonElement>(selector)!.click();
    }
    expect(intent).not.toHaveBeenCalled();
  });

  it("does not move a row past a neighbor now in flight", async () => {
    const { el } = await mountStrip([{ id: "a" }, { id: "b" }]);
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".toggle")!.click();
    await el.updateComplete;
    const reorder = vi.fn();
    el.addEventListener(QUEUE_REORDER_EVENT, reorder);
    el.items = [{ id: "a" }, { id: "b", kind: "steered" }];
    root.querySelector<HTMLButtonElement>(".down")!.click();
    expect(reorder).not.toHaveBeenCalled();
  });
});

it("does not resume or clear a different queue before repaint", async () => {
  const { el } = await mountStrip([{ id: "a" }, { id: "b" }]);
  el.paused = true;
  await el.updateComplete;
  const intent = vi.fn();
  el.addEventListener(QUEUE_RESUME_EVENT, intent);
  el.addEventListener(QUEUE_CLEAR_EVENT, intent);
  el.items = [{ id: "c" }, { id: "d" }];
  el.shadowRoot!.querySelector<HTMLButtonElement>(".resume")!.click();
  el.shadowRoot!.querySelector<HTMLButtonElement>(".clear")!.click();
  expect(intent).not.toHaveBeenCalled();
});

it("identifies the rendered session on queue-wide actions", async () => {
  const { el } = await mountStrip([{ id: "a", sessionKey: "one" }, { id: "b", sessionKey: "one" }]);
  el.paused = true;
  await el.updateComplete;
  const root = el.shadowRoot!;
  root.querySelector<HTMLButtonElement>(".toggle")!.click();
  await el.updateComplete;
  const details: unknown[] = [];
  for (const type of [QUEUE_CLEAR_EVENT, QUEUE_RESUME_EVENT]) {
    el.addEventListener(type, (event) => details.push((event as CustomEvent).detail));
  }
  root.querySelector<HTMLButtonElement>(".clear")!.click();
  root.querySelector<HTMLButtonElement>(".resume")!.click();
  expect(details).toEqual([{ sessionKey: "one" }, { sessionKey: "one" }]);
});

it("does not steer the next queue head on a held Enter", async () => {
  const second = { id: "two", text: "second" };
  const { el } = await mountStrip([{ id: "one", text: "first" }, second]);
  const ids: string[] = [];
  el.addEventListener(QUEUE_STEER_EVENT, (event) => ids.push((event as CustomEvent).detail.id));
  const button = el.shadowRoot!.querySelector<HTMLButtonElement>(".steer")!;
  button.focus();
  button.click();
  el.items = [second];
  await el.updateComplete;
  expect(el.shadowRoot!.activeElement).toBe(button);
  for (const repeat of [true, false]) {
    const key = new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
    // Model native button activation only when keydown was not canceled.
    if (button.dispatchEvent(key)) {
      button.click();
    }
    expect(ids).toEqual(repeat ? ["one"] : ["one", "two"]);
  }
});

it.each([
  [".remove", QUEUE_REMOVE_EVENT, 1],
  [".clear", QUEUE_CLEAR_EVENT, 2],
  [".resume", QUEUE_RESUME_EVENT, 1],
] as const)("does not repeat %s into a newly rendered session", async (selector, type, count) => {
  const items = (sessionKey: string) =>
    Array.from({ length: count }, (_, index) => ({ id: sessionKey + index, sessionKey }));
  const { el } = await mountStrip(items("first"));
  el.paused = true;
  await el.updateComplete;
  const button = el.shadowRoot!.querySelector<HTMLButtonElement>(selector)!;
  const action = vi.fn();
  el.addEventListener(type, action);
  button.focus();
  el.sessionRevision++;
  el.items = items("second");
  await el.updateComplete;
  expect(el.shadowRoot!.activeElement).toBe(button);

  for (const repeat of [true, false]) {
    const key = new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
    if (button.dispatchEvent(key)) {
      button.click();
    }
    expect(action).toHaveBeenCalledTimes(repeat ? 0 : 1);
  }
});
