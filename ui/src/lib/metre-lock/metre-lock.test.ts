/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreHistoryAfterEach } from "../../test-helpers/restore-history.ts";
import {
  METRE_LOCK_KEY,
  installMetreLock,
  startMetreLock,
  type MetreLockTarget,
} from "./metre-lock-boot.ts";
import { createMetreLock, type MetreLock, type MetreLockStatus } from "./metre-lock.ts";
const SIDEBAR_KEY = "__laolaoSidebar";
const TOAST_KEY = "__laolaoToast";

const LOCKED: MetreLockStatus = { locked: true, required: true, unlocked: false, configured: true };
const OPEN: MetreLockStatus = { locked: false, required: false, unlocked: true };

async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

function gateway(responses: Record<string, (params: Record<string, unknown>) => unknown>) {
  return vi.fn(async (method: string, params: Record<string, unknown>) => {
    const handler = responses[method];
    if (!handler) {
      throw new Error(`unexpected ${method}`);
    }
    return handler(params);
  });
}

let active: MetreLock | null = null;
function gate(rpc: ReturnType<typeof gateway>, hasGateway = () => true) {
  active = createMetreLock({ doc: document, win: window, rpc, hasGateway });
  return active;
}

const dialog = () => document.querySelector<HTMLElement>(".laolao-metre-lock-dialog");
const field = () => document.querySelector<HTMLInputElement>(".laolao-metre-lock-dialog__input");
const errorText = () =>
  document.querySelector(".laolao-metre-lock-dialog__error")?.textContent ?? "";
const submitButton = () =>
  document.querySelector<HTMLButtonElement>(".laolao-metre-lock-dialog__btn--primary");
function submit(value: string) {
  const input = field();
  if (!input) {
    throw new Error("no dialog");
  }
  input.value = value;
  document
    .querySelector(".laolao-metre-lock-dialog__form")
    ?.dispatchEvent(new Event("submit", { cancelable: true }));
}

restoreHistoryAfterEach();

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  window.history.replaceState(null, "", "/chat");
});

afterEach(() => {
  active?.detach();
  active = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  for (const name of [
    "data-laolao-mode",
    "data-laolao-mode-pending",
    "data-laolao-splash-metre",
    "data-laolao-workspace-dock",
  ]) {
    document.documentElement.removeAttribute(name);
  }
  localStorage.clear();
  delete (window as unknown as Record<string, unknown>)[TOAST_KEY];
  delete (window as unknown as Record<string, unknown>).webkit;
});

