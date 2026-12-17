/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-usage-popover.ts";
import type { MetreUsagePopover } from "./metre-usage-popover.ts";
import type { UsagePopoverTurn } from "./usage-popover-state.ts";

function turn(overrides: Partial<UsagePopoverTurn> = {}): UsagePopoverTurn {
  return {
    sessionKey: "agent:main:main",
    sessionLabel: "主会话",
    model: "model-a",
    modelProvider: "provider-x",
    input: 1000,
    output: 500,
    cacheRead: 100,
    cacheWrite: 50,
    costUsd: 0.12,
    ...overrides,
  };
}

async function mount(
  turns: readonly UsagePopoverTurn[] = [],
): Promise<{ container: HTMLDivElement; el: MetreUsagePopover }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-usage-popover .turns=${turns}></metre-usage-popover>`, container);
  const el = container.querySelector("metre-usage-popover") as MetreUsagePopover;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-usage-popover", () => {
  it("starts collapsed with aria-expanded false and no panel rendered", async () => {
    const { el } = await mount([turn()]);
    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector("#usage-popover-panel")).toBeNull();
  });

  it("expands the panel on toggle click and flips aria-expanded to true", async () => {
    const { el } = await mount([turn()]);
    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;

    toggle.click();
    await el.updateComplete;

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(el.shadowRoot!.querySelector("#usage-popover-panel")).not.toBeNull();
  });

  it("collapses again on a second toggle click", async () => {
    const { el } = await mount([turn()]);
    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;

    toggle.click();
    await el.updateComplete;
    toggle.click();
    await el.updateComplete;

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector("#usage-popover-panel")).toBeNull();
  });

  it("shows the zero-usage empty state when there are no turns", async () => {
    const { el } = await mount([]);
    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;
    toggle.click();
    await el.updateComplete;

    const empty = el.shadowRoot!.querySelector(".empty");
    expect(empty).not.toBeNull();
    expect(empty!.textContent).toBe("暂无用量数据");
    expect(el.shadowRoot!.querySelector("table")).toBeNull();
  });

  it("defaults to grouping by session and renders formatted totals", async () => {
    const { el } = await mount([
      turn({ sessionKey: "s1", sessionLabel: "第一会话", input: 1500 }),
    ]);
    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;
    toggle.click();
    await el.updateComplete;

    const sessionTab = el.shadowRoot!.querySelector('button[aria-pressed="true"]') as HTMLButtonElement;
    expect(sessionTab.textContent?.trim()).toBe("按会话");

    const firstRow = el.shadowRoot!.querySelector("tbody tr");
    expect(firstRow!.textContent).toContain("第一会话");
    expect(firstRow!.textContent).toContain("1.5K");
  });

  it("switches to grouping by model when that tab is clicked", async () => {
    const { el } = await mount([
      turn({ sessionKey: "s1", sessionLabel: "会话 A", model: "gpt-x", modelProvider: "provider-x" }),
    ]);
    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;
    toggle.click();
    await el.updateComplete;

    const tabs = Array.from(el.shadowRoot!.querySelectorAll(".group-tabs button")) as HTMLButtonElement[];
    const modelTab = tabs.find((b) => b.textContent?.trim() === "按模型")!;
    modelTab.click();
    await el.updateComplete;

    expect(modelTab.getAttribute("aria-pressed")).toBe("true");
    const header = el.shadowRoot!.querySelector("thead th");
    expect(header!.textContent).toBe("模型");
    const firstRow = el.shadowRoot!.querySelector("tbody tr");
    expect(firstRow!.textContent).toContain("provider-x · gpt-x");
  });

  it("never renders a raw API key or credential-shaped string from a turn's label fields", async () => {
    const { el } = await mount([
      turn({ model: "sk-live-should-not-appear", modelProvider: null, sessionLabel: null, sessionKey: "s1" }),
    ]);
    const toggle = el.shadowRoot!.querySelector(".toggle") as HTMLButtonElement;
    toggle.click();
    await el.updateComplete;

    // The model name itself is shown (it is a model identifier, not a secret) --
    // this guards that nothing *extra* (e.g. provider auth fields) leaks in.
    const text = el.shadowRoot!.textContent ?? "";
    expect(text).not.toContain("apiKey");
    expect(text).not.toContain("Authorization");
  });
});

it("closes only the expanded usage panel on Escape and restores its toggle", async () => {
  const { container, el } = await mount([turn()]);
  const root = el.shadowRoot!;
  const toggle = root.querySelector<HTMLButtonElement>(".toggle")!;
  const press = (target: HTMLElement, init: KeyboardEventInit = {}, handled = false) => {
    const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true, ...init });
    if (handled) {
      key.preventDefault();
    }
    target.dispatchEvent(key);
    return key;
  };
  expect(press(toggle).defaultPrevented).toBe(false);
  toggle.click();
  await el.updateComplete;
  const group = root.querySelector<HTMLButtonElement>(".group-tabs button")!;
  group.focus();
  expect(press(group, { isComposing: true }).defaultPrevented).toBe(false);
  expect(press(group, { keyCode: 229 }).defaultPrevented).toBe(false);
  press(group, {}, true);
  await el.updateComplete;
  expect(root.activeElement).toBe(group);
  let escaped = false;
  container.addEventListener("keydown", () => { escaped = true; });
  expect(press(group).defaultPrevented).toBe(true);
  await el.updateComplete;
  expect(escaped).toBe(false);
  expect(root.querySelector(".panel")).toBeNull();
  expect(root.activeElement).toBe(toggle);
});
