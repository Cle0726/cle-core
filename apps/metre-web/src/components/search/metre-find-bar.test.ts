/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../thread/metre-timeline.ts";
import type { MetreCodeBlock } from "../code-block/metre-code-block.ts";
import type { MetreTurnItem } from "../thread/metre-turn-item.ts";
import type { MetreTimeline } from "../thread/metre-timeline.ts";
import type { ThreadTurnItem } from "../../state/thread-store.ts";
import "./metre-find-bar.ts";
import { METRE_FIND_CLOSE_EVENT, type MetreFindBar } from "./metre-find-bar.ts";
import {
  METRE_FIND_CURRENT_HIGHLIGHT,
  METRE_FIND_HIGHLIGHT,
  clearThreadHighlights,
} from "./thread-find-engine.ts";

function makeMessage(sequence: number, text: string): ThreadTurnItem {
  return {
    type: "event",
    id: `m-${sequence}`,
    sequence,
    threadId: "t1",
    kind: "assistant_message",
    envelope: { sequence, threadId: "t1", kind: "assistant_message", payload: { text } },
  };
}

async function mountFindFixture(items: readonly ThreadTurnItem[]): Promise<{
  timeline: MetreTimeline;
  bar: MetreFindBar;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`
      <metre-timeline .items=${items}></metre-timeline>
      <metre-find-bar open></metre-find-bar>
    `,
    container,
  );
  const timeline = container.querySelector("metre-timeline") as MetreTimeline;
  const bar = container.querySelector("metre-find-bar") as MetreFindBar;
  await timeline.updateComplete;
  const turnItems = timeline.shadowRoot!.querySelectorAll("metre-turn-item");
  await Promise.all(
    Array.from(turnItems).map((item) => (item as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete),
  );
  bar.scopeResolver = () => timeline;
  await bar.updateComplete;
  return { timeline, bar };
}

