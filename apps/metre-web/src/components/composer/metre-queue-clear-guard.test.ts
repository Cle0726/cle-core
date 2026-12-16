/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComposerQueueItem } from "../../state/composer-queue-store.ts";
import { MetreQueueStrip, QUEUE_CLEAR_EVENT } from "./metre-queue-strip.ts";

async function mountStrip(items: readonly ComposerQueueItem[]): Promise<{ el: MetreQueueStrip }> {
  const el = document.createElement("metre-queue-strip") as MetreQueueStrip;
  el.items = items;
  document.body.append(el);
  await el.updateComplete;
  return { el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-queue-strip Clear action", () => {
  it("does not offer Clear on a queue containing only deliveries still awaiting confirmation", async () => {
    const inFlight: ComposerQueueItem[] = [
      { id: "steer", text: "已插话", kind: "steered" },
      { id: "delivery", text: "待确认", sendState: "unconfirmed" },
    ];
    const { el } = await mountStrip(inFlight);
    const clear = el.shadowRoot!.querySelector<HTMLButtonElement>(".clear")!;
    const onClear = vi.fn();
    el.addEventListener(QUEUE_CLEAR_EVENT, onClear);
    expect(clear.disabled).toBe(true);
    clear.click();
    expect(onClear).not.toHaveBeenCalled();

    el.items = [...inFlight, { id: "failed", text: "还能取消", sendState: "failed" }];
    await el.updateComplete;
    expect(clear.disabled).toBe(false);
    el.addEventListener(
      QUEUE_CLEAR_EVENT,
      () => {
        el.items = inFlight;
      },
      { once: true },
    );
    clear.click();
    clear.click();
    expect(onClear).toHaveBeenCalledOnce();
    await el.updateComplete;
    expect(clear.disabled).toBe(true);
  });

  it("ignores a stale Clear activation if the queue is newly disabled before paint", async () => {
    const { el } = await mountStrip([{ id: "q1" }, { id: "q2" }]);
    const clear = el.shadowRoot!.querySelector<HTMLButtonElement>(".clear")!;
    const onClear = vi.fn();
    el.addEventListener(QUEUE_CLEAR_EVENT, onClear);
    expect(clear.disabled).toBe(false);
    el.disabled = true;
    clear.click();
    expect(onClear).not.toHaveBeenCalled();
    await el.updateComplete;
    expect(clear.disabled).toBe(true);
    el.disabled = false;
    await el.updateComplete;
    clear.click();
    expect(onClear).toHaveBeenCalledOnce();
  });
});
