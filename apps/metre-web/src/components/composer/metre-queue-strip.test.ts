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
});
