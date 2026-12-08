/**
 * K6 metre-lock: native replacement for super-pinkie
 * `ui/injections/laolao-metre-lock.js` — the release-build Metre developer-password
 * gate (unlock dialog, docked-split curtain, and "locked while in Metre" exit).
 *
 * Behavior is a line-by-line port of the injection; the dialog's derived state
 * and the unlock-response branches come from the pure helpers in ./lock.ts, and
 * the error-text rule (`zh()` in the injection) is metre-allow's
 * `friendlyError`, the native copy of the same rule. DOM, timers and gateway
 * calls are injected so the module stays testable; the boot
 * (metre-lock-boot.ts) wires them to the real window.
 */
import { friendlyError } from "../metre-allow/metre-allow.ts";
import { classifyUnlockResponse, dialogState, type UnlockResponse } from "./lock.ts";

export const ACTIVE_MODE_KEY = "laolao:active-mode";
export const LOCK_CHANGE_EVENT = "pinkie:metre-lock-change";
const METRE_SESSION = /^agent:metre(?::|$)/i;
const COOLDOWN_TEXT = /输错次数过多，请等/;

export type MetreLockStatus = UnlockResponse & {
  locked: boolean;
  required?: boolean;
  unlocked?: boolean;
  configured?: boolean;
};

export type MetreLockRpc = (
  method: string,
  params: Record<string, unknown>,
  timeout: number,
) => Promise<unknown>;

export type MetreLockDeps = {
  doc: Document;
  win: Window;
  /** Gateway request; rejects when no gateway is connected. */
  rpc: MetreLockRpc;
  /** Whether a gateway request function is available right now. */
  hasGateway: () => boolean;
  warn?: (...args: unknown[]) => void;
};

/** Shape of the legacy `window.__pinkieMetreLock` bridge. */
export type MetreLockBridge = {
  status: (force?: boolean) => Promise<MetreLockStatus>;
  ensureUnlocked: () => Promise<boolean>;
  lock: () => Promise<unknown>;
  enforcePageLock: () => Promise<void>;
  isKnownLocked: () => boolean;
  cachedStatus: () => MetreLockStatus | null;
};

export type MetreLock = {
  bridge: MetreLockBridge;
  /** Adds the window listeners and schedules the startup check. */
  attach: () => void;
  /** Removes listeners, timers and any open dialog / curtain. */
  detach: () => void;
};

type Card = { dialog: HTMLElement; input: HTMLInputElement; stopTimer: () => void };
const BOARD_KEY = "__pinkieMetreBoard";
const TOAST_KEY = "__laolaoToast";

type WinBits = Window & {
  webkit?: { messageHandlers?: { laolaoWorkspaceDock?: { postMessage?: (m: unknown) => void } } };
  pywebview?: { api?: { close_workspace_dock?: () => void } };
  [BOARD_KEY]?: { close?: () => void };
  [TOAST_KEY]?: (text: string) => void;
};

