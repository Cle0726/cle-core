/**
 * K6 deep-think boot: native composer 「极致思考」 for super-pinkie's
 * `ui/injections/laolao-deep-think.js` (four-tier picker, arm before send).
 *
 * The tiers and their storage key come from `deep-think-helpers.ts`; the
 * arm / disarm round-trip is the K6-7d controller in `deep-think-arm.ts`.
 * This boot adds the composer button, the tier menu, the capture-phase send
 * hook that arms the chosen tier before each message, and publishes
 * `window.Pinkie.deepThink` (`tiers` / `getTier` / `setTier` / `arm` / `disarm`).
 *
 * Yields to the legacy injection: nothing is painted and no send is hooked
 * while its button, menu or stylesheet is in the page, and a native button
 * that is already up steps down as soon as the legacy one appears. The
 * button follows composer re-renders through `Pinkie.domWatch.poll`; no
 * observers. Session-scoped progress uses the existing __pinkieWorkLatest contract.
 *
 * Also yields the whole feature to `laolao-web-gpt-collab.js` until #631
 * migrates it (win-coord #805): both hook the same send in the capture phase
 * and would replay each other's gesture. While that injection is in the page
 * (its script tag, its composer button or either of its send globals) no
 * button is mounted, `Pinkie.deepThink` is not published and no send is
 * hooked; if it comes up after this boot started, the boot disposes itself on
 * the next poll, mount or send and lets that event through untouched.
 *
 * Source: ui/injections/laolao-deep-think.js
 */
import { createProgressPanels } from "../../lib/deep-think/panels.ts";
import {
  createDeepThinkArmController,
  type DeepThinkArmResult,
  type DeepThinkDisarmResult,
} from "./deep-think-arm.ts";
import {
  DEEP_THINK_TIERS,
  deepThinkStorageKey,
  findDeepThinkTier,
  normalizeDeepThinkTier,
  type DeepThinkTier,
  type DeepThinkTierId,
} from "./deep-think-helpers.ts";

const B = "pinkie-deep-think";
const ACTIONS = ".agent-chat__composer-actions";
const INPUT = ".agent-chat__composer-combobox textarea";
// Everything the legacy injection paints; its <style> lands synchronously when the script runs.
const LEGACY =
  "#laolao-deep-think-menu, .laolao-deep-think-btn, #laolao-deep-think-style, #pinkie-work-style, #pinkie-work-panel:not([data-native-deep-think]), #laolao-deep-think-status:not([data-native-deep-think])";

const NOT_SEND = [
  "chat-send-btn--stop",
  "chat-send-btn--voice",
  "chat-send-btn--laolao-dictation",
  "chat-send-btn--queue",
];
// Legacy globals this boot only reads (never adds): the sidebar injection's RPC + toast.
const LEGACY_SIDEBAR = "__laolaoSidebar";
const LEGACY_TOAST = "__laolaoToast";
// Work compatibility value is only cleared when it is still ours.
const WORK_LATEST = "__pinkieWorkLatest";
const COMPOSER_DOCK = "__pinkieComposerDock";
const LEGACY_HOME = "__laolaoStartupHome";
// Old collaboration capture hook shares these markers with the native boot-900 bridge.
const WEB_GPT_GLOBALS = ["__laolaoWebGptPrepareNextTurn", "__laolaoWebGptAllowNextSend"];
const WEB_GPT_SCRIPT = 'script[src*="/laolao-web-gpt-collab.js"]';
const DEEP_THINK_SCRIPT = 'script[src*="/laolao-deep-think.js"]';

