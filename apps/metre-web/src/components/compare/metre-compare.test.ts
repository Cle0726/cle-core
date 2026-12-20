/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-compare.ts";
import type { CompareResolvedEventDetail, MetreCompare } from "./metre-compare.ts";
import type { CompareModel, CompareSideState } from "../../state/compare-state.ts";

function side(overrides: Partial<CompareSideState> & { id: CompareSideState["id"] }): CompareSideState {
  return { label: overrides.id.toUpperCase(), status: "streaming", text: "", ...overrides };
}

function buildModel(a: Partial<CompareSideState> = {}, b: Partial<CompareSideState> = {}): CompareModel {
  return {
    sides: [side({ id: "a", ...a }), side({ id: "b", ...b })],
    resolution: null,
  };
}

async function mountCompare(model: CompareModel): Promise<{ container: HTMLDivElement; el: MetreCompare }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-compare .model=${model}></metre-compare>`, container);
  const el = container.querySelector("metre-compare") as MetreCompare;
  await el.updateComplete;
  return { container, el };
}

function actionBarButtons(el: MetreCompare): HTMLButtonElement[] {
  return [...el.shadowRoot!.querySelectorAll(".action-bar button")] as HTMLButtonElement[];
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-compare", () => {
  it.each(["complete", "error"] as const)("keeps the displayed left answer B when A is %s", async (status) => {
    const { el } = await mountCompare(buildModel({ id: "b", status: "complete" }, { id: "a", status }));
    const [left, right] = actionBarButtons(el);
    expect(left!.textContent).toContain("B");
    expect(left!.disabled).toBe(false);
    expect(left!.tabIndex).toBe(0);
    expect(right!.disabled).toBe(status === "error");
    left!.focus();
    left!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(el.shadowRoot!.activeElement).toBe(actionBarButtons(el)[status === "error" ? 2 : 1]);
    left!.click();
    await el.updateComplete;
    expect(el.model.resolution).toEqual({ kind: "keep", sideId: "b" });
  });

  it("renders both columns with their label and streaming status text, with empty bodies", async () => {
    const { el } = await mountCompare(buildModel());

    const heads = [...el.shadowRoot!.querySelectorAll(".column-head span:first-child")];
    expect(heads.map((node) => node.textContent)).toEqual(["A", "B"]);
    const statuses = [...el.shadowRoot!.querySelectorAll(".status")];
    expect(statuses.map((node) => node.textContent)).toEqual(["正在生成…", "正在生成…"]);
    const bodies = [...el.shadowRoot!.querySelectorAll(".body")];
    expect(bodies.map((node) => node.textContent)).toEqual(["", ""]);
  });

  it("shows an alert-role error message only for the side that errored, and 出错/已完成 status labels", async () => {
    const { el } = await mountCompare(
      buildModel({ status: "error", errorMessage: "生成失败" }, { status: "complete", text: "完成的回答" }),
    );

    const alerts = el.shadowRoot!.querySelectorAll('[role="alert"]');
    expect(alerts.length).toBe(1);
    expect(alerts[0]?.textContent).toBe("生成失败");
    const statuses = [...el.shadowRoot!.querySelectorAll(".status")].map((node) => node.textContent);
    expect(statuses).toEqual(["出错", "已完成"]);
    const bodies = [...el.shadowRoot!.querySelectorAll(".body")].map((node) => node.textContent);
    expect(bodies).toEqual(["", "完成的回答"]);
  });

  it("disables both keep buttons and the discard button while either side is still streaming", async () => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "streaming" }));

    const [keepA, keepB, discard] = actionBarButtons(el);
    expect(keepA?.disabled).toBe(true);
    expect(keepB?.disabled).toBe(true);
    expect(discard?.disabled).toBe(true);
  });

  it("enables only the completed side's keep button once both sides are terminal; discard stays enabled either way", async () => {
    const { el } = await mountCompare(
      buildModel({ status: "complete", text: "好答案" }, { status: "error", errorMessage: "坏答案" }),
    );

    const [keepA, keepB, discard] = actionBarButtons(el);
    expect(keepA?.disabled).toBe(false);
    expect(keepB?.disabled).toBe(true);
    expect(discard?.disabled).toBe(false);
  });

  it("dispatches compare-resolved with keep+sideId on a keep click, and shows the kept-side resolution note", async () => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "complete" }));
    const handler = vi.fn();
    el.addEventListener("compare-resolved", (event) =>
      handler((event as CustomEvent<CompareResolvedEventDetail>).detail),
    );

    const [keepA] = actionBarButtons(el);
    keepA!.click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledWith({ resolution: { kind: "keep", sideId: "a" } });
    expect(el.shadowRoot!.querySelector(".resolution-note")?.textContent).toBe("已留下「A」这一边。");
  });

  it("dispatches compare-resolved with discard-both on the 都不留 click, and shows its resolution note", async () => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "error" }));
    const handler = vi.fn();
    el.addEventListener("compare-resolved", (event) =>
      handler((event as CustomEvent<CompareResolvedEventDetail>).detail),
    );

    const discard = actionBarButtons(el)[2];
    discard!.click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledWith({ resolution: { kind: "discard-both" } });
    expect(el.shadowRoot!.querySelector(".resolution-note")?.textContent).toBe("已选择「都不留」。");
  });

  it("does not resolve a second time: clicking another button after a resolution is a no-op", async () => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "complete" }));
    const handler = vi.fn();
    el.addEventListener("compare-resolved", (event) =>
      handler((event as CustomEvent<CompareResolvedEventDetail>).detail),
    );

    const [keepA, keepB] = actionBarButtons(el);
    keepA!.click();
    await el.updateComplete;
    expect(keepB?.disabled).toBe(true);
    keepB!.click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("moves the roving tabindex across the three action-bar controls with ArrowRight/ArrowLeft, wrapping at both ends", async () => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "complete" }));
    const bar = el.shadowRoot!.querySelector(".action-bar") as HTMLElement;
    const [keepA, keepB, discard] = actionBarButtons(el);
    expect(keepA?.tabIndex).toBe(0);
    expect(keepB?.tabIndex).toBe(-1);
    expect(discard?.tabIndex).toBe(-1);

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(keepA?.tabIndex).toBe(-1);
    expect(keepB?.tabIndex).toBe(0);

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(discard?.tabIndex).toBe(0);

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(keepA?.tabIndex).toBe(0);

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(discard?.tabIndex).toBe(0);
  });

  it.each([
    ["error", "complete", [1, 2]],
    ["complete", "error", [0, 2]],
    ["error", "error", [2]],
  ] as const)("keeps exactly one enabled keyboard entry for %s/%s without resolving", async (a, b, order) => {
    const { el } = await mountCompare(buildModel({ status: a }, { status: b }));
    const buttons = actionBarButtons(el);
    const resolved = vi.fn();
    el.addEventListener("compare-resolved", resolved);
    const check = (index: number) => {
      expect(buttons.filter((button) => button.tabIndex === 0)).toEqual([buttons[index]]);
      expect(buttons[index]?.disabled).toBe(false);
    };
    const step = async (key: string, index: number) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      el.shadowRoot!.activeElement!.dispatchEvent(event);
      await el.updateComplete;
      expect(event.defaultPrevented).toBe(true);
      check(index);
      expect(el.shadowRoot!.activeElement).toBe(buttons[index]);
    };
    const first = order[0];
    const last = order[order.length - 1]!;
    check(first);
    buttons[first]!.focus();
    await step("ArrowLeft", last);
    await step("ArrowRight", first);
    await step("End", last);
    await step("Home", first);
    await step("ArrowRight", last);
    await step("ArrowLeft", first);
    expect(resolved).not.toHaveBeenCalled();
    expect(el.model.resolution).toBeNull();
  });

  it.each(["cancelled", "composing", "legacy IME"])("ignores %s navigation toward discard", async (mode) => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "complete" }));
    const [, b] = actionBarButtons(el);
    b!.focus();
    await el.updateComplete;
    const event = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
      isComposing: mode === "composing",
    });
    if (mode === "cancelled") {
      event.preventDefault();
    } else if (mode === "legacy IME") {
      Object.defineProperty(event, "keyCode", { value: 229 });
    }
    b!.dispatchEvent(event);
    await el.updateComplete;
    expect(el.shadowRoot!.activeElement).toBe(b);
    expect(event.defaultPrevented).toBe(mode === "cancelled");
    expect(b!.tabIndex).toBe(0);
  });

  it("navigates from the button actually focused and leaves Tab and modified arrows native", async () => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "complete" }));
    const [a, b, discard] = actionBarButtons(el);
    b!.focus();
    await el.updateComplete;
    expect(b?.tabIndex).toBe(0);
    expect(a?.tabIndex).toBe(-1);
    for (const init of [{ key: "Tab" }, { key: "ArrowLeft", altKey: true }, { key: "Home", ctrlKey: true }]) {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      b!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(el.shadowRoot!.activeElement).toBe(b);
    }
    b!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.activeElement).toBe(discard);
    expect(el.model.resolution).toBeNull();
  });

  it("leaves no tab stop while a result is pending or resolved, and enables the survivor without stealing focus", async () => {
    const { el } = await mountCompare(buildModel({ status: "error" }, { status: "streaming" }));
    const buttons = actionBarButtons(el);
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    expect(buttons.every((button) => button.disabled && button.tabIndex === -1)).toBe(true);
    el.model = buildModel({ status: "error" }, { status: "complete" });
    await el.updateComplete;
    expect(buttons.filter((button) => !button.disabled && button.tabIndex === 0)).toEqual([buttons[1]]);
    expect(document.activeElement).toBe(outside);
    buttons[1]!.click();
    await el.updateComplete;
    expect(el.model.resolution).toEqual({ kind: "keep", sideId: "b" });
    expect(buttons.every((button) => button.disabled && button.tabIndex === -1)).toBe(true);
  });

  it("ignores unrelated keys on the action bar (no tabindex change, no preventDefault-driven side effects)", async () => {
    const { el } = await mountCompare(buildModel({ status: "complete" }, { status: "complete" }));
    const bar = el.shadowRoot!.querySelector(".action-bar") as HTMLElement;
    const [keepA] = actionBarButtons(el);

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(keepA?.tabIndex).toBe(0);
  });

  it("spaces Latin model labels apart from the Chinese in the keep buttons, but keeps pure-Chinese labels tight", async () => {
    const latin = await mountCompare(buildModel({ label: "model-alpha" }, { label: "model-beta" }));
    const [latinKeepA, latinKeepB] = actionBarButtons(latin.el);
    expect(latinKeepA?.textContent?.trim()).toBe("留下 model-alpha 这一边");
    expect(latinKeepB?.textContent?.trim()).toBe("留下 model-beta 这一边");

    const chinese = await mountCompare(buildModel({ label: "甲方" }, { label: "乙方" }));
    const [chineseKeepA, chineseKeepB] = actionBarButtons(chinese.el);
    expect(chineseKeepA?.textContent?.trim()).toBe("留下甲方这一边");
    expect(chineseKeepB?.textContent?.trim()).toBe("留下乙方这一边");
  });
});
