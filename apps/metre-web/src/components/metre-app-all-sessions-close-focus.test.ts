/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../a11y/keyboard-guard.js";
import "./metre-app.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mountAllSessions(narrow: boolean) {
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: narrow }));
  const app = document.createElement("metre-app");
  app.model = {
    ...app.model,
    sessions: [{ key: "agent:metre:all-sessions-fixture", label: "会话 A" }],
    selectedKey: "agent:metre:all-sessions-fixture",
  };
  document.body.append(app);
  await app.updateComplete;
  const root = app.shadowRoot!;
  const layout = root.querySelector("metre-live-layout")!;
  await layout.updateComplete;
  expect(layout.getAttribute("split-mode")).toBe(narrow ? "overlay" : "dock");

  const opener = root.querySelector<HTMLButtonElement>(".sidebar-footer-all-sessions")!;
  expect(opener.textContent?.trim()).toBe("全部会话");
  opener.focus();
  expect(deepActiveElement()).toBe(opener);
  opener.click();
  await app.updateComplete;

  const board = root.querySelector("metre-all-sessions-board")!;
  await board.updateComplete;
  const closer = board.shadowRoot!.querySelector<HTMLButtonElement>(
    'button[aria-label="收起全部会话"]',
  )!;
  expect(opener.getAttribute("aria-pressed")).toBe("true");
  closer.focus();
  expect(deepActiveElement()).toBe(closer);
  return { app, board, opener, closer };
}

describe("live All Sessions board explicit close", () => {
  it.each([false, true])("returns focus to the original footer opener (narrow=%s)", async (narrow) => {
    const { app, board, opener, closer } = await mountAllSessions(narrow);
    // JSDOM has no native Tab/Enter defaults: exercise the same actual button's click path.
    closer.click();
    await app.updateComplete;
    expect(board.isConnected).toBe(false);
    expect(opener.isConnected).toBe(true);
    expect(opener.getAttribute("aria-pressed")).toBe("false");
    expect(deepActiveElement()).toBe(opener);
  });

  it("leaves focus on a control outside All Sessions when the board closes", async () => {
    const { app, board, opener, closer } = await mountAllSessions(false);
    const outside = document.createElement("button");
    outside.textContent = "其他控件";
    document.body.append(outside);
    outside.focus();
    expect(deepActiveElement()).toBe(outside);
    // Model a pointer activation that doesn't focus the clicked button.
    closer.click();
    await app.updateComplete;
    expect(board.isConnected).toBe(false);
    expect(opener.getAttribute("aria-pressed")).toBe("false");
    expect(deepActiveElement()).toBe(outside);
  });

  it("does not override a newer focus move even if that control blurs before repaint", async () => {
    const { app, board, closer } = await mountAllSessions(false);
    const outside = document.createElement("button");
    document.body.append(outside);
    let focusedDuringClose = false;
    let focusAfterBlur: Element | null | undefined;
    app.addEventListener("workbench-close", () => {
      outside.focus();
      focusedDuringClose = deepActiveElement() === outside;
      outside.blur();
      focusAfterBlur = deepActiveElement();
    }, { once: true });

    closer.click();
    await app.updateComplete;
    expect(board.isConnected).toBe(false);
    expect(focusedDuringClose).toBe(true);
    expect(
      focusAfterBlur === null || focusAfterBlur === document.body || focusAfterBlur === document.documentElement,
    ).toBe(true);
    expect(deepActiveElement() === focusAfterBlur).toBe(true);
  });

  it("does not restore outgoing board focus into a reconnected app", async () => {
    const { app, board, opener, closer } = await mountAllSessions(false);
    let detachedBeforeReconnect = false;
    let reconnectedBeforeRepaint = false;
    app.addEventListener("workbench-close", () => {
      app.remove();
      detachedBeforeReconnect = !app.isConnected;
      document.body.append(app);
      reconnectedBeforeRepaint = app.isConnected;
    }, { once: true });

    closer.click();
    await app.updateComplete;
    expect(detachedBeforeReconnect).toBe(true);
    expect(reconnectedBeforeRepaint).toBe(true);
    expect(board.isConnected).toBe(false);
    expect(opener.isConnected).toBe(true);
    expect(opener.getAttribute("aria-pressed")).toBe("false");
    const focus = deepActiveElement();
    expect(focus === null || focus === document.body || focus === document.documentElement).toBe(true);
  });

  it("does not return focus to the hidden footer when the dock sidebar was collapsed", async () => {
    const { app, board, closer } = await mountAllSessions(false);
    const topbar = app.shadowRoot!.querySelector("metre-topbar")!;
    await topbar.updateComplete;
    const hamburger = topbar.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="切换侧边栏"]')!;
    hamburger.click();
    await app.updateComplete;
    const layout = app.shadowRoot!.querySelector("metre-live-layout")!;
    await layout.updateComplete;
    expect(layout.hasAttribute("sidebar-open")).toBe(false);
    expect(deepActiveElement()).toBe(closer);

    closer.click();
    await app.updateComplete;
    expect(board.isConnected).toBe(false);
    expect(deepActiveElement()).toBeNull();
  });
});
