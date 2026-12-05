/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import { MetreThinkingBlock, MetreThinkingPinEvent } from "./metre-thinking-block.ts";

async function mountBlock(
  payload: unknown,
  pinned = false,
  reducedMotion = false,
): Promise<{ container: HTMLDivElement; el: MetreThinkingBlock }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-thinking-block
      id="th-1"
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
});
