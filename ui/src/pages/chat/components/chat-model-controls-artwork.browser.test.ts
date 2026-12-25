import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { createSessionsListResult } from "../../../test-helpers/chat-model.ts";
import { resetModelSurfaceStates } from "./chat-model-controls-surface.ts";
import { renderChatModelControls, type ChatModelControlsProps } from "./chat-model-controls.ts";
import pickerLayout from "../../../styles/chat/layout.css?inline";

// The gateway can include per-model reasoning tiers beyond the base catalog type.
const REASONING_LEVELS = {
  thinkingLevels: [
    { id: "low", label: "Low" },
    { id: "high", label: "High" },
  ],
};

const roots: HTMLElement[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
  for (const name of ["data-laolao-mode", "data-pinkie-night", "data-pinkie-reduce-motion"]) {
    document.documentElement.removeAttribute(name);
  }
  resetModelSurfaceStates();
});

it("paints each native semantic tier by day and night, respects reduced motion and ignores legacy-only elements", () => {
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
  const root = document.createElement("div");
  const legacy = document.createElement("button");
  legacy.className = "pinkie-effort-trigger";
  legacy.dataset.pinkieMaterial = "high";
  legacy.innerHTML = '<span class="pinkie-external-tier">Legacy</span>';
  roots.push(root, legacy);
  document.body.append(root, legacy);
  const onModelSelect = vi.fn();
  const onThinkingSelect = vi.fn();
  const props: ChatModelControlsProps = {
    activeRunId: null,
    connected: true,
    draftScope: root,
    gatewayAvailable: true,
    loading: false,
    modelCatalog: [
      {
        id: "gpt-5",
        name: "GPT-5",
        provider: "openai",
        reasoning: true,
        ...REASONING_LEVELS,
      },
    ],
    modelSwitching: false,
    sending: false,
    sessionKey: "main",
    sessionsResult: createSessionsListResult({ model: "gpt-5" }),
    stream: null,
    onModelSelect,
    onThinkingSelect,
    onRequestUpdate: () => paint(),
  };
  const paint = () => render(renderChatModelControls(props), root);
  paint();
  const switcher = root.querySelector<HTMLButtonElement>("[data-cle-effort-trigger]")!;
  switcher.click();
  const range = root.querySelector<HTMLInputElement>("[data-chat-thinking-slider]")!;
  const tiers = ["off", "minimal", "low", "medium", "high", "xhigh", "adaptive", "max", "ultra"];
  for (const night of [false, true]) {
    document.documentElement.toggleAttribute("data-pinkie-night", night);
    for (const [index, tier] of tiers.entries()) {
      range.value = String(index);
      range.dispatchEvent(new Event("input", { bubbles: true }));
      expect(switcher.dataset.pinkieMaterial).toBe(tier);
      const style = getComputedStyle(switcher.querySelector(".pinkie-external-tier")!);
      expect(style.webkitTextFillColor).toBe("rgba(0, 0, 0, 0)");
      expect(style.animationName).toBe("none");
      expect(style.backgroundImage === "none").toBe(!night && tier === "off");
      expect(getComputedStyle(switcher).getPropertyValue("--pinkie-outside-ink")).not.toBe("");
      expect(root.querySelector<HTMLElement>(".cle-native-model-picker__frame")!.dataset.tier).toBe(
        tier,
      );
    }
  }
  expect(getComputedStyle(legacy.firstElementChild!).backgroundImage).toBe("none");
  expect(getComputedStyle(legacy.firstElementChild!).webkitTextFillColor).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(onModelSelect).not.toHaveBeenCalled();
  expect(onThinkingSelect).not.toHaveBeenCalled();
});

it("keeps the native effort popup anchored when only the effort button changes size", async () => {
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  const sheet = document.createElement("style");
  sheet.textContent = pickerLayout;
  document.head.append(sheet);
  const pane = document.createElement("div");
  pane.className = "chat-main";
  pane.style.cssText = "position:fixed;inset:0 auto auto 0;width:100vw;height:650px;";
  const composer = document.createElement("div");
  composer.className = "agent-chat__composer-shell";
  composer.style.cssText = "position:absolute;left:120px;top:420px;width:280px;height:120px;";
  const root = document.createElement("div");
  root.style.cssText = "display:flex;align-items:center;width:280px;height:30px;";
  composer.append(root);
  pane.append(composer);
  document.body.append(pane);
  roots.push(pane);
  const props: ChatModelControlsProps = {
    activeRunId: null,
    connected: true,
    draftScope: root,
    gatewayAvailable: true,
    loading: false,
    modelCatalog: [{ id: "gpt-5", name: "GPT-5", provider: "openai", reasoning: true }],
    modelSwitching: false,
    sending: false,
    sessionKey: "main",
    sessionsResult: createSessionsListResult({ model: "gpt-5" }),
    stream: null,
    onRequestUpdate: () => paint(),
  };
  const paint = () => render(renderChatModelControls(props), root);
  try {
    paint();
    const details = root.querySelector<HTMLDetailsElement>("details")!;
    details.style.cssText = "flex:0 0 130px;width:130px;position:relative;";
    const effort = root.querySelector<HTMLButtonElement>("[data-cle-effort-trigger]")!;
    effort.style.cssText = "width:60px;max-width:none;flex:0 0 60px;";
    const summary = details.querySelector<HTMLElement>("summary")!;
    summary.click();
    root.querySelector<HTMLButtonElement>('[data-pinkie-model-filter="all"]')!.click();
    await vi.waitFor(() =>
      expect(
        details
          .querySelector("[data-pinkie-picker-surface]")
          ?.hasAttribute("data-cle-popup-bounded"),
      ).toBe(true),
    );
    const browser = root.querySelector<HTMLElement>(".chat-controls__model-options")!;
    const row = root.querySelector<HTMLButtonElement>("[data-chat-model-option]")!;
    // The catalog scroller owns the 2px inset; stock provider wrappers must not
    // add another 8px inset or clip the native row.
    expect(row.getBoundingClientRect().left - browser.getBoundingClientRect().left).toBeCloseTo(
      2,
      0,
    );
    expect(row.getBoundingClientRect().width).toBeCloseTo(browser.clientWidth - 4, 0);
    summary.click();
    expect(details.open).toBe(false);
    effort.click();
    const menu = details.querySelector<HTMLElement>("[data-pinkie-picker-surface]")!;
    await vi.waitFor(() => expect(menu.hasAttribute("data-cle-popup-bounded")).toBe(true));
    const left = () => Number.parseFloat(menu.style.getPropertyValue("--cle-picker-left"));
    await vi.waitFor(() =>
      expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        composer.getBoundingClientRect().top,
      ),
    );
    const initial = left();
    expect(getComputedStyle(effort).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    effort.style.cssText = "width:120px;max-width:none;flex:0 0 120px;";
    await vi.waitFor(() => expect(left()).toBeCloseTo(initial + 60, 0));
    expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      composer.getBoundingClientRect().top,
    );
  } finally {
    render(null, root);
    sheet.remove();
  }
});
