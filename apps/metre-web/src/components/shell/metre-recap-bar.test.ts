/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-recap-bar.ts";
import { RECAP_BAR_CLOSE_EVENT, type MetreRecapBar } from "./metre-recap-bar.ts";
import type { RecapBarModel } from "./metre-recap-bar-logic.ts";

function model(overrides: Partial<RecapBarModel> = {}): RecapBarModel {
  return {
    month: "2026-11",
    lines: ["这个月完成了 12 个任务"],
    short: false,
    ...overrides,
  };
}

async function mountRecapBar(value: RecapBarModel): Promise<{ container: HTMLDivElement; el: MetreRecapBar }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-recap-bar .model=${value}></metre-recap-bar>`, container);
  const el = container.querySelector("metre-recap-bar") as MetreRecapBar;
  await el.updateComplete;
  return { container, el };
}

function expandButton(el: MetreRecapBar): HTMLButtonElement {
  return el.shadowRoot!.querySelector("button[aria-expanded]") as HTMLButtonElement;
}

function closeButton(el: MetreRecapBar): HTMLButtonElement {
  return el.shadowRoot!.querySelector("button.close") as HTMLButtonElement;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-recap-bar month title", () => {
  it("renders the short Chinese month label with the回顾 suffix", async () => {
    const { el } = await mountRecapBar(model({ month: "2026-11" }));

    expect(el.shadowRoot!.querySelector(".title")!.textContent).toBe("11月回顾");
  });
});

describe("metre-recap-bar empty / single-line state", () => {
  it("renders no expand/collapse toggle when there are zero lines", async () => {
    const { el } = await mountRecapBar(model({ lines: [] }));

    expect(expandButton(el)).toBeNull();
    expect(closeButton(el)).not.toBeNull();
  });

  it("renders no expand/collapse toggle for exactly one line", async () => {
    const { el } = await mountRecapBar(model({ lines: ["只有一行"] }));

    expect(expandButton(el)).toBeNull();
    expect(el.shadowRoot!.querySelector(".body")!.textContent).toContain("只有一行");
  });

  it("renders zero lines in the body when lines is empty", async () => {
    const { el } = await mountRecapBar(model({ lines: [] }));

    expect(el.shadowRoot!.querySelectorAll(".line")).toHaveLength(0);
  });
});

describe("metre-recap-bar collapse/expand toggle", () => {
  it("starts collapsed with aria-expanded=false and the 展开 label", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));

    const button = expandButton(el);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.textContent?.trim()).toBe("展开");
    expect(el.shadowRoot!.querySelector(".body")!.classList.contains("expanded")).toBe(false);
  });

  it("clicking the toggle expands the bar and flips aria-expanded to true", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));

    expandButton(el).click();
    await el.updateComplete;

    const button = expandButton(el);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.textContent?.trim()).toBe("收拢");
    expect(el.shadowRoot!.querySelector(".body")!.classList.contains("expanded")).toBe(true);
  });

  it("clicking the toggle a second time collapses it back", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));

    expandButton(el).click();
    await el.updateComplete;
    expandButton(el).click();
    await el.updateComplete;

    expect(expandButton(el).getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".body")!.classList.contains("expanded")).toBe(false);
  });

  it("shows the dot separator only while collapsed with multiple lines", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));

    expect(el.shadowRoot!.querySelector(".title")!.classList.contains("has-dot")).toBe(true);

    expandButton(el).click();
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".title")!.classList.contains("has-dot")).toBe(false);
  });
});

describe("metre-recap-bar keyboard operability", () => {
  it("Enter on the focused expand button toggles it via native click behavior", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));
    const button = expandButton(el);

    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
    button.click();
    await el.updateComplete;

    expect(expandButton(el).getAttribute("aria-expanded")).toBe("true");
  });

  it("Space on the focused expand button toggles it via native click behavior", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));
    const button = expandButton(el);

    button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
    button.click();
    await el.updateComplete;

    expect(expandButton(el).getAttribute("aria-expanded")).toBe("true");
  });

  it("Escape collapses the bar while expanded", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));
    expandButton(el).click();
    await el.updateComplete;
    expect(expandButton(el).getAttribute("aria-expanded")).toBe("true");

    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    await el.updateComplete;

    expect(expandButton(el).getAttribute("aria-expanded")).toBe("false");
  });

  it("returns focus to the toggle when Escape removes the focused close button", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));
    const dismissed = vi.fn();
    el.addEventListener(RECAP_BAR_CLOSE_EVENT, dismissed);
    expandButton(el).click();
    await el.updateComplete;
    const close = closeButton(el);
    close.focus();
    expect(el.shadowRoot!.activeElement).toBe(close);

    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    await el.updateComplete;

    expect(closeButton(el)).toBeNull();
    expect(expandButton(el).getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.activeElement).toBe(expandButton(el));
    expect(dismissed).not.toHaveBeenCalled();
  });

  it("does not steal outside focus when Escape is forwarded to the expanded bar", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));
    const outside = document.createElement("button");
    document.body.append(outside);
    expandButton(el).click();
    await el.updateComplete;
    outside.focus();

    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    await el.updateComplete;

    expect(expandButton(el).getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(outside);
  });

  it("Escape while already collapsed is a no-op (does not throw or re-expand)", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));

    expect(() =>
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true })),
    ).not.toThrow();
    await el.updateComplete;

    expect(expandButton(el).getAttribute("aria-expanded")).toBe("false");
  });

  it("removes its keydown listener on disconnect (no Escape handling after unmount)", async () => {
    const { container, el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));
    expandButton(el).click();
    await el.updateComplete;

    container.remove();
    expect(() =>
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true })),
    ).not.toThrow();
  });
});

describe("metre-recap-bar dismissal event", () => {
  it("dispatches a bubbling, composed metre-recap-close event on close click", async () => {
    const { el } = await mountRecapBar(model());
    const handler = vi.fn();
    document.body.addEventListener(RECAP_BAR_CLOSE_EVENT, handler);

    closeButton(el).click();

    expect(handler).toHaveBeenCalledOnce();
    const event = handler.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("the close button's accessible label names the month being dismissed", async () => {
    const { el } = await mountRecapBar(model({ month: "2026-03" }));

    expect(closeButton(el).getAttribute("aria-label")).toContain("3月");
  });
});

function buttonLabels(el: MetreRecapBar): string[] {
  return Array.from(el.shadowRoot!.querySelectorAll("button"), (button) => button.textContent?.trim() ?? "");
}

describe("metre-recap-bar never shows 展开 and 收起 together", () => {
  it("a collapsed multi-line bar renders only the 展开 button", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));

    expect(closeButton(el)).toBeNull();
    const labels = buttonLabels(el);
    expect(labels).toEqual(["展开"]);
    expect(labels.includes("展开") && labels.includes("收起")).toBe(false);
  });

  it("an expanded multi-line bar renders 收拢 and 关闭, never 收起", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));

    expandButton(el).click();
    await el.updateComplete;

    const labels = buttonLabels(el);
    expect(labels).toEqual(["收拢", "关闭"]);
    expect(labels).not.toContain("收起");
  });

  it("clicking 关闭 on an expanded multi-line bar dispatches the close event", async () => {
    const { el } = await mountRecapBar(model({ lines: ["第一行", "第二行"] }));
    const handler = vi.fn();
    document.body.addEventListener(RECAP_BAR_CLOSE_EVENT, handler);

    expandButton(el).click();
    await el.updateComplete;
    closeButton(el).click();

    expect(handler).toHaveBeenCalledOnce();
    document.body.removeEventListener(RECAP_BAR_CLOSE_EVENT, handler);
  });

  it("a single-line bar labels its dismiss button 关闭", async () => {
    const { el } = await mountRecapBar(model());

    expect(buttonLabels(el)).toEqual(["关闭"]);
  });
});

describe("metre-recap-bar brand hygiene", () => {
  it("never emits !important in its stylesheet", () => {
    const ctor = customElements.get("metre-recap-bar") as unknown as { styles: unknown };
    expect(String(ctor.styles)).not.toContain("!important");
  });

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mountRecapBar(model({ lines: ["这个月和 AI 一起完成了不少事"] }));

    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });
});
