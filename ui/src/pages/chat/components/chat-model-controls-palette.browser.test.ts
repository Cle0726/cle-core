/// <reference types="@vitest/browser-playwright" />
/// <reference types="vite/client" />

import { render } from "lit";
import { expect, it } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { createSessionsListResult } from "../../../test-helpers/chat-model.ts";
import { resetModelSurfaceStates } from "./chat-model-controls-surface.ts";
import { renderChatModelControls, type ChatModelControlsProps } from "./chat-model-controls.ts";
import stockGlass from "../../../styles/boot/990-glass.css?inline";
import pickerLayout from "../../../styles/chat/layout.css?inline";
import stockNight from "../../../styles/skin-night.css?inline";

it.each([
  { mode: "light", width: 1440 },
  { mode: "dark", width: 820 },
])(
  "keeps the populated All catalog and row hover on their own palette at $width ($mode)",
  async ({ mode, width }) => {
    await page.viewport(width, 800);
    const sheet = document.createElement("style");
    // Stock night styles ship independently and may be installed after the native catalog.
    sheet.textContent = pickerLayout + stockNight + stockGlass;
    document.head.append(sheet);
    const root = document.createElement("div");
    root.className = "agent-chat__input";
    // The catalog opens above the composer; place the real trigger inside the viewport.
    root.style.cssText = "position:fixed;top:65vh;left:35vw;width:260px;display:flex;";
    document.body.append(root);
    const html = document.documentElement;
    const saved = [
      html.getAttribute("data-theme-mode"),
      html.hasAttribute("data-pinkie-night"),
    ] as const;
    const previousMode = html.getAttribute("data-laolao-mode");
    html.setAttribute("data-laolao-mode", "chat");
    html.dataset.themeMode = mode;
    html.toggleAttribute("data-pinkie-night", mode === "dark");
    const props: ChatModelControlsProps = {
      activeRunId: null,
      connected: true,
      draftScope: root,
      gatewayAvailable: true,
      loading: false,
      modelCatalog: ["gpt-5", "o3", "o4-mini", "gpt-4o"].map((id) => ({
        id,
        name: id,
        provider: "openai",
        reasoning: true,
      })),
      modelSwitching: false,
      sending: false,
      sessionKey: "main",
      stream: null,
      sessionsResult: createSessionsListResult({ model: "gpt-5" }),
      onRequestUpdate: () => paint(),
    };
    const paint = () => render(renderChatModelControls(props), root);
    try {
      paint();
      const details = root.querySelector<HTMLDetailsElement>("details")!;
      const opened = new Promise<void>((resolve) => {
        details.addEventListener("toggle", () => resolve(), { once: true });
      });
      details.querySelector<HTMLElement>("summary")!.click();
      await opened;
      root.querySelector<HTMLElement>('[data-pinkie-model-filter="all"]')!.click();
      const scroller = root.querySelector<HTMLElement>(
        ".chat-controls__model-options, .chat-controls__model-browser",
      )!;
      const rows = [...scroller.querySelectorAll<HTMLButtonElement>("[data-chat-model-option]")];
      expect(rows.filter((item) => !item.hidden)).toHaveLength(4);
      if (mode === "light") {
        expect(
          getComputedStyle(details.querySelector(".chat-controls__inline-select-label")!).color,
        ).toBe("rgb(90, 80, 104)");
      }
      expect(getComputedStyle(root.querySelector("[data-cle-effort-trigger]")!).borderRadius).toBe(
        "8px",
      );
      const activeTab = root.querySelector<HTMLElement>('[data-pinkie-model-filter="all"]')!;
      expect(getComputedStyle(activeTab).opacity).toBe(mode === "light" ? "0.85" : "1");
      expect(getComputedStyle(scroller).backgroundColor).toBe("rgba(0, 0, 0, 0)");
      const row = rows.find((item) => item.getAttribute("aria-selected") === "false")!;
      await userEvent.hover(row);
      const swatch = document.createElement("span");
      swatch.style.backgroundColor = "color-mix(in srgb, var(--model-ink) 5%, transparent)";
      row.append(swatch);
      await expect
        .poll(() => getComputedStyle(row).backgroundColor)
        .toBe(getComputedStyle(swatch).backgroundColor);
      expect(getComputedStyle(row).borderTopWidth).toBe("0px");
      expect(getComputedStyle(row).borderTopColor).toBe(getComputedStyle(row).color);
    } finally {
      render(null, root);
      root.remove();
      sheet.remove();
      if (saved[0] === null) {
        html.removeAttribute("data-theme-mode");
      } else {
        html.setAttribute("data-theme-mode", saved[0]);
      }
      html.toggleAttribute("data-pinkie-night", saved[1]);
      if (previousMode === null) {
        html.removeAttribute("data-laolao-mode");
      } else {
        html.setAttribute("data-laolao-mode", previousMode);
      }
      resetModelSurfaceStates();
    }
  },
);

it("centers the stationary night tier gradient only for reduced motion outside Metre", async () => {
  const html = document.documentElement;
  const mode = html.getAttribute("data-laolao-mode");
  const night = html.hasAttribute("data-pinkie-night");
  const fixture = document.createElement("div");
  const style = document.createElement("style");
  style.textContent = pickerLayout;
  document.head.append(style);
  fixture.innerHTML = `<details data-cle-native-model-picker></details>
    <button class="cle-native-model-picker__switch" data-pinkie-material="off" style="--pinkie-night-type-motion:none"><span class="pinkie-external-tier">关闭</span></button>`;
  document.body.append(fixture);
  const tier = fixture.querySelector("span")!;
  const media = cdp();
  try {
    html.setAttribute("data-pinkie-night", "");
    html.setAttribute("data-laolao-mode", "chat");
    await media.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
    });
    expect(getComputedStyle(tier).backgroundPosition).not.toBe("50% 50%");
    await media.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await expect.poll(() => getComputedStyle(tier).backgroundPosition).toBe("50% 50%");
    html.setAttribute("data-laolao-mode", "metre");
    expect(getComputedStyle(tier).backgroundPosition).not.toBe("50% 50%");
  } finally {
    await media.send("Emulation.setEmulatedMedia", { features: [] });
    fixture.remove();
    style.remove();
    html.toggleAttribute("data-pinkie-night", night);
    if (mode === null) {
      html.removeAttribute("data-laolao-mode");
    } else {
      html.setAttribute("data-laolao-mode", mode);
    }
  }
});
