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
 * private observers. Session-scoped progress uses the existing __pinkieWorkLatest contract.
 *
 * Web-GPT collaboration is a separate owner. Native collaboration keeps its
 * own before-send hook. Legacy collaboration and a selected native tier use
 * the established arm → prepare → allow/replay handshake, not two send hooks.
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
  resolveTierAsset,
  type DeepThinkTier,
  type DeepThinkTierId,
} from "./deep-think-helpers.ts";

const B = "pinkie-deep-think";
const LEGACY_MENU = "laolao-deep-think-menu";
const ACTIONS = ".agent-chat__composer-actions";
const INPUT = ".agent-chat__composer-combobox textarea";
// Everything the legacy injection paints; its <style> lands synchronously when the script runs.
const LEGACY =
  "#laolao-deep-think-menu:not([data-native-deep-think]), .laolao-deep-think-btn:not([data-native-deep-think]), #laolao-deep-think-style, #pinkie-work-style, #pinkie-work-panel:not([data-native-deep-think]), #laolao-deep-think-status:not([data-native-deep-think])";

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
const LEGACY_REFRESH_CHAT = "__laolaoRefreshCurrentChat";
// Old collaboration capture hook shares these markers with the native boot-900 bridge.
const WEB_GPT_PREPARE = "__laolaoWebGptPrepareNextTurn";
const WEB_GPT_ALLOW = "__laolaoWebGptAllowNextSend";
const WEB_GPT_GLOBALS = [WEB_GPT_PREPARE, WEB_GPT_ALLOW];
const WEB_GPT_SCRIPT = 'script[src*="/laolao-web-gpt-collab.js"]';
const DEEP_THINK_SCRIPT = 'script[src*="/laolao-deep-think.js"]';

function executableLegacyScript(doc: Document, selector: string): boolean {
  return Array.from(doc.querySelectorAll<HTMLScriptElement>(selector)).some((script) =>
    /^(?:|module|(?:application|text)\/(?:javascript|ecmascript))$/i.test(script.type.trim()),
  );
}
/** The compositor's press animation is local to the trigger, not the menu.
 * WebKit can dispatch click while translateY/scale is still sampled at the
 * button's pressed state, even with the reduced-motion transition duration.
 * Recover the trigger layout edges without stopping its animation or changing
 * the fixed shell that the Metre popover consumer positions.
 */
function menuAnchorRect(anchor: HTMLButtonElement): Pick<DOMRect, "right" | "top"> {
  const style = anchor.ownerDocument.defaultView?.getComputedStyle(anchor);
  // Read the local transform before the geometry, in the same style sample.
  const transform = style?.transform;
  const origin = style?.transformOrigin.split(" ");
  const rect = anchor.getBoundingClientRect();
  if (!transform || transform === "none" || !origin) {
    return rect;
  }
  // Computed CSS transform serializes the positive axis-aligned press
  // scale/translation as a matrix. Leave any unrelated rotation/skew/3D
  // perspective alone rather than guessing its layout edges.
  const match = /^matrix\(([^)]+)\)$/.exec(transform);
  const values = match?.[1].split(",").map(Number);
  const ox = Number.parseFloat(origin[0]);
  const oy = Number.parseFloat(origin[1]);
  if (
    values?.length !== 6 ||
    !values.every(Number.isFinite) ||
    !Number.isFinite(ox) ||
    !Number.isFinite(oy)
  ) {
    return rect;
  }
  const [sx, skewY, skewX, sy, tx, ty] = values;
  if (sx <= 0 || sy <= 0 || skewX !== 0 || skewY !== 0) {
    return rect;
  }
  const left = rect.left - (1 - sx) * ox - tx;
  return {
    right: left + rect.width / sx,
    top: rect.top - (1 - sy) * oy - ty,
  };
}

