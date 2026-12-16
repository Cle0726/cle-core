/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildScenarioAppSnapshot } from "../testing/scenario-app-model.js";
import { loadScenarioFixture } from "../testing/scenario-loader.js";
import { MetreApp } from "./metre-app.js";
import type { MetreLiveLayout } from "./shell/metre-live-layout.js";

function mockDockMedia() {
  const media = new EventTarget();
  let narrow = false;
  Object.defineProperty(media, "matches", { get: () => narrow });
  vi.stubGlobal("matchMedia", () => media);
  return (next: boolean) => {
    narrow = next;
    const change = new Event("change");
    Object.defineProperty(change, "matches", { value: narrow });
    media.dispatchEvent(change);
  };
}

async function mount() {
  const app = document.createElement("metre-app");
  app.model = { connection: "connected", selectedKey: null, sessions: [] };
  document.body.append(app);
  await app.updateComplete;
  return app;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("the live Metre dock viewport", () => {
  it("bounds the real desktop live shell and releases the height contract in mobile overlay", async () => {
    const setNarrow = mockDockMedia();
    const app = await mount();
    const css = MetreApp.styles.map((sheet) => sheet.cssText).join("\n");
    expect(app).toBeInstanceOf(MetreApp);
    expect(app.hasAttribute("data-live-dock-viewport")).toBe(true);
    expect(css).toMatch(
      /:host\(\[data-live-dock-viewport\]\)\s*\{[^}]*height:\s*100vh;[^}]*height:\s*100dvh;[^}]*min-height:\s*0/,
    );
    expect(app.shadowRoot?.querySelector("metre-offline-banner")?.nextElementSibling?.localName).toBe(
      "metre-live-layout",
    );
    const layout = app.shadowRoot?.querySelector<MetreLiveLayout>("metre-live-layout");
    const topbar = app.shadowRoot?.querySelector("metre-topbar");
    const score = [...(topbar?.shadowRoot?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent?.trim() === "总谱",
    );
    expect(score).toBeDefined();
    score?.click();
    await app.updateComplete;
    await layout?.updateComplete;
    expect(layout?.workbenchOpen).toBe(true);

    setNarrow(true);
    await app.updateComplete;
    await layout?.updateComplete;
    expect(app.hasAttribute("data-live-dock-viewport")).toBe(false);
    expect(app.shadowRoot?.querySelector("metre-live-layout")).toBe(layout);
    expect(layout?.splitMode).toBe("overlay");
    expect(layout?.workbenchOpen).toBe(true);

    setNarrow(false);
    await app.updateComplete;
    await layout?.updateComplete;
    expect(app.hasAttribute("data-live-dock-viewport")).toBe(true);
    expect(layout?.splitMode).toBe("dock");
    expect(layout?.workbenchOpen).toBe(true);
  });

  it("preserves the independent full-shell scenario's document height even in dock mode", async () => {
    mockDockMedia();
    const app = await mount();
    app.scenarioSnapshot = buildScenarioAppSnapshot(loadScenarioFixture("mw-split-board"));
    await app.updateComplete;
    expect(app.shadowRoot?.querySelector("metre-live-layout")).not.toBeNull();
    expect(app.hasAttribute("data-live-dock-viewport")).toBe(false);
    app.scenarioSnapshot = null;
    await app.updateComplete;
    expect(app.hasAttribute("data-live-dock-viewport")).toBe(true);
  });
});
