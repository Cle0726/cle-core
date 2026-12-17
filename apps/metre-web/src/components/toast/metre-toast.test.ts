/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-toast.ts";
import type { MetreToast } from "./metre-toast.ts";
import type { ToastItem } from "./toast-queue-store.ts";

function item(overrides: Partial<ToastItem> = {}): ToastItem {
  return {
    id: "t1",
    message: "已复制",
    kind: "info",
    createdAt: 0,
    durationMs: 4000,
    expiresAt: 4000,
    pausedAt: null,
    ...overrides,
  };
}

async function mountToast(
  items: readonly ToastItem[],
  options: {
    onDismiss?: (id: string) => void;
    onAction?: (id: string, actionId: string) => void;
    onPauseRequested?: (id: string) => void;
    onResumeRequested?: (id: string) => void;
  } = {},
): Promise<{ container: HTMLDivElement; el: MetreToast }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-toast
      .items=${items}
      .onDismiss=${options.onDismiss ?? (() => {})}
      .onAction=${options.onAction ?? (() => {})}
      .onPauseRequested=${options.onPauseRequested ?? (() => {})}
      .onResumeRequested=${options.onResumeRequested ?? (() => {})}
    ></metre-toast>`,
    container,
  );
  const el = container.querySelector("metre-toast") as MetreToast;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-toast", () => {
  it("renders nothing when there are no items", async () => {
    const { el } = await mountToast([]);

    expect(el.shadowRoot!.querySelectorAll(".toast")).toHaveLength(0);
  });

  it("renders one block per queued item with its message", async () => {
    const { el } = await mountToast([item({ id: "t1", message: "已复制" }), item({ id: "t2", message: "已归档" })]);

    const toasts = el.shadowRoot!.querySelectorAll(".toast");
    expect(toasts).toHaveLength(2);
    expect(toasts[0]!.textContent).toContain("已复制");
    expect(toasts[1]!.textContent).toContain("已归档");
  });

  it("tags the toast element with its kind for styling", async () => {
    const { el } = await mountToast([item({ kind: "undo" })]);

    expect(el.shadowRoot!.querySelector(".toast")!.getAttribute("data-kind")).toBe("undo");
  });

  it("renders an action button only when the item has an action", async () => {
    const { el } = await mountToast([item({ action: { label: "撤销", actionId: "undo-archive" } })]);

    const actionButton = el.shadowRoot!.querySelector(".action");
    expect(actionButton).not.toBeNull();
    expect(actionButton!.textContent?.trim()).toBe("撤销");
  });

  it("omits the action button when the item has none", async () => {
    const { el } = await mountToast([item()]);

    expect(el.shadowRoot!.querySelector(".action")).toBeNull();
  });

  it("invokes onAction with the item id and actionId when the action button is clicked", async () => {
    const onAction = vi.fn();
    const { el } = await mountToast([item({ id: "t1", action: { label: "撤销", actionId: "undo-archive" } })], {
      onAction,
    });

    (el.shadowRoot!.querySelector(".action") as HTMLButtonElement).click();

    expect(onAction).toHaveBeenCalledWith("t1", "undo-archive");
  });

  it("invokes onDismiss with the item id when the close button is clicked", async () => {
    const onDismiss = vi.fn();
    const { el } = await mountToast([item({ id: "t1" })], { onDismiss });

    (el.shadowRoot!.querySelector(".close") as HTMLButtonElement).click();

    expect(onDismiss).toHaveBeenCalledWith("t1");
  });

  it("invokes onPauseRequested on mouse enter and onResumeRequested on mouse leave", async () => {
    const onPauseRequested = vi.fn();
    const onResumeRequested = vi.fn();
    const { el } = await mountToast([item({ id: "t1" })], { onPauseRequested, onResumeRequested });

    const toastEl = el.shadowRoot!.querySelector(".toast") as HTMLElement;
    toastEl.dispatchEvent(new MouseEvent("mouseenter"));
    expect(onPauseRequested).toHaveBeenCalledWith("t1");

    toastEl.dispatchEvent(new MouseEvent("mouseleave"));
    expect(onResumeRequested).toHaveBeenCalledWith("t1");
  });

  it("invokes onPauseRequested on focusin and onResumeRequested on focusout", async () => {
    const onPauseRequested = vi.fn();
    const onResumeRequested = vi.fn();
    const { el } = await mountToast([item({ id: "t1" })], { onPauseRequested, onResumeRequested });

    const toastEl = el.shadowRoot!.querySelector(".toast") as HTMLElement;
    toastEl.dispatchEvent(new FocusEvent("focusin"));
    expect(onPauseRequested).toHaveBeenCalledWith("t1");

    toastEl.dispatchEvent(new FocusEvent("focusout"));
    expect(onResumeRequested).toHaveBeenCalledWith("t1");
  });

  it.each(["focus", "hover"])("stays paused while %s remains active", async (remaining) => {
    const onPauseRequested = vi.fn();
    const onResumeRequested = vi.fn();
    const { el } = await mountToast([item()], { onPauseRequested, onResumeRequested });
    const toast = el.shadowRoot!.querySelector<HTMLElement>(".toast")!;

    if (remaining === "focus") {
      toast.focus();
      toast.dispatchEvent(new MouseEvent("mouseenter"));
      toast.dispatchEvent(new MouseEvent("mouseleave"));
    } else {
      toast.dispatchEvent(new MouseEvent("mouseenter"));
      toast.focus();
      toast.blur();
    }

    expect(onResumeRequested).not.toHaveBeenCalled();
    expect(onPauseRequested).toHaveBeenCalledExactlyOnceWith("t1");
    if (remaining === "focus") {
      toast.blur();
    } else {
      toast.dispatchEvent(new MouseEvent("mouseleave"));
    }
    expect(onResumeRequested).toHaveBeenCalledExactlyOnceWith("t1");
  });

  it("keeps a continuous pause when focus moves between the action and close buttons", async () => {
    const onPauseRequested = vi.fn();
    const onResumeRequested = vi.fn();
    const { el } = await mountToast([item({ action: { label: "撤销", actionId: "undo" } })], {
      onPauseRequested,
      onResumeRequested,
    });
    const action = el.shadowRoot!.querySelector<HTMLButtonElement>(".action")!;
    const close = el.shadowRoot!.querySelector<HTMLButtonElement>(".close")!;

    action.focus();
    close.focus();
    expect(onResumeRequested).not.toHaveBeenCalled();
    expect(onPauseRequested).toHaveBeenCalledExactlyOnceWith("t1");
    close.blur();
    expect(onResumeRequested).toHaveBeenCalledExactlyOnceWith("t1");
  });

  it("isolates pauses across toasts and forgets a removed toast when its ID returns", async () => {
    const onPauseRequested = vi.fn();
    const onResumeRequested = vi.fn();
    const first = item({ id: "a" });
    const second = item({ id: "b" });
    const { el } = await mountToast([first, second], { onPauseRequested, onResumeRequested });
    const rows = () => el.shadowRoot!.querySelectorAll<HTMLElement>(".toast");

    rows()[0]!.dispatchEvent(new MouseEvent("mouseenter"));
    rows()[1]!.focus();
    rows()[1]!.blur();
    expect(onResumeRequested).toHaveBeenCalledExactlyOnceWith("b");

    el.items = [second];
    await el.updateComplete;
    el.items = [first, second];
    await el.updateComplete;
    rows()[0]!.focus();
    rows()[0]!.blur();
    expect(onPauseRequested.mock.calls).toEqual([["a"], ["b"], ["a"]]);
    expect(onResumeRequested.mock.calls).toEqual([["b"], ["a"]]);
  });

  it("marks each toast as a polite live region for screen readers", async () => {
    const { el } = await mountToast([item()]);

    const toastEl = el.shadowRoot!.querySelector(".toast")!;
    expect(toastEl.getAttribute("role")).toBe("status");
    expect(toastEl.getAttribute("aria-live")).toBe("polite");
  });
});

it("parks focus on a surviving toast without activating its buttons", async () => {
  const first = item({ id: "a" });
  const second = item({ id: "b" });
  const third = item({ id: "c" });
  const onPauseRequested = vi.fn();
  const { el } = await mountToast([first, second, third], { onPauseRequested });
  const root = el.shadowRoot!;
  const rows = root.querySelectorAll<HTMLElement>(".toast");
  rows[1]!.querySelector<HTMLButtonElement>(".close")!.focus();
  el.items = [first, third];
  await el.updateComplete;
  expect(root.activeElement).toBe(rows[2]);
  expect(onPauseRequested).toHaveBeenLastCalledWith("c");
  el.items = [first];
  await el.updateComplete;
  expect(root.activeElement).toBe(rows[0]);
  rows[0]!.blur();
  el.items = [second];
  await el.updateComplete;
  expect(root.activeElement).toBeNull();
});