const PANE = "openclaw-chat-pane";
const MODES = new Set(["chat", "project", "thinking", "learning", "unrestricted", "metre"]);
const MODE_SESSION = /^agent:(main|project|thinking|learning|unrestricted|metre):/;
const POLL_MS = 700;
const STATUS_POLL_MS = 900;
const SPARK =
  `<svg class="${B}__spark laolao-deep-think-btn__spark" aria-hidden="true" viewBox="0 0 24 24">` +
  '<path d="M12 2.7l2.1 6.15L20.3 11l-6.2 2.15L12 19.3l-2.1-6.15L3.7 11l6.2-2.15L12 2.7Z"/>' +
  '<path d="M18.35 3.7l.72 2.08 2.08.72-2.08.72-.72 2.08-.72-2.08-2.08-.72 2.08-.72.72-2.08Z"/>' +
  "</svg>";

type Rpc = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>;
type Poll = (fn: () => void, ms: number) => { stop?: () => void } | undefined;
type SendResult =
  | { status: "native" | "cancelled" | "web-direct" }
  | { status: "blocked"; reason: string; notified: true };
type PaneState = { chatRunId?: unknown; chatSending?: unknown; chatStream?: unknown };
// The startup home's lease: true when it took the send and will call `prepare(replay, isCurrent)`.
type SendDraft = { text?: string; input?: HTMLTextAreaElement };
type Delegate = (
  button: HTMLButtonElement,
  prepare: (
    replay: () => unknown,
    isCurrent?: () => boolean,
    draft?: SendDraft,
  ) => Promise<SendResult>,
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
 * `Pinkie.deepThink`.
 */
export function startDeepThink(target: DeepThinkTarget): DeepThinkBoot | null {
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
    onAbortFallback: (ownerKey) => {
      if (sessionKey() !== ownerKey) {
        return false;
      }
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
  let preparing = false;
  let collabMarker: HTMLElement | null = null;
  type CollabMarkerWatch = {
    disconnect?: () => void;
    observe?: (target: Node, options: MutationObserverInit) => void;
  };
  let collabMarkerWatch: CollabMarkerWatch | undefined;
  const el = (tag: string, className: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const reducedMotion = () =>
    (target["__pinkieMotion"] as { reduce?: boolean } | undefined)?.reduce === true ||
    doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  const asset = (path: string) => {
    const resolver = target["__pinkieAsset"];
    try {
      return resolveTierAsset(
        path,
        typeof resolver === "function"
          ? (value) => String(resolver.call(target, value) || path)
          : null,
      );
    } catch {
      return path;
    }
  };

  // Keep the numeral and spark as real fallbacks. A standalone kernel does
  // not necessarily have the Product-owned PNG/WebM assets on this origin.
  const createTierMedia = (host: HTMLElement, inMenu = false) => {
    let current: DeepThinkTier | undefined;
    let poster: HTMLImageElement | undefined;
    let art: HTMLVideoElement | undefined;
    let hasVideo = false;
    let lastReduced: boolean | undefined;
    const release = () => {
      if (art && !art.paused) {
        art.pause();
      }
      poster?.removeAttribute("src");
      art?.removeAttribute("src");
      art?.removeAttribute("poster");
      poster?.remove();
      art?.remove();
      poster = undefined;
      art = undefined;
    };
    const syncMotion = () => {
      if (!art) {
        return;
      }
      const reduced = reducedMotion();
      art.autoplay = !reduced;
      art.hidden = !hasVideo || reduced;
      if (reduced && !art.paused) {
        art.pause();
      } else if (!reduced && lastReduced === true && hasVideo && art.paused) {
        void art.play().catch(() => {});
      }
      lastReduced = reduced;
    };
    return (tier?: DeepThinkTier) => {
      if (tier !== current) {
        release();
        current = tier;
        hasVideo = false;
        lastReduced = undefined;
        if (tier) {
          const image = doc.createElement("img");
          image.className = inMenu
            ? `${B}__poster ${B}-menu__poster ${LEGACY_MENU}__poster`
            : `${B}__poster`;
          image.alt = "";
          image.setAttribute("aria-hidden", "true");
          image.hidden = true;
          const video = doc.createElement("video");
          video.className = inMenu ? `${B}__art ${B}-menu__art ${LEGACY_MENU}__art` : `${B}__art`;
          video.muted = true;
          video.loop = true;
          video.playsInline = true;
          video.preload = "metadata";
          video.hidden = true;
          video.setAttribute("aria-hidden", "true");
          // A replaced tier gets fresh media elements; delayed events from
          // its detached predecessor may never reveal incorrect art.
          poster = image;
          art = video;
          image.addEventListener("load", () => {
            if (poster === image) {
              image.hidden = false;
            }
          });
          image.addEventListener("error", () => {
            if (poster === image) {
              image.hidden = true;
            }
          });
          video.addEventListener("loadeddata", () => {
            if (art !== video) {
              return;
            }
            hasVideo = true;
            syncMotion();
          });
          video.addEventListener("error", () => {
            if (art !== video) {
              return;
            }
            hasVideo = false;
            video.hidden = true;
          });
          const src = asset(tier.artPath);
          image.setAttribute("src", src);
          video.setAttribute("poster", src);
          video.autoplay = !reducedMotion();
          video.setAttribute("src", asset(tier.motionPath));
          host.prepend(image, video);
        }
      }
      syncMotion();
    };
  };

  let updateButtonMedia: ((tier?: DeepThinkTier) => void) | undefined;
  const menuMedia: Array<{ tier: DeepThinkTier; update: (tier?: DeepThinkTier) => void }> = [];
  const sync = () => {
    if (disposed) {
      return;
    }
    const tier = findDeepThinkTier(getTier());
    if (btn) {
      btn.classList.toggle("is-selected", Boolean(tier));
      btn.dataset.tier = tier?.id ?? "";
      btn.setAttribute("aria-pressed", String(Boolean(tier)));
      // The neighboring model-effort picker is a different control. Keep the
      // legacy deep-think name distinct, including in Metre.
      const idleLabel =
        currentMode() === "metre" ? "极致思考：多想几轮再答" : "极致思考：让碧琪多想几轮再答";
      btn.setAttribute("aria-label", tier ? `极致思考已固定为${tier.label}` : idleLabel);
      btn.title = tier ? `极致思考：${tier.label}（点击调整或取消）` : idleLabel;
      updateButtonMedia?.(currentMode() === "metre" ? undefined : tier);
      const badge = btn.querySelector(`.${B}__badge`);
      if (badge) {
        badge.textContent = tier?.numeral ?? "";
      }
    }
    syncCollabMarker();
    for (const { tier: menuTier, update } of menuMedia) {
      update(menuTier);
    }
    for (const item of menu?.querySelectorAll<HTMLElement>(`.${B}__item`) ?? []) {
      const on = item.dataset.tier === tier?.id;
      item.classList.toggle("is-selected", on);
      item.setAttribute("aria-checked", String(on));
    }
  };

  const closeMenu = () => {
    for (const { update } of menuMedia.splice(0)) {
      update(undefined);
    }
    menu?.remove();
    menu = null;
    btn?.setAttribute("aria-expanded", "false");
  };

  // A tier rides on the next message sent; the run already going keeps its own.
  const runGoing = () => doc.querySelector(".agent-chat__input .chat-send-btn--stop") !== null;

  const choose = async (tier: DeepThinkTier, item: HTMLButtonElement) => {
    if (getTier() !== tier.id) {
      setTier(tier.id);
      toast(
        runGoing()
          ? `${tier.label}已固定：这一轮照旧，回答完再发的消息起用`
          : `${tier.label}已固定，之后发送都会使用`,
      );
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
    // The outer positioning shell preserves the existing Core Metre consumer;
    // the actual menu publishes the established legacy id/classes for its
    // theme/contrast readers. Both rectangles have the same bounds, with one
    // actual menu and one owner, never two competing popovers.
    menu = el("div", `${B}-menu-anchor`);
    menu.id = `${B}-menu`;
    menu.dataset.nativeDeepThink = "";
    const panel = el("div", `${B}-menu ${LEGACY_MENU}`);
    panel.id = LEGACY_MENU;
    panel.dataset.nativeDeepThink = "";
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", "极致思考强度");
    const part = (tag: string, name: string, text?: string, nativeClass = "") =>
      el(
        tag,
        `${B}-menu__${name} ${LEGACY_MENU}__${name}${nativeClass ? ` ${nativeClass}` : ""}`,
        text,
      );
    const head = part("div", "head");
    const mark = part("span", "mark");
    mark.setAttribute("aria-hidden", "true");
    // Static icon markup only.
    mark.innerHTML =
      '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.05 6.1L20.2 11l-6.15 2.1L12 19.2l-2.05-6.1L3.8 11l6.15-2.1L12 2.8Z"/><circle cx="12" cy="11" r="2.15"/></svg>';
    head.append(mark, el("span", "", "思考强度"));
    const choices = part("div", "choices");
    const hint = part("div", "hint", DEEP_THINK_TIERS[1]?.short ?? "");
    hint.setAttribute("aria-live", "polite");
    DEEP_THINK_TIERS.forEach((tier, index) => {
      const item = part("button", "item", undefined, `${B}__item`) as HTMLButtonElement;
      item.type = "button";
      item.dataset.tier = tier.id;
      item.style.setProperty("--tier-index", String(index));
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-label", `${tier.label}：${tier.desc}`);
      const copy = part("span", "copy", undefined, `${B}__copy`);
      copy.append(
        part("span", "label", tier.label, `${B}__label`),
        part("span", "summary", tier.short, `${B}__short`),
      );
      const icon = part("span", "icon", undefined, `${B}__icon`);
      const orbit = part("span", "orbit");
      orbit.setAttribute("aria-hidden", "true");
      icon.append(orbit, part("span", "numeral", tier.numeral, `${B}__numeral`));
      const update = createTierMedia(icon, true);
      menuMedia.push({ tier, update });
      update(tier);
      item.append(icon, copy);
      if (tier.id === "boost" || tier.id === "marathon") {
        item.append(part("span", "recommended", tier.id === "boost" ? "推荐" : "长时"));
      }
      const explain = () => {
        hint.textContent = tier.short;
      };
      item.addEventListener("pointerenter", explain);
      item.addEventListener("focus", explain);
      item.addEventListener("click", () => void choose(tier, item));
      choices.append(item);
    });
    const footer = runGoing()
      ? "正在回答：这一轮照旧，换档从回答完再发的消息起用"
      : getTier()
        ? "再次点选当前档位即可取消 · 继承当前模式与项目"
        : "先选档位，再正常输入和发送";
    panel.append(head, choices, hint, part("div", "footer", footer));
    menu.append(panel);
    menu.style.visibility = "hidden";
    doc.body.append(menu);
    const rect = menuAnchorRect(anchor);
    // The fixed shell has the panel’s explicit layout width, independent
    // of its entrance scale animation. Position the final bounds.
    const box = menu.getBoundingClientRect();
    const width = doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth;
    menu.style.left = `${Math.max(10, Math.min(rect.right - box.width, width - box.width - 10))}px`;
    menu.style.top = `${Math.max(10, rect.top - box.height - 8)}px`;
    menu.style.visibility = "visible";
    anchor.setAttribute("aria-expanded", "true");
    sync();
  };

  const createButton = (): HTMLButtonElement => {
    // The shared composer grid, night skin and retained consumers target the
    // established button class. Keep native identity separate so our own
    // legacy-ownership guard never mistakes this button for the injection.
    const node = el("button", `${B}__btn laolao-deep-think-btn`) as HTMLButtonElement;
    node.dataset.nativeDeepThink = "";
    node.type = "button";
    node.setAttribute("aria-haspopup", "menu");
    node.setAttribute("aria-expanded", "false");
    // Static markup only; tier text goes in through textContent in sync().
    node.innerHTML = `${SPARK}<span class="${B}__badge"></span><span class="${B}__text">极致思考</span>`;
    updateButtonMedia = createTierMedia(node);
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      openMenu(node);
    });
    return node;
  };

  const legacyActive = () =>
    doc.querySelector(LEGACY) !== null || executableLegacyScript(doc, DEEP_THINK_SCRIPT);
  // The old collaboration capture hook yields to this selected marker. Keep
  // it outside the composer so it cannot create another visible grid item.
  const dropCollabMarker = () => {
    collabMarkerWatch?.disconnect?.();
    collabMarkerWatch = undefined;
    collabMarker?.remove();
    collabMarker = null;
  };
  const syncCollabMarker = () => {
    if (
      disposed ||
      legacyActive() ||
      !btn?.isConnected ||
      !getTier() ||
      !webGptCollabOnline(target)
    ) {
      dropCollabMarker();
      return;
    }
    if (!collabMarker?.isConnected) {
      dropCollabMarker();
      collabMarker = el("span", "laolao-deep-think-btn is-selected");
      collabMarker.dataset.nativeDeepThink = "";
      collabMarker.hidden = true;
      collabMarker.style.display = "none";
      collabMarker.setAttribute("aria-hidden", "true");
      doc.body.append(collabMarker);
      const domWatch = pinkie.domWatch as
        | {
            observe?: (
              target: Node,
              callback: MutationCallback,
              options: MutationObserverInit,
            ) => CollabMarkerWatch | undefined;
          }
        | undefined;
      // The legacy script publishes its ownership stylesheet directly in head.
      // Observe those direct additions, plus src/type on individual scripts
      // (including parked tags). Never watch the streaming conversation tree;
      // the existing composer poll and send guard cover other late ownership.
      const observedScripts = new WeakSet<HTMLScriptElement>();
      const watchScripts = () => {
        for (const script of doc.querySelectorAll<HTMLScriptElement>(
          `head > script, ${DEEP_THINK_SCRIPT}`,
        )) {
          if (!observedScripts.has(script)) {
            observedScripts.add(script);
            collabMarkerWatch?.observe?.(script, {
              attributes: true,
              attributeFilter: ["src", "type"],
            });
          }
        }
      };
      collabMarkerWatch = domWatch?.observe?.(
        doc.head,
        () => {
          if (legacyActive()) {
            dropCollabMarker();
          } else {
            watchScripts();
          }
        },
        { childList: true },
      );
      watchScripts();
    }
  };
  const unmount = () => {
    closeMenu();
    updateButtonMedia?.(undefined);
    btn?.remove();
    btn = null;
    updateButtonMedia = undefined;
    dropCollabMarker();
  };
  const mount = (): boolean => {
    if (disposed) {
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
      updateButtonMedia?.(undefined);
      btn?.remove();
      btn = createButton();
      actions.append(btn);
    }
    sync();
    return true;
  };

  // Send hook: only while the native button is up, so the legacy one never double-arms.
  const hooked = () => {
    syncCollabMarker();
    return (
      !disposed &&
      !legacyActive() &&
      !nativeCollab(target)?.isEnabled?.() &&
      !bypass &&
      btn?.isConnected === true &&
      getTier() !== ""
    );
  };
  // The startup home passes a draft and lease; direct clicks/Enter capture
  // the same preview before awaiting the selected tier and legacy prepare.
  const afterArm = async (
    resend: () => unknown,
    isCurrent: () => boolean = () => true,
    draft?: SendDraft,
  ): Promise<SendResult> => {
    if (preparing || disposed || legacyActive()) {
      return { status: "cancelled" };
    }
    const sk = sessionKey();
    const input = draft?.input ?? doc.querySelector<HTMLTextAreaElement>(INPUT);
    const preview = draft?.text ?? input?.value ?? "";
    const current = () => !disposed && !legacyActive() && sessionKey() === sk && isCurrent();
    if (panels.active()) {
      const reason = "上一轮还在执行，完成后会自动显示终稿";
      toast(reason);
      return { status: "blocked", reason, notified: true };
    }
    preparing = true;
    let armed = false;
    const disarm = async () => {
      if (armed) {
        armed = false;
        await controller.disarm(sk);
      }
    };
    try {
      const result = await controller.arm(sk, getTier());
      if (result.status === "failed") {
        toast(`极致思考没有挂上：${result.reason}`);
        return { status: "blocked", reason: result.reason, notified: true };
      }
      armed = true;
      if (!current()) {
        await disarm();
        return { status: "cancelled" };
      }
      let allowReplay: (() => void) | undefined;
      const prepare = target[WEB_GPT_PREPARE];
      if (webGptCollabOnline(target) && typeof prepare === "function") {
        const webResult = await (
          prepare as (text: string, current: () => boolean) => Promise<unknown>
        ).call(target, preview, current);
        if (webResult === "cancelled" || !current()) {
          await disarm();
          return { status: "cancelled" };
        }
        if (webResult === "blocked") {
          const reason = "网页聊天未就绪；消息仍在输入框，未调用本地模型";
          await disarm();
          toast(reason);
          return { status: "blocked", reason, notified: true };
        }
        if (webResult === "web-direct") {
          await disarm();
          if (!current()) {
            return { status: "cancelled" };
          }
          // Preserve any newer draft just as the old collaboration hook does.
          if (input?.isConnected && input.value === preview) {
            input.value = "";
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
          const refresh = target[LEGACY_REFRESH_CHAT];
          if (typeof refresh === "function") {
            await (refresh as () => unknown).call(target);
          }
          return { status: "web-direct" };
        }
        const allow = target[WEB_GPT_ALLOW];
        if (typeof allow === "function") {
          allowReplay = () => (allow as () => void).call(target);
        }
      }
      // On direct sends the textarea itself is the lease. Startup-home
      // delegation may replace that node during handoff; its caller checks
      // the current pane/input before replaying the captured draft.
      const draftChanged =
        input && ((input.isConnected && input.value !== preview) || (!draft && !input.isConnected));
      if (!current() || draftChanged) {
        await disarm();
        return { status: "cancelled" };
      }
      allowReplay?.();
      bypass = true;
      let resumed: unknown;
      try {
        resumed = resend();
      } finally {
        bypass = false;
      }
      if (resumed === false) {
        await disarm();
        return { status: "cancelled" };
      }
      return { status: "native" };
    } catch (error) {
      await disarm();
      const reason = error instanceof Error && error.message ? error.message : "思考服务暂时不可用";
      toast(`${reason}，本条没有发送`);
      return { status: "blocked", reason, notified: true };
    } finally {
      preparing = false;
    }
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
      !disposed && !legacyActive() && rpcOwner() !== null && doc.querySelector(ACTIONS) !== null,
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
  const onSessionChanged = () => {
    sync();
    panels.refresh(true);
  };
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
      syncCollabMarker();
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
  let watch: ReturnType<Poll>;
  let statusWatch: ReturnType<Poll>;
  const stopPolling = () => {
    const mountPoll = watch;
    const statusPoll = statusWatch;
    watch = statusWatch = undefined;
    mountPoll?.stop?.();
    statusPoll?.stop?.();
  };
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
    stopPolling();
    unmount();
    if (Object.getOwnPropertyDescriptor(pinkie, "deepThink")?.get?.() === api) {
      Reflect.deleteProperty(pinkie, "deepThink");
    }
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
  const yieldToLegacy = () => {
    panels.reset();
    stopPolling();
  };
  watch = poll?.(() => {
    if (!mount() && legacyActive()) {
      yieldToLegacy();
    } else {
      panels.refresh(false, "work");
    }
  }, POLL_MS);
  // Legacy progress has its own 900ms clock, independent of composer re-render
  // and work polling. The panel's pending/lease guards coalesce slow reads.
  statusWatch = poll?.(() => {
    if (legacyActive()) {
      unmount();
      yieldToLegacy();
    } else {
      panels.refresh(false, "status");
    }
  }, STATUS_POLL_MS);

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
  if (!doc) {
    return null;
  }
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", () => void startDeepThink(win), { once: true });
    return null;
  }
  return startDeepThink(win);
}