/** Fake page at a readyState; DOMContentLoaded goes to document, load to window. */
function pageAt(readyState: DocumentReadyState) {
  const dom: Array<() => void> = [];
  const load: Array<() => void> = [];
  const doc = {
    readyState,
    documentElement: document.documentElement,
    addEventListener: (type: string, listener: () => void) => {
      if (type === "DOMContentLoaded") {
        dom.push(listener);
      }
    },
  };
  const target: MetreLockTarget = {
    document: doc as unknown as Document,
    addEventListener: (type: string, listener: () => void) => {
      if (type === "load") {
        load.push(listener);
      }
    },
    removeEventListener: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  return {
    target,
    contentLoaded() {
      doc.readyState = "interactive";
      for (const listener of dom.splice(0)) {
        listener();
      }
    },
    loaded() {
      doc.readyState = "complete";
      for (const listener of load.splice(0)) {
        listener();
      }
    },
  };
}

/** laolao-metre-lock.js: `if (window.__pinkieMetreLock) return;`, then assigns. */
function legacyInjectionRuns(target: MetreLockTarget) {
  if (target[METRE_LOCK_KEY]) {
    return null;
  }
  const legacy = { ensureUnlocked: async () => true };
  target[METRE_LOCK_KEY] = legacy;
  return legacy;
}

describe("metre-lock boot", () => {
  it("at interactive waits for DOMContentLoaded, so the legacy injection that runs next keeps working", () => {
    const page = pageAt("interactive");
    installMetreLock(page.target);
    expect(Object.hasOwn(page.target, METRE_LOCK_KEY)).toBe(false);
    const legacy = legacyInjectionRuns(page.target);
    expect(legacy).not.toBeNull();
    page.contentLoaded();
    page.loaded();
    expect(page.target[METRE_LOCK_KEY]).toBe(legacy);
  });

  it("installs the native gate at DOMContentLoaded when no legacy injection ran", () => {
    const page = pageAt("interactive");
    installMetreLock(page.target);
    page.contentLoaded();
    const bridge = page.target[METRE_LOCK_KEY] as Record<string, unknown>;
    expect(Object.keys(bridge).toSorted()).toEqual([
      "cachedStatus",
      "enforcePageLock",
      "ensureUnlocked",
      "isKnownLocked",
      "lock",
      "status",
    ]);
    expect(Object.getOwnPropertyDescriptor(page.target, METRE_LOCK_KEY)?.configurable).toBe(false);
    page.loaded();
    expect(page.target[METRE_LOCK_KEY]).toBe(bridge);
  });

  it("falls back to window load, and once complete installs at once and a late legacy stands down", () => {
    const late = pageAt("interactive");
    installMetreLock(late.target);
    late.loaded();
    expect(late.target[METRE_LOCK_KEY]).toBeDefined();

    const page = pageAt("complete");
    installMetreLock(page.target);
    const first = page.target[METRE_LOCK_KEY];
    expect(first).toBeDefined();
    expect(startMetreLock(page.target)).toBeNull();
    expect(legacyInjectionRuns(page.target)).toBeNull();
    expect(page.target[METRE_LOCK_KEY]).toBe(first);
  });

  it("reads the gateway lazily from __laolaoSidebar.gwRequest", async () => {
    const page = pageAt("complete");
    const lock = startMetreLock(page.target);
    await expect(lock?.bridge.status(true)).rejects.toThrow("还没连上后台服务，请稍后再试");
    const gwRequest = vi.fn(async () => OPEN);
    page.target[SIDEBAR_KEY] = { gwRequest };
    await expect(lock?.bridge.status(true)).resolves.toBe(OPEN);
    expect(gwRequest).toHaveBeenCalledWith("pinkie.guard.metreStatus", {}, 8_000);
  });

  it("registers the native lock in boot, with its scoped dialog and curtain stylesheet", async () => {
    const src = join(import.meta.dirname, "..", "..");
    const { install } = await import("../../boot/857-metre-lock.ts");
    const boot = await import("./metre-lock-boot.ts");
    const mount = vi.spyOn(boot, "installMetreLock").mockImplementation(() => {});
    try {
      install();
      expect(mount).toHaveBeenCalledTimes(1);
    } finally {
      mount.mockRestore();
    }
    const sheet = readFileSync(join(src, "styles", "boot", "857-metre-lock.css"), "utf8");
    expect(sheet).toContain(".laolao-metre-lock-dialog");
    expect(sheet).toContain(".laolao-metre-lock-curtain");
  });
});

describe("metre-lock unlock dialog", () => {
  it("lets Metre open without a dialog when no password is required", async () => {
    const lock = gate(gateway({ "pinkie.guard.metreStatus": () => OPEN }));
    await expect(lock.bridge.ensureUnlocked()).resolves.toBe(true);
    expect(dialog()).toBeNull();
  });

  it("asks for the password, reports wrong attempts, and unlocks", async () => {
    const unlock = vi.fn((params: Record<string, unknown>) =>
      params["\x70assword"] === "right"
        ? { ok: true, locked: false, required: true, unlocked: true }
        : { ok: false, locked: true, error: "开发者密码不正确。", remainingAttempts: 3 },
    );
    const lock = gate(
      gateway({ "pinkie.guard.metreStatus": () => LOCKED, "pinkie.guard.metreUnlock": unlock }),
    );
    const changes: unknown[] = [];
    window.addEventListener("pinkie:metre-lock-change", (event) =>
      changes.push((event as CustomEvent).detail),
    );
    const result = lock.bridge.ensureUnlocked();
    await settle();
    expect(dialog()?.getAttribute("role")).toBe("dialog");
    expect(dialog()?.textContent).toContain("输入开发者密码解锁 Metre");
    expect(dialog()?.getAttribute("aria-modal")).toBe("true");
    expect(dialog()?.getAttribute("aria-labelledby")).toBe("laolao-metre-lock-title");
    expect(field()?.type).toBe("password");
    expect(field()?.autocomplete).toBe("current-password");
    expect(field()?.placeholder).toBe("输入开发者密码");
    expect(field()?.getAttribute("aria-label")).toBe("开发者密码");
    expect(
      dialog()?.querySelector(".laolao-metre-lock-dialog__error")?.getAttribute("aria-live"),
    ).toBe("polite");
    expect(dialog()?.querySelector('button[type="button"]')?.textContent).toBe("取消");
    expect(submitButton()?.textContent).toBe("解锁");
    // Metre rule: no explanatory paragraph, only the title, the field and the buttons.
    expect(dialog()?.querySelectorAll("p:not(.laolao-metre-lock-dialog__error)")).toHaveLength(0);
    expect(document.activeElement).toBe(field());

    submit("");
    await settle();
    expect(errorText()).toBe("请输入开发者密码。");
    expect(unlock).not.toHaveBeenCalled();

    submit("wrong");
    await settle();
    expect(errorText()).toBe("开发者密码不正确。（连续错 5 次需等待 10 分钟，还剩 3 次）");
    expect(field()?.value).toBe("");
    expect(submitButton()?.textContent).toBe("解锁");
    expect(lock.bridge.isKnownLocked()).toBe(true);

    submit("right");
    await expect(result).resolves.toBe(true);
    expect(dialog()).toBeNull();
    expect(lock.bridge.cachedStatus()?.unlocked).toBe(true);
    expect(changes.at(-1)).toMatchObject({ ok: true, unlocked: true });
  });

  it("disables the form during a cooldown and counts it down", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const lock = gate(
      gateway({
        "pinkie.guard.metreStatus": () => ({ ...LOCKED, lockedUntil: 1_000_000 + 65_000 }),
      }),
    );
    void lock.bridge.ensureUnlocked();
    await settle();
    expect(field()?.disabled).toBe(true);
    expect(submitButton()?.disabled).toBe(true);
    expect(errorText()).toBe("输错次数过多，请等 1 分 5 秒 后再试。");
    vi.advanceTimersByTime(6_000);
    expect(errorText()).toBe("输错次数过多，请等 59 秒 后再试。");
    vi.advanceTimersByTime(60_000);
    expect(field()?.disabled).toBe(false);
    expect(errorText()).toBe("");
  });

  it("says so when the build has no developer password", async () => {
    const lock = gate(
      gateway({ "pinkie.guard.metreStatus": () => ({ ...LOCKED, configured: false }) }),
    );
    void lock.bridge.ensureUnlocked();
    await settle();
    expect(field()?.disabled).toBe(true);
    expect(errorText()).toBe("当前正式版还没有设置开发者密码，暂时无法解锁。");
  });

  it("cancels on Escape, backdrop click or the cancel button, and shares one open prompt", async () => {
    const lock = gate(gateway({ "pinkie.guard.metreStatus": () => LOCKED }));
    const first = lock.bridge.ensureUnlocked();
    await settle();
    const second = lock.bridge.ensureUnlocked();
    await settle();
    expect(document.querySelectorAll(".laolao-metre-lock-backdrop")).toHaveLength(1);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(false);
    expect(dialog()).toBeNull();

    const viaBackdrop = lock.bridge.ensureUnlocked();
    await settle();
    document
      .querySelector(".laolao-metre-lock-backdrop")
      ?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await expect(viaBackdrop).resolves.toBe(false);

    const viaButton = lock.bridge.ensureUnlocked();
    await settle();
    document.querySelector<HTMLButtonElement>(".laolao-metre-lock-dialog__btn")?.click();
    await expect(viaButton).resolves.toBe(false);
  });

  it("refuses to open Metre and toasts when the gateway is unreachable", async () => {
    const toast = vi.fn();
    (window as unknown as Record<string, unknown>)[TOAST_KEY] = toast;
    const lock = gate(
      gateway({
        "pinkie.guard.metreStatus": () => {
          throw new Error("socket closed");
        },
      }),
    );
    await expect(lock.bridge.ensureUnlocked()).resolves.toBe(false);
    expect(toast).toHaveBeenCalledWith("还没连上后台服务，请稍后再试");
    expect(dialog()).toBeNull();
  });
});

