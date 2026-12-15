/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../a11y/keyboard-guard.js";
import "./metre-app.js";
import {
  EMPTY_NOTIFICATION_STATE,
  enqueueNotification,
  MAX_NOTIFICATIONS,
} from "./notifications/notification-store.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function sample50() {
  let state = EMPTY_NOTIFICATION_STATE;
  for (let index = 1; index <= MAX_NOTIFICATIONS; index++) {
    state = enqueueNotification(state, {
      id: `fixture-notice-${index}`,
      kind: "task_complete",
      threadId: `agent:metre:fixture-${index}`,
      title: `样例通知 ${index}：文件核对完成`,
      summary: "合成示例，不含真实项目",
      createdAt: index,
    });
  }
  return state;
}

function escape(target: EventTarget, isComposing = false): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    isComposing,
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

type BellActivation = "keyboard" | "pointer-body" | "pointer-with-another-focus";

async function mountTray(
  activation: BellActivation = "keyboard",
  beforeActivation?: (app: HTMLElement, bell: HTMLButtonElement) => void,
) {
  vi.stubGlobal("innerWidth", 820);
  vi.stubGlobal("innerHeight", 900);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => Object.assign(new EventTarget(), { matches: true })),
  );

  const app = document.createElement("metre-app");
  app.model = {
    ...app.model,
    notifications: sample50().items,
    sessions: [{ key: "agent:metre:running-fixture", label: "样例核对会话", hasActiveRun: true }],
  };
  document.body.append(app);
  await app.updateComplete;
  const topbar = app.shadowRoot!.querySelector("metre-topbar")!;
  await topbar.updateComplete;
  const bell = topbar.shadowRoot!.querySelector<HTMLButtonElement>(".notifications-button")!;
  const other = topbar.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="切换侧边栏"]')!;
  beforeActivation?.(app, bell);
  if (activation === "keyboard") {
    bell.focus();
  } else if (activation === "pointer-with-another-focus") {
    other.focus();
  }
  const beforeClick =
    activation === "keyboard"
      ? bell
      : activation === "pointer-with-another-focus"
        ? other
        : document.body;
  expect(deepActiveElement()).toBe(beforeClick);
  // A dispatched click has no UA pointer-focus default. detail=0 models activation
  // by key; detail=1 models the observed nonfocusing pointer click in Safari.
  bell.addEventListener("click", () => expect(deepActiveElement()).toBe(beforeClick), {
    once: true,
  });
  bell.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      composed: true,
      detail: activation === "keyboard" ? 0 : 1,
    }),
  );
  await app.updateComplete;
  const tray = app.shadowRoot!.querySelector("metre-notification-center")!;
  await tray.updateComplete;
  await Promise.resolve();
  return { app, topbar, bell, tray };
}

