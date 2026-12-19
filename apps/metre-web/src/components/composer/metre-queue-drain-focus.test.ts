/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../../a11y/index.js";
import "./metre-composer-bar.js";
import { QUEUE_REMOVE_EVENT } from "./metre-queue-strip.js";

async function openQueue() {
  const bar = document.createElement("metre-composer-bar");
  bar.queuedItems = ["first", "second", "third"].map((id) => ({ id, text: id }));
  document.body.append(bar);
  await bar.updateComplete;
  const strip = bar.shadowRoot!.querySelector("metre-queue-strip")!;
  await strip.updateComplete;
  const toggle = strip.shadowRoot!.querySelector<HTMLButtonElement>(".toggle")!;
  toggle.click();
  await strip.updateComplete;
  const cancel = strip.shadowRoot!.querySelector<HTMLButtonElement>('[data-id="second"] .remove')!;
  cancel.focus();
  return { bar, strip, toggle, cancel };
}

afterEach(() => document.body.replaceChildren());

describe("expanded composer queue cancellation focus", () => {
  it("returns to the disclosure, not another cancel button, once the focused row disappears", async () => {
    const { bar, strip, toggle, cancel } = await openQueue();
    const request = vi.fn();
    strip.addEventListener(QUEUE_REMOVE_EVENT, request);
    cancel.click();
    expect(request).toHaveBeenCalledTimes(1);
    // The owner has not removed the item yet: do not move on intent alone.
    expect(deepActiveElement(document)).toBe(cancel);

    bar.queuedItems = bar.queuedItems.filter((entry) => entry.id !== "second");
    await bar.updateComplete;
    await strip.updateComplete;
    expect(cancel.isConnected).toBe(false);
    expect(deepActiveElement(document)).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("does not take focus back from the composer while a queue update is pending", async () => {
    const { bar, strip } = await openQueue();
    const input = bar.shadowRoot!.querySelector("textarea")!;
    bar.queuedItems = bar.queuedItems.filter((entry) => entry.id !== "second");
    input.focus();
    await bar.updateComplete;
    await strip.updateComplete;
    expect(deepActiveElement(document)).toBe(input);
  });
});
