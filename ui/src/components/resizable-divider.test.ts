/* @vitest-environment jsdom */

import { html, nothing, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResizableDivider } from "./resizable-divider.ts";
import "./resizable-divider.ts";

let container: HTMLDivElement;
const originalPointerEvent = globalThis.PointerEvent;

class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? "mouse";
    this.isPrimary = init.isPrimary ?? true;
  }
}

function nextFrame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

async function renderDivider() {
  render(
    html`
      <div id="split-root">
        <resizable-divider
          .splitRatio=${0.6}
          .minRatio=${0.4}
          .maxRatio=${0.7}
          .label=${"Resize sidebar"}
        ></resizable-divider>
      </div>
    `,
    container,
  );

  const root = container.querySelector<HTMLDivElement>("#split-root");
  const divider = container.querySelector<ResizableDivider>("resizable-divider");
  expect(root?.id).toBe("split-root");
  expect(divider?.tagName.toLowerCase()).toBe("resizable-divider");
  if (!root || !divider) {
    throw new Error("expected resizable divider fixture");
  }

  root.getBoundingClientRect = vi.fn(() => ({
    bottom: 0,
    height: 0,
    left: 0,
    right: 400,
    top: 0,
    width: 400,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  }));

  await divider.updateComplete;
  await nextFrame();
  return divider;
}

function dispatchPointer(target: EventTarget, type: string, clientX: number) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      cancelable: true,
      clientX,
      pointerId: 7,
      pointerType: "touch",
    }),
  );
}

function expectLastResizeRatio(resized: ReturnType<typeof vi.fn>, splitRatio: number) {
  const event = resized.mock.lastCall?.[0] as CustomEvent<{ splitRatio: number }> | undefined;
  expect(event?.detail.splitRatio).toBe(splitRatio);
}