function executableLegacyScript(doc: Document, selector: string): boolean {
  return Array.from(doc.querySelectorAll<HTMLScriptElement>(selector)).some((script) =>
    /^(?:|module|(?:application|text)\/(?:javascript|ecmascript))$/i.test(script.type.trim()),
  );
}
const PANE = "openclaw-chat-pane";
const MODES = new Set(["chat", "project", "thinking", "learning", "unrestricted", "metre"]);
const MODE_SESSION = /^agent:(main|project|thinking|learning|unrestricted|metre):/;
const POLL_MS = 700;
const SPARK =
  `<svg class="${B}__spark" aria-hidden="true" viewBox="0 0 24 24">` +
  '<path d="M12 2.7l2.1 6.15L20.3 11l-6.2 2.15L12 19.3l-2.1-6.15L3.7 11l6.2-2.15L12 2.7Z"/>' +
  '<path d="M18.35 3.7l.72 2.08 2.08.72-2.08.72-.72 2.08-.72-2.08-2.08-.72 2.08-.72.72-2.08Z"/>' +
  "</svg>";

type Rpc = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>;
type Poll = (fn: () => void, ms: number) => { stop?: () => void } | undefined;
type SendResult =
  | { status: "native" | "cancelled" }
  | { status: "blocked"; reason: string; notified: true };
type PaneState = { chatRunId?: unknown; chatSending?: unknown; chatStream?: unknown };
// The startup home's lease: true when it took the send and will call `prepare(replay, isCurrent)`.
type Delegate = (
  button: HTMLButtonElement,
  prepare: (replay: () => unknown, isCurrent?: () => boolean) => Promise<SendResult>,
) => unknown;

export interface DeepThinkApi {
  readonly tiers: readonly DeepThinkTier[];
  /** The current session's fixed tier, or "" for normal sending. */
  getTier(): DeepThinkTierId | "";
  /** Fixes (or with "" / an unknown id, clears) the current session's tier. */
  setTier(id: unknown): DeepThinkTierId | "";
  arm(sessionKey?: string): Promise<DeepThinkArmResult>;
  disarm(sessionKey?: string): Promise<DeepThinkDisarmResult>;
}

/** The globals this boot reads; `window` in production, a stub in tests. */
export interface DeepThinkTarget {
  document: Document;
  location?: { search: string };
  localStorage?: Storage;
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void;
  dispatchEvent?(event: Event): boolean;
  removeEventListener(type: string, listener: EventListener): void;
  [key: string]: unknown;
}

export interface DeepThinkBoot {
  api: DeepThinkApi;
  /** Puts the button into the composer; false when there is none or legacy owns it. */
  mount(): boolean;
  dispose(): void;
}

function resolvePinkie(target: DeepThinkTarget): Record<string, unknown> | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, "deepThink")) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  return pinkie;
}

// Boot 900 publishes the legacy prepare/allow names and the same button for its
// native before-send hook. Those alone no longer identify the old capture listener.
function nativeCollab(target: DeepThinkTarget) {
  const pinkie = target.Pinkie as { webGptCollab?: { isEnabled?: () => boolean } } | undefined;
  const native = pinkie?.webGptCollab;
  return typeof native?.isEnabled === "function" ? native : null;
}
export function webGptCollabOnline(target: DeepThinkTarget): boolean {
  if (executableLegacyScript(target.document, WEB_GPT_SCRIPT)) {
    return true;
  }
  return (
    !nativeCollab(target) &&
    (WEB_GPT_GLOBALS.some((name) => typeof target[name] === "function") ||
      target.document.querySelector(".laolao-web-gpt-collab") !== null)
  );
}
/**
 * Installs immediately. Returns null when something else already owns
 * `Pinkie.deepThink` or laolao-web-gpt-collab.js is in the page.
 */