describe("live notification dropdown at the real queue cap", () => {
  it("does not give a standalone bell an unowned disclosure state", async () => {
    const topbar = document.createElement("metre-topbar");
    document.body.append(topbar);
    await topbar.updateComplete;
    const bell = topbar.shadowRoot!.querySelector<HTMLButtonElement>(".notifications-button")!;
    expect(bell.hasAttribute("aria-expanded")).toBe(false);
  });

  it("keeps the bell collapsed when a different live overlay is open", async () => {
    const { app, bell, topbar, tray } = await mountTray();
    const region = tray.shadowRoot!.querySelector<HTMLElement>(".notification-region")!;
    expect(escape(region).defaultPrevented).toBe(true);
    await app.updateComplete;
    await topbar.updateComplete;
    const helpButton = topbar.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[aria-label="快捷键一览"]',
    )!;
    helpButton.click();
    await app.updateComplete;
    await topbar.updateComplete;
    expect(app.shadowRoot!.querySelector("metre-shortcuts-help")).not.toBeNull();
    expect(app.shadowRoot!.querySelector("metre-notification-center")).toBeNull();
    expect(bell.getAttribute("aria-expanded")).toBe("false");
  });


  it("exposes the mounted bell's collapsed, opened and Escape-closed states", async () => {
    const action = vi.fn();
    const { app, bell, topbar, tray } = await mountTray("keyboard", (mounted, trigger) => {
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      for (const eventName of [
        "metre-notification-mark-read",
        "metre-notification-mark-all-read",
        "metre-notification-clear",
        "metre-notification-clear-all",
      ]) {
        mounted.addEventListener(eventName, action);
      }
    });
    await topbar.updateComplete;
    expect(bell.getAttribute("aria-expanded")).toBe("true");
    const region = tray.shadowRoot!.querySelector<HTMLElement>(".notification-region")!;
    expect(deepActiveElement()).toBe(region);

    expect(escape(region).defaultPrevented).toBe(true);
    await app.updateComplete;
    await topbar.updateComplete;
    await Promise.resolve();
    expect(tray.isConnected).toBe(false);
    expect(bell.getAttribute("aria-expanded")).toBe("false");
    expect(deepActiveElement()).toBe(bell);
    expect(action).not.toHaveBeenCalled();
  });

  it("shows 50 store-fed unread rows and one running session without changing focus on their actions", async () => {
    const { app, topbar, tray } = await mountTray();
    expect(MAX_NOTIFICATIONS).toBe(50);
    expect(topbar.shadowRoot!.querySelector(".unread-badge")?.textContent).toBe("50");
    expect(topbar.shadowRoot!.querySelector(".running-pill")?.textContent?.trim()).toBe("在跑 1");
    expect(app.shadowRoot!.querySelector("metre-live-layout")?.getAttribute("split-mode")).toBe(
      "overlay",
    );
    expect(tray.shadowRoot!.querySelectorAll('li[data-read="false"]')).toHaveLength(50);
    expect(tray.items.every(({ count }) => count === 1)).toBe(true);
    expect(tray.shadowRoot!.querySelector("li")?.getAttribute("aria-label")).toBe(
      "样例通知 50：文件核对完成",
    );
    expect(tray.shadowRoot!.querySelector("li:last-child")?.getAttribute("aria-label")).toBe(
      "样例通知 1：文件核对完成",
    );
  });

  it("focuses the read-only notification region, not a clear or mark action", async () => {
    const { tray } = await mountTray();
    const region = tray.shadowRoot!.querySelector<HTMLElement>('section[aria-label="通知中心"]');
    expect(region).not.toBeNull();
    expect(region!.tabIndex).toBe(-1);
    expect(deepActiveElement()).toBe(region);
  });

  it("returns a focused tray control to the original bell when the existing Escape route closes the tray", async () => {
    const { app, bell, tray } = await mountTray();
    const follow = vi.fn();
    app.addEventListener("metre-notification-mark-all-read", follow);
    const firstControl = tray.shadowRoot!.querySelector<HTMLButtonElement>(".toolbar button")!;
    firstControl.focus();
    expect(deepActiveElement()).toBe(firstControl);
    expect(escape(firstControl).defaultPrevented).toBe(true);
    await app.updateComplete;
    await Promise.resolve();
    expect(app.shadowRoot!.querySelector("metre-notification-center")).toBeNull();
    expect(bell.isConnected).toBe(true);
    expect(deepActiveElement()).toBe(bell);
    expect(follow).not.toHaveBeenCalled();
    expect(app.model.notifications).toHaveLength(50);
  });

  it.each(["pointer-body", "pointer-with-another-focus"] as const)(
    "returns to the actual nonfocusing bell after %s instead of leaving or taking prior focus",
    async (activation) => {
      const { app, bell, tray } = await mountTray(activation);
      const region = tray.shadowRoot!.querySelector<HTMLElement>(".notification-region")!;
      expect(deepActiveElement()).toBe(region);
      expect(escape(region).defaultPrevented).toBe(true);
      await app.updateComplete;
      await Promise.resolve();
      expect(tray.isConnected).toBe(false);
      expect(deepActiveElement()).toBe(bell);
    },
  );

  it("lets IME Escape stay local and still restores after an ordinary Escape", async () => {
    const { app, bell, tray } = await mountTray();
    const region = tray.shadowRoot!.querySelector<HTMLElement>(".notification-region")!;
    expect(deepActiveElement()).toBe(region);
    expect(escape(region, true).defaultPrevented).toBe(false);
    await app.updateComplete;
    expect(tray.isConnected).toBe(true);
    expect(deepActiveElement()).toBe(region);

    expect(escape(region).defaultPrevented).toBe(true);
    await app.updateComplete;
    await Promise.resolve();
    expect(tray.isConnected).toBe(false);
    expect(deepActiveElement()).toBe(bell);
  });
  it("does not steal deliberately moved focus or autofocus the plain standalone list", async () => {
    const { app, tray } = await mountTray();
    const chosen = document.createElement("button");
    document.body.append(chosen);
    const first = tray.shadowRoot!.querySelector<HTMLButtonElement>(".toolbar button")!;
    first.focus();
    escape(first);
    chosen.focus();
    await app.updateComplete;
    await Promise.resolve();
    expect(deepActiveElement()).toBe(chosen);

    const plain = document.createElement("metre-notification-center");
    plain.items = sample50().items;
    document.body.append(plain);
    await plain.updateComplete;
    expect(deepActiveElement()).toBe(chosen);
  });
});