describe("resizable-divider", () => {
  beforeEach(() => {
    if (!globalThis.PointerEvent) {
      Object.defineProperty(globalThis, "PointerEvent", {
        configurable: true,
        value: TestPointerEvent as typeof PointerEvent,
      });
    }
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    render(nothing, container);
    container.remove();
    if (originalPointerEvent) {
      Object.defineProperty(globalThis, "PointerEvent", {
        configurable: true,
        value: originalPointerEvent,
      });
    } else {
      delete (globalThis as Partial<typeof globalThis>).PointerEvent;
    }
    vi.restoreAllMocks();
  });

  it("exposes separator semantics and current split value on the host", async () => {
    const divider = await renderDivider();

    expect(divider.getAttribute("role")).toBe("separator");
    expect(divider.getAttribute("tabindex")).toBe("0");
    expect(divider.getAttribute("aria-label")).toBe("Resize sidebar");
    expect(divider.getAttribute("aria-orientation")).toBe("vertical");
    expect(divider.getAttribute("aria-valuemin")).toBe("40");
    expect(divider.getAttribute("aria-valuemax")).toBe("70");
    expect(divider.getAttribute("aria-valuenow")).toBe("60");

    divider.splitRatio = 0.65;
    await divider.updateComplete;

    expect(divider.getAttribute("aria-valuenow")).toBe("65");
  });

  it("resizes with keyboard arrows, Home, and End", async () => {
    const divider = await renderDivider();
    const resized = vi.fn();
    divider.addEventListener("resize", resized);

    const arrowLeft = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
      cancelable: true,
    });
    divider.dispatchEvent(arrowLeft);
    expect(arrowLeft.defaultPrevented).toBe(true);
    expectLastResizeRatio(resized, 0.58);

    const arrowRight = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    divider.dispatchEvent(arrowRight);
    expect(arrowRight.defaultPrevented).toBe(true);
    expectLastResizeRatio(resized, 0.65);

    divider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expectLastResizeRatio(resized, 0.4);

    divider.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expectLastResizeRatio(resized, 0.7);
  });

  it("supports horizontal semantics and Up/Down keyboard resizing", async () => {
    const divider = await renderDivider();
    const resized = vi.fn();
    divider.orientation = "horizontal";
    divider.addEventListener("resize", resized);
    await divider.updateComplete;

    expect(divider.getAttribute("aria-orientation")).toBe("horizontal");
    divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expectLastResizeRatio(resized, 0.58);
    divider.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }),
    );
    expectLastResizeRatio(resized, 0.65);
  });

  it("uses pointer events for mouse, pen, and touch dragging", async () => {
    const divider = await renderDivider();
    const resized = vi.fn();
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    const hasPointerCapture = vi.fn(() => true);
    divider.setPointerCapture = setPointerCapture;
    divider.releasePointerCapture = releasePointerCapture;
    divider.hasPointerCapture = hasPointerCapture;
    divider.addEventListener("resize", resized);

    dispatchPointer(divider, "pointerdown", 100);
    expect(document.activeElement).toBe(divider);
    expect([...divider.classList]).toEqual(["dragging"]);
    expect(setPointerCapture).toHaveBeenCalledWith(7);

    dispatchPointer(document, "pointermove", 220);
    expectLastResizeRatio(resized, 0.7);

    dispatchPointer(document, "pointerup", 220);
    expect([...divider.classList]).toEqual([]);
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
  });

  it.each([
    { horizontal: false, size: 1156, floor: 320 },
    { horizontal: true, size: 852, floor: 200 },
  ])(
    "reverses immediately at both visible split limits (horizontal: $horizontal)",
    async ({ horizontal, size, floor }) => {
      const divider = await renderDivider();
      const before = document.createElement("div");
      const after = document.createElement("div");
      const paneClass = horizontal ? "chat-split-view__pane" : "chat-split-view__column";
      const minimum = horizontal ? "minHeight" : "minWidth";
      for (const pane of [before, after]) {
        pane.className = paneClass;
        pane.style[minimum] = `${floor}px`;
      }
      divider.before(before);
      divider.after(after);
      divider.orientation = horizontal ? "horizontal" : "vertical";
      divider.minRatio = 0.15;
      divider.maxRatio = 0.85;
      const resized = vi.fn();
      divider.addEventListener("resize", resized);
      for (const start of [0.15, 0.85]) {
        const reversed = start > 0.5;
        const first = reversed ? size - floor : floor;
        before.getBoundingClientRect = () => new DOMRect(0, 0, first, first);
        after.getBoundingClientRect = () => new DOMRect(0, 0, size - first, size - first);
        divider.splitRatio = start;
        await divider.updateComplete;
        const ratio = reversed ? 1 - floor / size : floor / size;
        expect(divider.getAttribute("aria-valuenow")).toBe(String(Math.round(ratio * 100)));
        expect(divider.getAttribute(reversed ? "aria-valuemax" : "aria-valuemin")).toBe(
          divider.getAttribute("aria-valuenow"),
        );
        const direction = reversed ? -1 : 1;
        const key = horizontal
          ? reversed
            ? "ArrowUp"
            : "ArrowDown"
          : reversed
            ? "ArrowLeft"
            : "ArrowRight";
        divider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        expectLastResizeRatio(resized, ratio + direction * 0.02);
        const startKey = reversed ? "End" : "Home";
        divider.dispatchEvent(new KeyboardEvent("keydown", { key: startKey, bubbles: true }));
        expectLastResizeRatio(resized, ratio);
        const move = horizontal ? { clientY: direction * 24 } : { clientX: direction * 24 };
        dispatchPointer(divider, "pointerdown", 0);
        document.dispatchEvent(new PointerEvent("pointermove", { ...move, pointerId: 7 }));
        expectLastResizeRatio(resized, ratio + (direction * 24) / size);
        dispatchPointer(document, "pointerup", 0);
      }
    },
  );

  it("keeps the legacy sidebar ratio when unrelated siblings also declare minimum sizes", async () => {
    const divider = await renderDivider();
    const left = document.createElement("div");
    const right = document.createElement("div");
    for (const sibling of [left, right]) {
      sibling.style.minWidth = "180px";
      sibling.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
    }
    divider.before(left);
    divider.after(right);
    const resized = vi.fn();
    divider.addEventListener("resize", resized);
    divider.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    expectLastResizeRatio(resized, 0.7);
    divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expectLastResizeRatio(resized, 0.58);
  });
});