export function startDeepThink(target: DeepThinkTarget): DeepThinkBoot | null {
  if (webGptCollabOnline(target)) {
    return null;
  }
  const pinkie = resolvePinkie(target);
  if (!pinkie) {
    return null;
  }
  const doc = target.document;
  const sidebar = () =>
    target[LEGACY_SIDEBAR] as { gwRequest?: Rpc; toast?: (text: string) => void } | undefined;
  const rpcOwner = () => {
    const native = pinkie.nativeRpc as { request?: Rpc } | undefined;
    if (typeof native?.request === "function") {
      return { call: native.request, receiver: native };
    }
    // The production Lit shell exposes its runtime. Once sidebar injection is
    // retired its connected gateway client can still reach the product RPCs.
    const shell = doc.querySelector<
      HTMLElement & {
        runtime?: {
          context: {
            gateway: {
              snapshot: {
                connected: boolean;
                client?: { request(method: string, params: unknown): Promise<unknown> } | null;
              };
            };
          };
        };
      }
    >("openclaw-app-shell");
    const snapshot = shell?.runtime?.context.gateway.snapshot;
    const client = snapshot?.connected ? snapshot.client : null;
    if (client) {
      return { call: client.request, receiver: client };
    }
    const legacy = sidebar();
    return typeof legacy?.gwRequest === "function"
      ? { call: legacy.gwRequest, receiver: legacy }
      : null;
  };
  const request = (method: string, params: Record<string, unknown>) => {
    const rpc = rpcOwner();
    if (!rpc) {
      return Promise.reject(new Error("网关未连接"));
    }
    const call: Rpc = rpc.call;
    return call.call(rpc.receiver, method, params, 20_000);
  };
  const toast = (text: string) => {
    const legacyToast = target[LEGACY_TOAST];
    if (typeof legacyToast === "function") {
      (legacyToast as (text: string) => void)(text);
    } else {
      sidebar()?.toast?.(text);
    }
  };
  const controller = createDeepThinkArmController({
    request,
    // Same fallback as the injection: when chat.abort fails, press the native stop button.
    onAbortFallback: () => {
      const stop = doc.querySelector<HTMLButtonElement>(".chat-send-btn--stop");
      if (!stop || stop.disabled) {
        return false;
      }
      stop.click();
      return true;
    },
  });

  const sessionKey = (): string => {
    const routed = new URLSearchParams(target.location?.search ?? "").get("session") ?? "";
    if (MODE_SESSION.test(routed)) {
      return routed;
    }
    const active =
      doc.querySelector<HTMLElement>("[data-session-key].sidebar-recent-session--active")?.dataset
        .sessionKey ?? "";
    return MODE_SESSION.test(active) ? active : "";
  };
  // Kept in memory too, so a blocked localStorage still holds the tier for this page.
  const memory = new Map<string, string>();
  const getTier = (): DeepThinkTierId | "" => {
    const key = deepThinkStorageKey(sessionKey());
    let stored: string | null | undefined;
    try {
      stored = target.localStorage?.getItem(key);
    } catch {
      stored = null;
    }
    return normalizeDeepThinkTier(stored ?? memory.get(key));
  };
  const setTier = (value: unknown): DeepThinkTierId | "" => {
    const id = normalizeDeepThinkTier(value);
    const key = deepThinkStorageKey(sessionKey());
    if (id) {
      memory.set(key, id);
    } else {
      memory.delete(key);
    }
    try {
      if (id) {
        target.localStorage?.setItem(key, id);
      } else {
        target.localStorage?.removeItem(key);
      }
    } catch {
      // Storage blocked: the in-memory copy above still applies.
    }
    sync();
    return id;
  };

  let btn: HTMLButtonElement | null = null;
  let menu: HTMLElement | null = null;
  let bypass = false;
  let disposed = false;
  // Replaced below once dispose() exists; true when this boot has stood down.
  let stepDown = (): boolean => disposed;
  const el = (tag: string, className: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const sync = () => {
    if (stepDown()) {
      return;
    }
    const tier = findDeepThinkTier(getTier());
    if (btn) {
      btn.classList.toggle("is-selected", Boolean(tier));
      btn.dataset.tier = tier?.id ?? "";
      btn.setAttribute("aria-pressed", String(Boolean(tier)));
      btn.setAttribute("aria-label", tier ? `思考强度已固定为${tier.label}` : "选择思考强度");
      btn.title = tier ? `思考强度：${tier.label}（点击调整或取消）` : "选择思考强度";
      const badge = btn.querySelector(`.${B}__badge`);
      if (badge) {
        badge.textContent = tier?.numeral ?? "";
      }
    }
    for (const item of menu?.querySelectorAll<HTMLElement>(`.${B}__item`) ?? []) {
      const on = item.dataset.tier === tier?.id;
      item.classList.toggle("is-selected", on);
      item.setAttribute("aria-checked", String(on));
    }
  };

  const closeMenu = () => {
    menu?.remove();
    menu = null;
    btn?.setAttribute("aria-expanded", "false");
  };

  const choose = async (tier: DeepThinkTier, item: HTMLButtonElement) => {
    if (getTier() !== tier.id) {
      setTier(tier.id);
      toast(`${tier.label}已固定，之后发送都会使用`);
      closeMenu();
      return;
    }
    item.disabled = true;
    const sk = sessionKey();
    const result = sk ? await controller.disarm(sk) : null;
    if (result?.status === "failed") {
      toast(`档位取消失败：${result.reason}`);
      item.disabled = false;
      return;
    }
    panels.disarmed(sk);
    setTier("");
    toast("当前档位已停止，恢复普通发送");
    closeMenu();
  };

  const openMenu = (anchor: HTMLButtonElement) => {
    if (menu) {
      closeMenu();
      return;
    }
    menu = el("div", `${B}-menu`);
    menu.id = `${B}-menu`;
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "极致思考强度");
    menu.append(el("div", `${B}-menu__head`, "极致思考 · 选一档"));
    const choices = el("div", `${B}-menu__choices`);
    for (const tier of DEEP_THINK_TIERS) {
      const item = el("button", `${B}__item`) as HTMLButtonElement;
      item.type = "button";
      item.dataset.tier = tier.id;
      item.title = tier.desc;
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-label", `${tier.label}：${tier.desc}`);
      const copy = el("span", `${B}__copy`);
      copy.append(el("span", `${B}__label`, tier.label), el("span", `${B}__short`, tier.short));
      item.append(el("span", `${B}__numeral`, tier.numeral), copy);
      item.addEventListener("click", () => void choose(tier, item));
      choices.append(item);
    }
    const footer = getTier()
      ? "再次点选当前档位即可取消 · 继承当前模式与项目"
      : "先选档位，再正常输入和发送";
    menu.append(choices, el("div", `${B}-menu__footer`, footer));
    menu.style.visibility = "hidden";
    doc.body.append(menu);
    const rect = anchor.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const width = doc.documentElement.clientWidth;
    menu.style.left = `${Math.max(10, Math.min(rect.right - box.width, width - box.width - 10))}px`;
    menu.style.top = `${Math.max(10, rect.top - box.height - 8)}px`;
    menu.style.visibility = "";
    anchor.setAttribute("aria-expanded", "true");
    sync();
  };

  const createButton = (): HTMLButtonElement => {
    const node = el("button", `${B}__btn`) as HTMLButtonElement;
    node.type = "button";
    node.setAttribute("aria-haspopup", "menu");
    node.setAttribute("aria-expanded", "false");
    // Static markup only; tier text goes in through textContent in sync().
    node.innerHTML = `${SPARK}<span class="${B}__badge"></span><span class="${B}__text">极致思考</span>`;
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      openMenu(node);
    });
    return node;
  };

  const legacyActive = () =>
    doc.querySelector(LEGACY) !== null || executableLegacyScript(doc, DEEP_THINK_SCRIPT);
  const unmount = () => {
    closeMenu();
    btn?.remove();
    btn = null;
  };
  const mount = (): boolean => {
    if (stepDown()) {
      return false;
    }
    if (legacyActive()) {
      unmount();
      return false;
    }
    const actions = doc.querySelector(ACTIONS);
    if (!actions) {
      return false;
    }
    if (btn?.parentElement !== actions) {
      btn?.remove();
      btn = createButton();
      actions.append(btn);
    }
    sync();
    return true;
  };

  // Send hook: only while the native button is up, so the legacy one never double-arms.
  const hooked = () =>
    !stepDown() &&
    !legacyActive() &&
    !nativeCollab(target)?.isEnabled?.() &&
    !bypass &&
    btn?.isConnected === true &&
    getTier() !== "";
  // Same result shape as the injection's afterArm: the startup home awaits it
  // and keeps the draft when the status is "blocked" or "cancelled".
  const afterArm = async (
    resend: () => unknown,
    isCurrent: () => boolean = () => true,
  ): Promise<SendResult> => {
    const sk = sessionKey();
    if (panels.active()) {
      const reason = "上一轮还在执行，完成后会自动显示终稿";
      toast(reason);
      return { status: "blocked", reason, notified: true };
    }
    const result = await controller.arm(sk, getTier());
    if (result.status === "failed") {
      toast(`极致思考没有挂上：${result.reason}`);
      return { status: "blocked", reason: result.reason, notified: true };
    }
    if (!isCurrent()) {
      await controller.disarm(sk);
      return { status: "cancelled" };
    }
    bypass = true;
    let resumed: unknown;
    try {
      resumed = resend();
    } finally {
      bypass = false;
    }
    if (resumed === false) {
      await controller.disarm(sk);
      return { status: "cancelled" };
    }
    return { status: "native" };
  };
  // Mirrors the injection's currentMode(): the mode switcher's <html> attribute, then the session key.
  const modeOf = (key: string): string | undefined => {
    const mode = MODE_SESSION.exec(key)?.[1];
    return mode === "main" ? "chat" : mode;
  };
  const currentMode = (): string => {
    const attr = doc.documentElement.getAttribute("data-laolao-mode") ?? "";
    if (MODES.has(attr)) {
      return attr;
    }
    const routed = new URLSearchParams(target.location?.search ?? "").get("session") ?? "";
    const active =
      doc.querySelector<HTMLElement>("[data-session-key].sidebar-recent-session--active")?.dataset
        .sessionKey ?? "";
    return modeOf(routed) ?? modeOf(active) ?? "chat";
  };
  let lastPublished: unknown;
  const panels = createProgressPanels({
    document: doc,
    session: () => {
      const key = sessionKey();
      return modeOf(key) === currentMode() ? key : "";
    },
    metre: () => currentMode() === "metre",
    enabled: () =>
      !disposed &&
      !legacyActive() &&
      !webGptCollabOnline(target) &&
      rpcOwner() !== null &&
      doc.querySelector(ACTIONS) !== null,
    request,
    adoptTier: (id) => {
      if (!getTier()) {
        setTier(id);
      }
    },
    publish: (value) => {
      if (value !== null || target[WORK_LATEST] === lastPublished) {
        target[WORK_LATEST] = value;
      }
      lastPublished = value;
    },
    emit: (type, detail) => target.dispatchEvent?.(new CustomEvent(type, { detail })),
    dock: () =>
      target[COMPOSER_DOCK] as
        | { track(slot: string, node: HTMLElement | null, force?: boolean): void }
        | undefined,
  });
  const onSessionChanged = () => panels.refresh(true);
  target.addEventListener("pinkie:session-selected", onSessionChanged);
  target.addEventListener("popstate", onSessionChanged);
  target.addEventListener("resize", panels.position);
  // A supplement belongs to the running task: let native queue steering take it
  // instead of arming a new task and replaying the gesture.
  const isBusyFollowUp = (event: Event): boolean => {
    if (currentMode() === "metre") {
      return false;
    }
    const pane =
      event
        .composedPath()
        .find((node): node is Element => node instanceof Element && node.matches(PANE)) ??
      (event.target instanceof Element ? event.target.closest(PANE) : null);
    const state = (pane as { state?: PaneState } | null)?.state;
    return Boolean(state?.chatRunId || state?.chatSending || state?.chatStream);
  };
  const delegate = (button: HTMLButtonElement): boolean => {
    const home = target[LEGACY_HOME] as { delegateNativeSend?: unknown } | undefined;
    return typeof home?.delegateNativeSend === "function"
      ? Boolean((home.delegateNativeSend as Delegate)(button, afterArm))
      : false;
  };
  const sendButton = (node: EventTarget | null): HTMLButtonElement | null => {
    const button =
      node instanceof Element ? node.closest<HTMLButtonElement>(".chat-send-btn") : null;
    if (!button || button.disabled || NOT_SEND.some((name) => button.classList.contains(name))) {
      return null;
    }
    return /send|发送/i.test(button.getAttribute("aria-label") ?? "") ? button : null;
  };
  const onClick = (event: Event) => {
    if (!hooked() || isBusyFollowUp(event)) {
      return;
    }
    const button = sendButton(event.target);
    if (!button) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!delegate(button)) {
      void afterArm(() => button.click());
    }
  };
  const onKeydown = (event: Event) => {
    const key = event as KeyboardEvent;
    if (key.key === "Escape") {
      closeMenu();
      return;
    }
    if (
      !hooked() ||
      isBusyFollowUp(key) ||
      key.key !== "Enter" ||
      key.shiftKey ||
      key.isComposing
    ) {
      return;
    }
    const input =
      key.target instanceof Element ? key.target.closest<HTMLTextAreaElement>(INPUT) : null;
    if (!input?.value.trim()) {
      return;
    }
    key.preventDefault();
    key.stopImmediatePropagation();
    void afterArm(() =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          bubbles: true,
          composed: true,
        }),
      ),
    );
  };
  const onPointerdown = (event: Event) => {
    const node = event.target instanceof Node ? event.target : null;
    if (menu && !menu.contains(node) && !btn?.contains(node)) {
      closeMenu();
    }
  };
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("keydown", onKeydown, true);
  doc.addEventListener("pointerdown", onPointerdown, true);

  const api: DeepThinkApi = Object.freeze({
    tiers: DEEP_THINK_TIERS,
    getTier,
    setTier,
    arm: (sk = sessionKey()) => controller.arm(sk, getTier()),
    disarm: async (sk = sessionKey()) => {
      const result = await controller.disarm(sk);
      if (result.status === "disarmed") {
        panels.disarmed(sk);
      }
      return result;
    },
  });
  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    panels.reset();
    target.removeEventListener("pinkie:session-selected", onSessionChanged);
    target.removeEventListener("popstate", onSessionChanged);
    target.removeEventListener("resize", panels.position);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("keydown", onKeydown, true);
    doc.removeEventListener("pointerdown", onPointerdown, true);
    watch?.stop?.();
    unmount();
    if (Object.getOwnPropertyDescriptor(pinkie, "deepThink")?.get?.() === api) {
      Reflect.deleteProperty(pinkie, "deepThink");
    }
  };
  // laolao-web-gpt-collab.js came up after install: hand it the whole feature and stay out.
  stepDown = () => {
    if (!disposed && webGptCollabOnline(target)) {
      dispose();
    }
    return disposed;
  };

  // Late legacy writes are ignored; configurable so dispose() can retract it
  // (the UI tests share one window: vitest `isolate: false`).
  Object.defineProperty(pinkie, "deepThink", {
    get: () => api,
    set: () => {},
    enumerable: true,
    configurable: true,
  });

  const poll = (pinkie.domWatch as { poll?: Poll } | undefined)?.poll;
  const watch = poll?.(() => {
    if (!mount() && legacyActive()) {
      panels.reset();
      watch?.stop?.();
    } else {
      panels.refresh();
    }
  }, POLL_MS);

  mount();

  return { api, mount, dispose };
}

/**
 * Boot entry: decides at DOMContentLoaded, after every deferred injection has
 * run. Returns the boot when it started synchronously, otherwise null.
 */
export function installDeepThink(
  win: DeepThinkTarget = globalThis as unknown as DeepThinkTarget,
): DeepThinkBoot | null {
  const doc = win.document;
  if (!doc || webGptCollabOnline(win)) {
    return null;
  }
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", () => void startDeepThink(win), { once: true });
    return null;
  }
  return startDeepThink(win);
}
