/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComposerQueueItem } from "../../state/composer-queue-store.js";
import { COMPOSER_ABORT_EVENT, COMPOSER_SUBMIT_EVENT } from "./metre-composer-bar.js";
import {
  QUEUE_CLEAR_EVENT,
  QUEUE_EDIT_EVENT,
  QUEUE_REMOVE_EVENT,
  QUEUE_REORDER_EVENT,
  QUEUE_RESUME_EVENT,
  QUEUE_STEER_EVENT,
} from "./metre-queue-strip.js";

afterEach(() => {
  document.body.replaceChildren();
});

async function mount(items: readonly ComposerQueueItem[]) {
  const bar = document.createElement("metre-composer-bar");
  const action = vi.fn();
  for (const type of [
    COMPOSER_ABORT_EVENT, COMPOSER_SUBMIT_EVENT, QUEUE_CLEAR_EVENT, QUEUE_EDIT_EVENT,
    QUEUE_REMOVE_EVENT, QUEUE_REORDER_EVENT, QUEUE_RESUME_EVENT, QUEUE_STEER_EVENT,
  ]) {
    bar.addEventListener(type, action);
  }
  bar.queuedItems = items;
  document.body.append(bar);
  await bar.updateComplete;
  const strip = bar.shadowRoot!.querySelector("metre-queue-strip")!;
  await strip.updateComplete;
  const root = strip.shadowRoot!;
  const toggle = root.querySelector<HTMLButtonElement>(".toggle")!;
  toggle.focus();
  return { bar, strip, root, toggle, action };
}

describe("queue preview reading", () => {
  it("updates the head and ordered rows without moving focus or dispatching actions", async () => {
    const first = { id: "a", text: "请检查" };
    const second = { id: "b", text: "请检查", attachments: [{}, {}] };
    const { bar, strip, root, toggle, action } = await mount([first, second]);
    expect(root.querySelector(".peek")?.textContent).toBe("请检查");
    bar.queuedItems = [second, first];
    await bar.updateComplete;
    await strip.updateComplete;
    expect(root.querySelector(".peek")?.textContent).toBe("（2 个附件）请检查");
    expect(root.activeElement).toBe(toggle);
    toggle.click();
    await strip.updateComplete;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const rows = () => [...root.querySelectorAll(".row .text")].map((el) => el.textContent);
    expect(rows()).toEqual(["（2 个附件）请检查", "请检查"]);
    bar.queuedItems = [{ ...second, text: "\u200B" }, first];
    await bar.updateComplete;
    await strip.updateComplete;
    expect(rows()).toEqual(["（2 个附件）", "请检查"]);
    toggle.click();
    await strip.updateComplete;
    expect(root.querySelector(".peek")?.textContent).toBe("（2 个附件）");
    expect(root.activeElement).toBe(toggle);
    expect(action).not.toHaveBeenCalled();
  });

  it("clips the summary before a joiner and keeps the complete queued text when expanded", async () => {
    const prefix = "字".repeat(28);
    const text = prefix + "👩‍💻尾";
    const { bar, strip, root, toggle, action } = await mount([{ id: "a", text }]);
    expect(root.querySelector(".peek")?.textContent).toBe(prefix + "…");
    toggle.click();
    await strip.updateComplete;
    expect(root.querySelector(".row .text")?.textContent).toBe(text);
    expect(bar.queuedItems[0]?.text).toBe(text);
    expect(action).not.toHaveBeenCalled();
  });
});