describe("<metre-find-bar>", () => {
  it.each(["\r", "\n"])("finds line 41 on expansion without retyping or stealing focus (%j)", async (sep) => {
    const needle = "unique-last-line";
    const text = [...Array<string>(40).fill("ordinary"), needle].join(sep);
    const item: ThreadTurnItem = {
      type: "event", id: "cmd", sequence: 1, threadId: "t1", kind: "command_output.delta",
      envelope: { sequence: 1, threadId: "t1", kind: "command_output.delta", payload: { text, language: "text" } },
    };
    const { bar, timeline } = await mountFindFixture([item]);
    const turn = timeline.shadowRoot!.querySelector("metre-turn-item")!;
    const block = turn.shadowRoot!.querySelector<MetreCodeBlock>("metre-code-block")!;
    await block.updateComplete;
    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    input.value = needle;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;
    expect(bar.getState().total).toBe(0);
    const fold = block.shadowRoot!.querySelector<HTMLButtonElement>(".fold-button")!;
    fold.focus();
    fold.click();
    await block.updateComplete;
    await bar.updateComplete;
    expect(bar.getState()).toMatchObject({ query: needle, total: 1, label: "1/1" });
    expect(block.shadowRoot!.activeElement).toBe(block.shadowRoot!.querySelectorAll(".code-line")[20]);
    expect(bar.step("next")).toBe(true);
  });

  it("unsubscribes the old timeline on scope change, close, and disconnect", async () => {
    const { bar, timeline } = await mountFindFixture([]);
    const other = document.createElement("section");
    document.body.append(other);
    const refresh = vi.spyOn(bar, "refresh");
    const revealed = (scope: Element) => scope.dispatchEvent(new Event("metre-code-lines-revealed"));
    bar.scopeResolver = () => other;
    await bar.updateComplete;
    refresh.mockClear();
    revealed(timeline);
    expect(refresh).not.toHaveBeenCalled();
    revealed(other);
    expect(refresh).toHaveBeenCalledTimes(1);
    bar.open = false;
    await bar.updateComplete;
    revealed(other);
    expect(refresh).toHaveBeenCalledTimes(1);
    bar.open = true;
    await bar.updateComplete;
    bar.remove();
    refresh.mockClear();
    revealed(other);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does not step into a still-connected old scope before refresh", async () => {
    const { bar, timeline } = await mountFindFixture([makeMessage(1, "节拍")]);
    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    input.value = "节拍";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;
    expect(bar.getState().total).toBe(1);
    const other = document.createElement("div");
    document.body.append(other);
    bar.scopeResolver = () => other;
    expect(timeline.isConnected).toBe(true);
    expect(bar.step("next")).toBe(false);
    expect(bar.getState().total).toBe(0);
  });

  it.each([["next", 0], ["previous", 1]] as const)("starts %s at the new scope boundary", async (direction, current) => {
    const { bar } = await mountFindFixture([makeMessage(1, "节拍")]);
    const other = await mountFindFixture([makeMessage(2, "节拍 节拍")]);
    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    input.value = "节拍";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;
    bar.scopeResolver = () => other.timeline;
    expect(bar.step(direction)).toBe(true);
    expect(bar.getState()).toMatchObject({ total: 2, current });
  });

  it("drops collapsed hits before stepping when a matching row was removed", async () => {
    const { bar, timeline } = await mountFindFixture([makeMessage(1, "节拍")]);
    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    input.value = "节拍";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;
    expect(bar.getState().total).toBe(1);
    const turn = timeline.shadowRoot!.querySelector("metre-turn-item")!;
    turn.shadowRoot!.querySelector(".message-body")!.replaceChildren("新内容");
    expect(bar.step("next")).toBe(false);
    expect(bar.getState().total).toBe(0);
  });

  afterEach(() => {
    clearThreadHighlights();
    delete (globalThis as Record<string, unknown>).CSS;
    delete (globalThis as Record<string, unknown>).Highlight;
    document.body.innerHTML = "";
  });

  it("renders nothing when closed and renders compact search bar without extra helper text when open", async () => {
    const bar = document.createElement("metre-find-bar") as MetreFindBar;
    document.body.append(bar);
    await bar.updateComplete;
    expect(bar.shadowRoot!.querySelector(".find-bar")).toBeNull();

    bar.open = true;
    await bar.updateComplete;
    const root = bar.shadowRoot!.querySelector(".find-bar");
    expect(root).not.toBeNull();
    expect(root!.getAttribute("role")).toBe("search");
    expect(root!.children).toHaveLength(5);
    expect(bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")?.placeholder).toBe("在会话中查找");
    expect(bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-find="prev"]')?.disabled).toBe(true);
    expect(bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-find="next"]')?.disabled).toBe(true);
  });

  it("highlights matches, steps next/prev with wrap-around via buttons and Enter/Shift+Enter, and clears on close", async () => {
    const registry = new Map<string, { readonly ranges: Range[] }>();
    class FakeHighlight {
      readonly ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    }
    (globalThis as Record<string, unknown>).CSS = { highlights: registry };
    (globalThis as Record<string, unknown>).Highlight = FakeHighlight;

    const { bar } = await mountFindFixture([
      makeMessage(1, "第一处 节拍 命中"),
      makeMessage(2, "第二处 节拍 和第三处 节拍"),
    ]);

    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    input.value = "节拍";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;

    expect(bar.getState()).toStrictEqual({
      open: true,
      query: "节拍",
      total: 3,
      current: 0,
      label: "1/3",
    });
    expect(bar.shadowRoot!.querySelector(".find-count")?.textContent).toBe("1/3");
    expect(registry.get(METRE_FIND_HIGHLIGHT)?.ranges).toHaveLength(2);
    expect(registry.get(METRE_FIND_CURRENT_HIGHLIGHT)?.ranges).toHaveLength(1);

    // Enter advances to next match.
    const enterNext = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(enterNext);
    await bar.updateComplete;
    expect(enterNext.defaultPrevented).toBe(true);
    expect(bar.getState().label).toBe("2/3");

    // Next button advances to 3/3, then wraps to 1/3.
    bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-find="next"]')!.click();
    await bar.updateComplete;
    expect(bar.getState().label).toBe("3/3");

    bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-find="next"]')!.click();
    await bar.updateComplete;
    expect(bar.getState().label).toBe("1/3");

    // Shift+Enter wraps backward to 3/3.
    const shiftEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(shiftEnter);
    await bar.updateComplete;
    expect(bar.getState().label).toBe("3/3");

    // Prev button moves to 2/3.
    bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-find="prev"]')!.click();
    await bar.updateComplete;
    expect(bar.getState().label).toBe("2/3");

    // Closing clears highlights.
    bar.open = false;
    await bar.updateComplete;
    expect(registry.has(METRE_FIND_HIGHLIGHT)).toBe(false);
    expect(registry.has(METRE_FIND_CURRENT_HIGHLIGHT)).toBe(false);
  });

  it("retains the keyboard-selected occurrence in a surviving turn when earlier hits change", async () => {
    const registry = new Map<string, { ranges: Range[] }>();
    (globalThis as Record<string, unknown>).CSS = { highlights: registry };
    (globalThis as Record<string, unknown>).Highlight = class {
      constructor(...readonlyRanges: Range[]) { this.ranges = readonlyRanges; }
      readonly ranges: Range[];
    };
    const a = makeMessage(1, "A mark"), b = makeMessage(2, "B mark mark"), c = makeMessage(3, "C mark");
    const { bar, timeline } = await mountFindFixture([a, b, c]);
    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    const enter = async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true}));
      await bar.updateComplete;
    };
    const refresh = async (items: ThreadTurnItem[]) => {
      // Same properties the live selected-thread shell binds. No controller or RPC is invoked.
      timeline.items = items;
      bar.refreshKey = items;
      await timeline.updateComplete;
      await Promise.all(Array.from(timeline.shadowRoot!.querySelectorAll<MetreTurnItem>("metre-turn-item"), row => row.updateComplete));
      await bar.updateComplete;
      await Promise.resolve();
      await bar.updateComplete;
    };
    const hit = () => {
      const range = registry.get(METRE_FIND_CURRENT_HIGHLIGHT)!.ranges[0]!;
      const owner = (range.startContainer.getRootNode() as ShadowRoot).host as MetreTurnItem;
      return [owner.item.threadId, owner.item.id, range.startOffset, bar.getState().label];
    };
    input.value = "mark";
    input.dispatchEvent(new Event("input", {bubbles:true}));
    await bar.updateComplete;
    await enter();
    await enter();
    expect(hit()).toEqual(["t1","m-2",7,"3/4"]);
    const originalNode = registry.get(METRE_FIND_CURRENT_HIGHLIGHT)!.ranges[0]!.startContainer;
    await refresh([makeMessage(1,"A mark mark"), b, c]);
    expect(hit()).toEqual(["t1","m-2",7,"4/5"]);
    expect(registry.get(METRE_FIND_CURRENT_HIGHLIGHT)!.ranges[0]!.startContainer).toBe(originalNode);
    expect(bar.shadowRoot!.activeElement).toBe(input);

    // Prepending two rows reuses the old slot for a different turn, even though its text is identical.
    await refresh([makeMessage(4,"X mark"), makeMessage(5,"B mark mark"), a, b, c]);
    expect(hit()).toEqual(["t1","m-2",7,"6/7"]);
    expect(registry.get(METRE_FIND_CURRENT_HIGHLIGHT)!.ranges[0]!.startContainer).not.toBe(originalNode);
    await refresh([a, b, c]);
    expect(hit()).toEqual(["t1","m-2",7,"3/4"]);
    // When the original turn genuinely leaves, keep the existing clamped index.
    await refresh([a,c]);
    expect(hit()).toEqual(["t1","m-3",2,"2/2"]);
    await enter();
    expect(hit()).toEqual(["t1","m-1",2,"1/2"]);
    await enter();
    // A reused event id in a different thread must not anchor to the old match.
    const otherThread = (item: ThreadTurnItem): ThreadTurnItem =>
      item.type === "event" ? { ...item, threadId: "t2", envelope: { ...item.envelope, threadId: "t2" } } : item;
    await refresh([otherThread(c), otherThread(a)]);
    expect(hit()).toEqual(["t2","m-1",2,"2/2"]);
    // Editing the query starts a fresh search; it must not inherit the old occurrence.
    input.value = "mar";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;
    expect(hit()).toEqual(["t2","m-3",2,"1/2"]);
  });

  it("shows '无匹配' and marks input aria-invalid when query has no hits", async () => {
    const { bar } = await mountFindFixture([makeMessage(1, "一段普通对话正文")]);
    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    input.value = "不存在的词";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;

    expect(bar.shadowRoot!.querySelector(".find-count")?.textContent).toBe("无匹配");
    expect(bar.shadowRoot!.querySelector(".find-bar")?.getAttribute("data-state")).toBe("none");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-find="next"]')?.disabled).toBe(true);
  });

  it("dispatches metre-find-close on Escape inside input and on close button click, ignoring IME composition", async () => {
    const { bar } = await mountFindFixture([makeMessage(1, "内容")]);
    const onClose = vi.fn<() => void>();
    bar.addEventListener(METRE_FIND_CLOSE_EVENT, onClose);
    const input = bar.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;

    // IME composing Escape must not close.
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }),
    );
    expect(onClose).not.toHaveBeenCalled();

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    input.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    bar.shadowRoot!.querySelector<HTMLButtonElement>('[data-find="close"]')!.click();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each(["prev", "next"] as const)("keeps %s focused across keyboard activations", async (direction) => {
    const { bar } = await mountFindFixture([makeMessage(1, "tap tap tap")]);
    const root = bar.shadowRoot!;
    const input = root.querySelector<HTMLInputElement>(".find-input")!;
    input.value = "tap";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;
    const button = root.querySelector<HTMLButtonElement>(`[data-find="${direction}"]`)!;
    expect(button.disabled).toBe(false);
    button.focus();

    // jsdom does not synthesize a button's native click for Enter/Space. Route
    // each activation to the actually focused control using its browser events.
    const enter = () => {
      const focused = root.activeElement;
      if (focused instanceof HTMLButtonElement) {
        focused.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
      } else if (focused === input) {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      }
    };
    enter();
    await bar.updateComplete;
    const first = { label: bar.getState().label, focus: root.activeElement };
    enter();
    await bar.updateComplete;
    expect([first.label, bar.getState().label]).toEqual(
      direction === "prev" ? ["3/3", "2/3"] : ["2/3", "3/3"],
    );
    expect(first.focus).toBe(button);
    expect(root.activeElement).toBe(button);
  });

  it("preserves pointer return to the query field without selecting its text", async () => {
    const { bar } = await mountFindFixture([makeMessage(1, "tap tap tap")]);
    const root = bar.shadowRoot!;
    const input = root.querySelector<HTMLInputElement>(".find-input")!;
    input.value = "tap";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await bar.updateComplete;
    input.setSelectionRange(1, 1);
    const prev = root.querySelector<HTMLButtonElement>('[data-find="prev"]')!;
    for (const expected of ["3/3", "2/3"]) {
      // With or without native click focus, a pointer should return to typing.
      if (expected === "3/3") {
        prev.focus();
      }
      prev.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      await bar.updateComplete;
      expect(root.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1]);
      expect(bar.getState().label).toBe(expected);
    }
  });
});