export function createMetreLock(deps: MetreLockDeps): MetreLock {
  const { doc, rpc, hasGateway } = deps;
  const win = deps.win as WinBits;
  const root = doc.documentElement;
  const zh = (error: unknown, fallback: string) => {
    deps.warn?.("[pinkie-metre-lock]", error);
    return friendlyError(error, fallback);
  };
  let cachedStatus: MetreLockStatus | null = null;
  let activePrompt: { promise: Promise<boolean>; finish: (ok: boolean) => void } | null = null;
  let dockCurtain: { curtain: HTMLElement; stopTimer: () => void } | null = null;
  let enforcingExit = false;
  const timeouts = new Set<number>();
  const later = (fn: () => void, ms: number) => {
    const id = win.setTimeout(() => {
      timeouts.delete(id);
      fn();
    }, ms);
    timeouts.add(id);
  };

  const isDocked = () => {
    try {
      if (root.getAttribute("data-laolao-workspace-dock") === "1") {
        return true;
      }
      return new URLSearchParams(win.location.search).get("laolao-dock") === "1";
    } catch {
      return false;
    }
  };

  const closeDock = () => {
    try {
      const mac = win.webkit?.messageHandlers?.laolaoWorkspaceDock;
      if (mac?.postMessage) {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WKWebView message handler, not window.postMessage: no targetOrigin.
        mac.postMessage({ action: "close" });
        return;
      }
      win.pywebview?.api?.close_workspace_dock?.();
    } catch {}
  };

  const isMetreContext = () => {
    try {
      if (root.getAttribute("data-laolao-mode") === "metre") {
        return true;
      }
      if (root.getAttribute("data-laolao-mode-pending") === "metre") {
        return true;
      }
      const session = new URLSearchParams(win.location.search).get("session") || "";
      if (METRE_SESSION.test(session)) {
        return true;
      }
      if (win.localStorage.getItem(ACTIVE_MODE_KEY) === "metre" && !session) {
        return true;
      }
    } catch {}
    return false;
  };

  const emitChange = (status: MetreLockStatus) => {
    cachedStatus = status;
    win.dispatchEvent(new CustomEvent(LOCK_CHANGE_EVENT, { detail: status }));
  };

  async function fetchStatus(force = false): Promise<MetreLockStatus> {
    if (!force && cachedStatus) {
      return cachedStatus;
    }
    try {
      const res = (await rpc("pinkie.guard.metreStatus", {}, 8_000)) as MetreLockStatus | null;
      if (res && typeof res.locked === "boolean") {
        cachedStatus = res;
        return res;
      }
    } catch {}
    // 连不上时若已知上次是正式版或尚未连上，宁可保守报错，不放行解锁框绕过。
    throw new Error("还没连上后台服务，请稍后再试");
  }

  function exitMetreToChat() {
    if (enforcingExit) {
      return;
    }
    enforcingExit = true;
    try {
      try {
        win.localStorage.setItem(ACTIVE_MODE_KEY, "chat");
      } catch {}
      try {
        win[BOARD_KEY]?.close?.();
      } catch {}
      root.setAttribute("data-laolao-mode", "chat");
      root.removeAttribute("data-laolao-mode-pending");
      root.removeAttribute("data-laolao-splash-metre");
      const next = new URL(win.location.href);
      const currentSession = next.searchParams.get("session") || "";
      const onSettingsRoute = String(next.pathname || "").startsWith("/settings");
      const hasMetreSession = METRE_SESSION.test(currentSession);
      if (hasMetreSession || (!onSettingsRoute && !currentSession)) {
        next.searchParams.set("session", "agent:main:main");
        const shell = doc.querySelector("openclaw-app-shell") as
          | (Element & {
              navigate?: (route: string, opts: { search: string }) => void;
              context?: { navigate?: (route: string, opts: { search: string }) => void };
            })
          | null;
        if (typeof shell?.navigate === "function") {
          shell.navigate("chat", { search: next.search });
        } else if (typeof shell?.context?.navigate === "function") {
          shell.context.navigate("chat", { search: next.search });
        } else {
          win.history.replaceState(
            win.history.state,
            "",
            `${next.pathname}${next.search}${next.hash}`,
          );
          win.dispatchEvent(new PopStateEvent("popstate"));
        }
      }
      win.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode: "chat" } }));
    } finally {
      later(() => {
        enforcingExit = false;
      }, 120);
    }
  }

  function buildLockCard(opts: {
    initialStatus: MetreLockStatus | null;
    cancelLabel: string;
    onCancel: () => void;
    onUnlocked: (res: MetreLockStatus) => void;
  }): Card {
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
      const node = doc.createElement(tag);
      node.className = className;
      return node;
    };
    const dialog = make("div", "laolao-metre-lock-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "laolao-metre-lock-title");

    const title = make("h2", "laolao-metre-lock-dialog__title");
    title.id = "laolao-metre-lock-title";
    title.textContent = "输入开发者密码解锁 Metre";

    const desc = make("p", "laolao-metre-lock-dialog__desc");
    desc.textContent = "正式版里 Metre 默认锁定。输入开发者密码后，这台电脑会记住解锁状态。";

    const form = make("form", "laolao-metre-lock-dialog__form");
    const input = make("input", "laolao-metre-lock-dialog__input");
    input.type = "password";
    input.autocomplete = "current-password";
    input.placeholder = "输入开发者密码";
    input.setAttribute("aria-label", "开发者密码");

    const errorEl = make("p", "laolao-metre-lock-dialog__error");
    errorEl.setAttribute("role", "status");
    errorEl.setAttribute("aria-live", "polite");

    const actions = make("div", "laolao-metre-lock-dialog__actions");
    const cancelBtn = make("button", "laolao-metre-lock-dialog__btn");
    cancelBtn.type = "button";
    cancelBtn.textContent = opts.cancelLabel || "取消";
    const submitBtn = make(
      "button",
      "laolao-metre-lock-dialog__btn laolao-metre-lock-dialog__btn--primary",
    );
    submitBtn.type = "submit";
    submitBtn.textContent = "解锁";

    actions.append(cancelBtn, submitBtn);
    form.append(input, errorEl, actions);
    dialog.append(title, desc, form);

    let cooldownTimer = 0;
    let lockedUntil = Number(opts.initialStatus?.lockedUntil || 0);
    let busy = false;
    const configured = opts.initialStatus?.configured !== false;

    const stopTimer = () => {
      if (cooldownTimer) {
        win.clearInterval(cooldownTimer);
        cooldownTimer = 0;
      }
    };

    const syncState = () => {
      const state = dialogState({
        configured,
        lockedUntil,
        busy,
        now: Date.now(),
        errorText: errorEl.textContent || "",
      });
      input.disabled = state.disabled;
      submitBtn.disabled = state.disabled;
      if (!configured || state.cooldownActive || COOLDOWN_TEXT.test(errorEl.textContent || "")) {
        errorEl.textContent = state.errorText;
      }
      if (state.cooldownActive) {
        if (!cooldownTimer) {
          cooldownTimer = win.setInterval(syncState, 1000);
        }
      } else {
        stopTimer();
      }
    };

    cancelBtn.addEventListener("click", () => {
      stopTimer();
      opts.onCancel();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy || !configured || lockedUntil > Date.now()) {
        return;
      }
      const password = input.value;
      if (!password) {
        errorEl.textContent = "请输入开发者密码。";
        input.focus();
        return;
      }
      busy = true;
      submitBtn.textContent = "验证中…";
      syncState();
      try {
        const res = (await rpc("pinkie.guard.metreUnlock", { password }, 15_000)) as
          | MetreLockStatus
          | null
          | undefined;
        const outcome = classifyUnlockResponse(res, Date.now());
        if (outcome.kind === "unlocked") {
          stopTimer();
          emitChange(res as MetreLockStatus);
          opts.onUnlocked(res as MetreLockStatus);
          return;
        }
        if (res && typeof res.locked === "boolean") {
          emitChange(res);
        }
        lockedUntil = Number(res?.lockedUntil || 0);
        if (outcome.kind === "cooldown") {
          syncState();
        } else {
          errorEl.textContent = outcome.errorText;
        }
        input.value = "";
      } catch (err) {
        errorEl.textContent = zh(err, "验证失败，请再试一次。");
      } finally {
        busy = false;
        submitBtn.textContent = "解锁";
        syncState();
        if (!input.disabled) {
          input.focus();
        }
      }
    });

    syncState();
    return { dialog, input, stopTimer };
  }

  function showPrompt(initialStatus: MetreLockStatus): Promise<boolean> {
    if (activePrompt) {
      return activePrompt.promise;
    }
    let settled = false;
    let finishPrompt: (ok: boolean) => void = () => {};
    const promise = new Promise<boolean>((resolve) => {
      const backdrop = doc.createElement("div");
      backdrop.className = "laolao-metre-lock-backdrop";
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }
      };
      const card = buildLockCard({
        initialStatus,
        cancelLabel: "取消",
        onCancel: () => finish(false),
        onUnlocked: () => finish(true),
      });
      function finish(ok: boolean) {
        if (settled) {
          return;
        }
        settled = true;
        doc.removeEventListener("keydown", onKeyDown, true);
        card.stopTimer();
        backdrop.remove();
        activePrompt = null;
        resolve(ok);
      }
      finishPrompt = finish;
      backdrop.addEventListener("pointerdown", (event) => {
        if (event.target === backdrop) {
          finish(false);
        }
      });
      doc.addEventListener("keydown", onKeyDown, true);
      backdrop.append(card.dialog);
      doc.body.append(backdrop);
      win.requestAnimationFrame(() => {
        if (!card.input.disabled) {
          card.input.focus();
        }
      });
    });
    if (!settled) {
      activePrompt = { promise, finish: finishPrompt };
    }
    return promise;
  }

  function showDockCurtain(initialStatus: MetreLockStatus) {
    if (dockCurtain) {
      return;
    }
    const curtain = doc.createElement("div");
    curtain.className = "laolao-metre-lock-curtain";
    const card = buildLockCard({
      initialStatus,
      cancelLabel: "关闭分屏",
      onCancel: () => {
        closeDock();
      },
      onUnlocked: () => {
        removeDockCurtain();
      },
    });
    curtain.append(card.dialog);
    doc.body.append(curtain);
    dockCurtain = { curtain, stopTimer: card.stopTimer };
    win.requestAnimationFrame(() => {
      if (!card.input.disabled) {
        card.input.focus();
      }
    });
  }

  function removeDockCurtain() {
    if (!dockCurtain) {
      return;
    }
    dockCurtain.stopTimer();
    dockCurtain.curtain.remove();
    dockCurtain = null;
  }

  async function ensureUnlocked(): Promise<boolean> {
    let status: MetreLockStatus;
    try {
      status = await fetchStatus(true);
    } catch (err) {
      win[TOAST_KEY]?.(zh(err, "还没连上后台服务，暂时打不开 Metre"));
      return false;
    }
    if (!status.required || status.unlocked) {
      return true;
    }
    return showPrompt(status);
  }

  async function lock() {
    const res = (await rpc("pinkie.guard.metreLock", {}, 8_000)) as MetreLockStatus | null;
    if (res && typeof res.locked === "boolean") {
      emitChange(res);
    }
    handleLockedMetreContext(res);
    return res;
  }

  function handleLockedMetreContext(status: MetreLockStatus | null | undefined) {
    if (!status?.locked || !isMetreContext()) {
      return;
    }
    if (isDocked()) {
      showDockCurtain(status);
    } else {
      exitMetreToChat();
    }
  }

  async function enforcePageLock() {
    try {
      const status = await fetchStatus(true);
      emitChange(status);
      if (!status.locked) {
        removeDockCurtain();
        return;
      }
      handleLockedMetreContext(status);
    } catch {}
  }

  // 页面刚启动时网关可能还在重连：连上后查一次，避免之前停在 Metre 时直接漏进去。
  let startupChecked = false;
  let startupInFlight = false;
  const checkOnceOnReady = () => {
    if (startupChecked || startupInFlight) {
      return;
    }
    if (!hasGateway()) {
      if (isMetreContext()) {
        later(checkOnceOnReady, 500);
      }
      return;
    }
    startupInFlight = true;
    void fetchStatus(true)
      .then((status) => {
        startupChecked = true;
        emitChange(status);
        handleLockedMetreContext(status);
      })
      .catch(() => {
        if (isMetreContext()) {
          later(checkOnceOnReady, 800);
        }
      })
      .finally(() => {
        startupInFlight = false;
      });
  };
  const onSplashCleared = () => {
    if (!startupChecked) {
      checkOnceOnReady();
    } else {
      handleLockedMetreContext(cachedStatus);
    }
  };
  const enforceIfMetre = () => {
    if (cachedStatus) {
      handleLockedMetreContext(cachedStatus);
    } else {
      void enforcePageLock();
    }
  };
  const onModeChange = (event: Event) => {
    if ((event as CustomEvent<{ mode?: string }>).detail?.mode !== "metre") {
      return;
    }
    enforceIfMetre();
  };
  const onPopState = () => {
    if (!isMetreContext()) {
      return;
    }
    enforceIfMetre();
  };
  const onFocus = () => {
    if (isMetreContext()) {
      void enforcePageLock();
    }
  };
  const listeners: Array<[string, (event: Event) => void]> = [
    ["pinkie:sidebar-gateway-ready", checkOnceOnReady],
    ["pinkie:gateway-event", checkOnceOnReady],
    ["laolao:splash-cleared", onSplashCleared],
    ["laolao:modechange", onModeChange],
    ["popstate", onPopState],
    ["focus", onFocus],
  ];

  const bridge: MetreLockBridge = {
    status: fetchStatus,
    ensureUnlocked,
    lock,
    enforcePageLock,
    isKnownLocked: () => Boolean(cachedStatus?.locked),
    cachedStatus: () => cachedStatus,
  };

  return {
    bridge,
    attach() {
      for (const [type, listener] of listeners) {
        win.addEventListener(type, listener);
      }
      // The boot decides at DOMContentLoaded or later, the injection's
      // "not loading" branch.
      later(checkOnceOnReady, 200);
    },
    detach() {
      for (const [type, listener] of listeners) {
        win.removeEventListener(type, listener);
      }
      for (const id of timeouts) {
        win.clearTimeout(id);
      }
      timeouts.clear();
      activePrompt?.finish(false);
      removeDockCurtain();
    },
  };
}
