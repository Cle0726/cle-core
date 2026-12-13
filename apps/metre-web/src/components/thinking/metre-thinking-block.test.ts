/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import { MetreThinkingBlock, MetreThinkingPinEvent } from "./metre-thinking-block.ts";

async function mountBlock(
  payload: unknown,
  pinned = false,
  reducedMotion = false,
  blockId = "th-1",
): Promise<{ container: HTMLDivElement; el: MetreThinkingBlock }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-thinking-block
      block-id=${blockId}
      .payload=${payload}
      .pinned=${pinned}
      .reducedMotion=${reducedMotion}
    ></metre-thinking-block>`,
    container,
  );
  const el = container.querySelector("metre-thinking-block") as MetreThinkingBlock;
  await el.updateComplete;
  return { container, el };
}

/** Mounts a block with no `block-id` attribute at all, to exercise the anonymous fallback id. */
async function mountBlockWithoutId(
  payload: unknown,
): Promise<{ container: HTMLDivElement; el: MetreThinkingBlock }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-thinking-block .payload=${payload}></metre-thinking-block>`, container);
  const el = container.querySelector("metre-thinking-block") as MetreThinkingBlock;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-thinking-block", () => {
  it("renders expanded by default while thinking", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "正在读取代码" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(el.shadowRoot!.querySelector(".body")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".body")!.textContent).toContain("正在读取代码");
  });

  it("shows the status label and duration in the header", async () => {
    const { el } = await mountBlock({ status: "completed", text: "已完成", elapsedMs: 90_000 });
    expect(el.shadowRoot!.querySelector(".status")!.textContent).toBe("已完成");
    expect(el.shadowRoot!.querySelector(".duration")!.textContent).toBe("1 分 30 秒");
  });

  it("auto-collapses once done, and a header click re-expands it", async () => {
    const { el } = await mountBlock({ status: "done", text: "分析完成" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".body")).toBeNull();

    header.click();
    await el.updateComplete;
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(el.shadowRoot!.querySelector(".body")).not.toBeNull();
  });

  it("renders nothing (no root element content) for a hidden empty settled block", async () => {
    const { el } = await mountBlock({ status: "done", text: "" });
    expect(el.shadowRoot!.querySelector(".block")).toBeNull();
  });

  it("stays visible while thinking even with no text yet", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "" });
    expect(el.shadowRoot!.querySelector(".block")).not.toBeNull();
  });

  it("stays expanded when pinned even after done", async () => {
    const { el } = await mountBlock({ status: "done", text: "x" }, true);
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(header.getAttribute("aria-expanded")).toBe("true");
  });

  it("dispatches a pin event with the toggled value when the pin control is used", async () => {
    const { el } = await mountBlock({ status: "done", text: "x" }, false);
    let captured: boolean | null = null;
    el.addEventListener(MetreThinkingPinEvent.type, (event) => {
      captured = (event as MetreThinkingPinEvent).pinned;
    });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    const pinButton = el.shadowRoot!.querySelector(".pin") as HTMLButtonElement;
    pinButton.click();
    expect(captured).toBe(true);
  });

  it("keeps the pin out of the disclosure and region names with sibling native buttons", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "示例" });
    const root = el.shadowRoot!;
    const header = root.querySelector<HTMLButtonElement>("button.header")!;
    const pin = root.querySelector(".pin")!;
    expect(pin).toBeInstanceOf(HTMLButtonElement);
    expect(pin.getAttribute("type")).toBe("button");
    expect(pin.parentElement).toBe(header.parentElement);
    expect(header.textContent).not.toContain("钉住");
    expect(root.querySelector(".body")!.getAttribute("aria-labelledby")).toBe(header.id);
  });

  it("reflects the controlled pin state and emits one pin request without toggling disclosure", async () => {
    const { el } = await mountBlock({ status: "done", text: "示例" });
    const pin = el.shadowRoot!.querySelector<HTMLButtonElement>(".pin")!;
    const header = el.shadowRoot!.querySelector<HTMLButtonElement>(".header")!;
    const requests: boolean[] = [];
    el.addEventListener(MetreThinkingPinEvent.type, (event) => {
      requests.push((event as MetreThinkingPinEvent).pinned);
    });

    expect(pin.getAttribute("aria-pressed")).toBe("false");
    pin.click();
    await el.updateComplete;
    expect(requests).toEqual([true]);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(pin.getAttribute("aria-pressed")).toBe("false");

    el.pinned = true;
    await el.updateComplete;
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    pin.click();
    await el.updateComplete;
    expect(requests).toEqual([true, false]);
    expect(header.getAttribute("aria-expanded")).toBe("true");
  });

  it("applies a static (non-animated) indicator class when reducedMotion is set", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "x" }, false, true);
    const indicator = el.shadowRoot!.querySelector(".indicator");
    expect(indicator?.classList.contains("static")).toBe(true);
  });

  it("does not apply the static class when reducedMotion is false", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "x" }, false, false);
    const indicator = el.shadowRoot!.querySelector(".indicator");
    expect(indicator?.classList.contains("static")).toBe(false);
  });

  it("applies the static indicator class once settled (done), even with reducedMotion false", async () => {
    const { el } = await mountBlock({ status: "done", text: "x" }, true, false);
    const indicator = el.shadowRoot!.querySelector(".indicator");
    expect(indicator?.classList.contains("static")).toBe(true);
  });

  it("applies the static indicator class once settled (aborted), even with reducedMotion false", async () => {
    const { el } = await mountBlock({ status: "aborted", text: "x" }, true, false);
    const indicator = el.shadowRoot!.querySelector(".indicator");
    expect(indicator?.classList.contains("static")).toBe(true);
  });

  it("keeps the indicator animated while still thinking, even if it later settles", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "x" }, false, false);
    expect(el.shadowRoot!.querySelector(".indicator")?.classList.contains("static")).toBe(false);
  });

  it("ties aria-controls on the header to the body's id", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "x" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    const controls = header.getAttribute("aria-controls");
    const body = el.shadowRoot!.querySelector(".body") as HTMLElement;
    expect(controls).toBe(body.id);
  });

  it("never throws when mounted with a malformed payload", async () => {
    await expect(mountBlock(null)).resolves.toBeDefined();
    await expect(mountBlock(undefined)).resolves.toBeDefined();
    await expect(mountBlock(42)).resolves.toBeDefined();
  });

  it("reflects an aborted status with the aborted label and auto-collapses", async () => {
    const { el } = await mountBlock({ status: "aborted", text: "已中止" });
    expect(el.shadowRoot!.querySelector(".status")!.textContent).toBe("已中止");
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(header.getAttribute("aria-expanded")).toBe("false");
  });

  it("collapses again on a second header click after a manual expand", async () => {
    const { el } = await mountBlock({ status: "done", text: "x" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    header.click();
    await el.updateComplete;
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".body")).toBeNull();
  });

  it("never shadows the native HTMLElement.id, and keeps block-id as a distinct attribute", async () => {
    const { el } = await mountBlock({ status: "thinking", text: "x" }, false, false, "th-42");
    expect(el.id).toBe("");
    expect(el.getAttribute("block-id")).toBe("th-42");
  });

  it("gives two instances with different block-id values non-colliding header/body ids and aria-controls", async () => {
    const a = await mountBlock({ status: "thinking", text: "甲" }, false, false, "alpha");
    const b = await mountBlock({ status: "thinking", text: "乙" }, false, false, "beta");

    const headerA = a.el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    const bodyA = a.el.shadowRoot!.querySelector(".body") as HTMLElement;
    const headerB = b.el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    const bodyB = b.el.shadowRoot!.querySelector(".body") as HTMLElement;

    expect(headerA.id).not.toBe(headerB.id);
    expect(bodyA.id).not.toBe(bodyB.id);
    expect(headerA.getAttribute("aria-controls")).toBe(bodyA.id);
    expect(headerB.getAttribute("aria-controls")).toBe(bodyB.id);
  });

  it("gives two instances with no block-id at all distinct, non-colliding ids via the anonymous fallback", async () => {
    const a = await mountBlockWithoutId({ status: "thinking", text: "甲" });
    const b = await mountBlockWithoutId({ status: "thinking", text: "乙" });

    const headerA = a.el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    const bodyA = a.el.shadowRoot!.querySelector(".body") as HTMLElement;
    const headerB = b.el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    const bodyB = b.el.shadowRoot!.querySelector(".body") as HTMLElement;

    expect(headerA.id).not.toBe(headerB.id);
    expect(bodyA.id).not.toBe(bodyB.id);
    expect(headerA.getAttribute("aria-controls")).toBe(bodyA.id);
    expect(headerB.getAttribute("aria-controls")).toBe(bodyB.id);
  });

  /**
   * Renders the same template shape with a bound `.blockId` property, so lit-html
   * updates the existing custom element in place (same template identity) instead of
   * tearing it down and mounting a new instance — the scenario willUpdate() targets.
   */
  function renderTurn(container: HTMLDivElement, blockId: string, payload: unknown): void {
    render(html`<metre-thinking-block .blockId=${blockId} .payload=${payload}></metre-thinking-block>`, container);
  }

  it("resets manualOverride when block-id changes to a different value", async () => {
    const container = document.createElement("div");
    document.body.append(container);

    renderTurn(container, "turn-1", { status: "done", text: "first" });
    const el = container.querySelector("metre-thinking-block") as MetreThinkingBlock;
    await el.updateComplete;

    // Manually expand the auto-collapsed "done" block.
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(header.getAttribute("aria-expanded")).toBe("false");
    header.click();
    await el.updateComplete;
    expect(header.getAttribute("aria-expanded")).toBe("true");

    // Same element instance, different block-id and a settled status: the stale
    // manual override must not leak into the new turn's block.
    renderTurn(container, "turn-2", { status: "done", text: "second" });
    await el.updateComplete;
    expect(container.querySelector("metre-thinking-block")).toBe(el);
    const headerAfter = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(headerAfter.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".body")).toBeNull();

    document.body.innerHTML = "";
  });

  it("does not reset manualOverride when block-id stays the same across re-renders", async () => {
    const container = document.createElement("div");
    document.body.append(container);

    renderTurn(container, "turn-1", { status: "done", text: "first" });
    const el = container.querySelector("metre-thinking-block") as MetreThinkingBlock;
    await el.updateComplete;

    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    expect(header.getAttribute("aria-expanded")).toBe("true");

    // Same block-id, updated payload text: manual override should persist.
    renderTurn(container, "turn-1", { status: "done", text: "first-updated" });
    await el.updateComplete;
    expect(container.querySelector("metre-thinking-block")).toBe(el);
    const headerAfter = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(headerAfter.getAttribute("aria-expanded")).toBe("true");

    document.body.innerHTML = "";
  });
});
