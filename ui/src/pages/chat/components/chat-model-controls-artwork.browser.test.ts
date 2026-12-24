import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { createSessionsListResult } from "../../../test-helpers/chat-model.ts";
import { resetModelSurfaceStates } from "./chat-model-controls-surface.ts";
import { renderChatModelControls, type ChatModelControlsProps } from "./chat-model-controls.ts";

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
