/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../a11y/keyboard-guard.js";
import type { MetreDiffPanel } from "./diff/metre-diff-panel.js";
import "./metre-app.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mountDiff(narrow: boolean) {
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: narrow }));
  const app = document.createElement("metre-app");
  app.model = {
    ...app.model,
    sessions: [{ key: "agent:metre:diff-fixture", label: "差异测试" }],
    selectedKey: "agent:metre:diff-fixture",
    diffText: "diff --git a/example.txt b/example.txt\n--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-old\n+new\n",
  };
  document.body.append(app);
  await app.updateComplete;
  const layout = app.shadowRoot!.querySelector("metre-live-layout")!;
  await layout.updateComplete;
  expect(layout.getAttribute("split-mode")).toBe(narrow ? "overlay" : "dock");
  const bar = app.shadowRoot!.querySelector("metre-topbar")!;
  await bar.updateComplete;
  const buttons = Array.from(bar.shadowRoot!.querySelectorAll<HTMLButtonElement>(".pane-button"));
  const opener = buttons.find((button) => button.textContent?.trim() === "差异")!;
  const destination = buttons.find((button) => button.textContent?.trim() === "工作台")!;
  opener.focus();
  opener.click();
  await app.updateComplete;
  const pane = app.shadowRoot!.querySelector<MetreDiffPanel>("metre-diff-panel")!;
  await pane.updateComplete;
  const closer = pane.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="收起差异"]')!;
  expect(opener.getAttribute("aria-pressed")).toBe("true");
  closer.focus();
  expect(deepActiveElement()).toBe(closer);
  return { app, opener, pane, closer, destination };
}

describe("explicit close of the live Metre Diff pane", () => {
  it.each([false, true])("restores the original Diff opener for narrow=%s", async (narrow) => {
    const { app, opener, pane, closer } = await mountDiff(narrow);
    // JSDOM dispatches the native button's click handler without UA keyboard
    // default actions. The browser receipt covers trusted Enter activation.
    closer.click();
    await app.updateComplete;
    expect(pane.isConnected).toBe(false);
    expect(opener.getAttribute("aria-pressed")).toBe("false");
    expect(deepActiveElement()).toBe(opener);
  });

  it("leaves focus at a new destination chosen during the close event", async () => {
    const { app, pane, closer, destination } = await mountDiff(false);
    app.addEventListener("workbench-close", () => destination.focus(), { once: true });
    closer.click();
    await app.updateComplete;
    expect(pane.isConnected).toBe(false);
    expect(deepActiveElement()).toBe(destination);
  });

  it("does not take back focus when the document already moved out of Diff", async () => {
    const { app, pane, closer, destination } = await mountDiff(true);
    destination.focus();
    closer.click();
    await app.updateComplete;
    expect(pane.isConnected).toBe(false);
    expect(deepActiveElement()).toBe(destination);
  });
});