describe("metre-lock while in Metre", () => {
  it("lock() sends a locked Metre page back to chat", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    localStorage.setItem("laolao:active-mode", "metre");
    window.history.replaceState(null, "", "/chat?session=agent:metre:dashboard:current");
    const modes: unknown[] = [];
    window.addEventListener("laolao:modechange", (event) =>
      modes.push((event as CustomEvent).detail?.mode),
    );
    const lock = gate(gateway({ "pinkie.guard.metreLock": () => LOCKED }));
    await lock.bridge.lock();
    expect(document.documentElement.getAttribute("data-laolao-mode")).toBe("chat");
    expect(localStorage.getItem("laolao:active-mode")).toBe("chat");
    expect(new URLSearchParams(window.location.search).get("session")).toBe("agent:main:main");
    expect(modes).toContain("chat");
  });

  it("covers a docked split with a curtain until it is unlocked", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-laolao-workspace-dock", "1");
    const postMessage = vi.fn();
    (window as unknown as Record<string, unknown>).webkit = {
      messageHandlers: { laolaoWorkspaceDock: { postMessage } },
    };
    let status: MetreLockStatus = LOCKED;
    const lock = gate(gateway({ "pinkie.guard.metreStatus": () => status }));
    await lock.bridge.enforcePageLock();
    expect(document.querySelectorAll(".laolao-metre-lock-curtain")).toHaveLength(1);
    expect(document.documentElement.getAttribute("data-laolao-mode")).toBe("metre");
    document.querySelector<HTMLButtonElement>(".laolao-metre-lock-dialog__btn")?.click();
    expect(postMessage).toHaveBeenCalledWith({ action: "close" });

    status = OPEN;
    await lock.bridge.enforcePageLock();
    expect(document.querySelector(".laolao-metre-lock-curtain")).toBeNull();
  });

  it("checks once at startup when the gateway turns up, and stops listening on detach", async () => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    let connected = false;
    const rpc = gateway({ "pinkie.guard.metreStatus": () => LOCKED });
    const lock = gate(rpc, () => connected);
    lock.attach();
    vi.advanceTimersByTime(200 + 500 * 3);
    expect(rpc).not.toHaveBeenCalled();
    connected = true;
    window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
    await settle();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute("data-laolao-mode")).toBe("chat");

    lock.detach();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
