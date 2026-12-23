/**
 * K6 composer-bang boot: native replacement for super-pinkie's
 * `ui/injections/laolao-composer-bang.js` (I6: run `!command` straight from chat).
 *
 * Judging, approving and running stay on the gateway (`pinkie.shell.*`); the
 * round-trip itself is the K6-24 controller in `lib/composer-extensions/bang.ts`.
 * This boot supplies that controller's host — the composer's 「命令」 tag and
 * hint, putting a refused command back into the input, the confirm dialog —
 * plus the settings-panel switch card, and publishes the
 * `window.Pinkie.composerBang` contract that the chat.send queue still calls
 * (`intercept` / `parseBang` / `isEnabled`).
 *
 * Inert when the legacy injection is loaded: the decision waits for
 * DOMContentLoaded, by which time every deferred injection has already run,
 * so the two never both paint. No observers (the tag follows input events,
 * the card repaints through `Pinkie.domWatch.poll`), no new `window.__*`.
 *
 * Source: ui/injections/laolao-composer-bang.js
 */
import {
  createComposerBangController,
  parseBang,
  type BangDraftOwner,
  type BangSendRequest,
  type ComposerBangController,
} from "../../lib/composer-extensions/bang.ts";

const S = "pinkie-user-settings__";
const B = "laolao-composer-bang";
const COMBO = ".agent-chat__composer-combobox";
const INPUT = `${COMBO} textarea`;
const SVG_NS = "http://www.w3.org/2000/svg";
const TERMINAL_ICON_PATH = "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm3 4 3 3-3 3m6 0h4";
// Legacy globals this boot only reads (never adds): the sidebar injection's RPC + toast.
const LEGACY_SIDEBAR = "__laolaoSidebar";
const LEGACY_TOAST = "__laolaoToast";
const TITLE = "聊天里用 ! 直接跑命令";

type Rpc = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>;
type Reply = (ok: boolean, result: unknown) => void;

export interface ComposerBangBridge {
  intercept(sessionKey: string, req: unknown, reply: Reply): Promise<boolean | "rewrite">;
  parseBang: typeof parseBang;
  isEnabled(): boolean;
}

/** The globals this boot reads; `window` in production, a stub in tests. */
export interface ComposerBangTarget {
  document: Document;
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener): void;
  [key: string]: unknown;
}

export interface ComposerBangBoot {
  bridge: ComposerBangBridge;
  controller: ComposerBangController;
  /** Adds the switch card to a settings scroll area (no-op if it already has one). */
  mountSettingsCard(root: Element | null | undefined): void;
  dispose(): void;
}

function resolvePinkie(target: ComposerBangTarget): Record<string, unknown> | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, "composerBang")) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  return pinkie;
}

/**
 * Installs immediately. Returns null when something else (the legacy
 * injection) already owns `Pinkie.composerBang`.
 */
export function startComposerBang(target: ComposerBangTarget): ComposerBangBoot | null {
  const pinkie = resolvePinkie(target);
  if (!pinkie) {
    return null;
  }
  const doc = target.document;
  const sidebar = () =>
    target[LEGACY_SIDEBAR] as { gwRequest?: Rpc; toast?: (text: string) => void } | undefined;

  const request = (method: string, params: Record<string, unknown>, timeoutMs = 20_000) => {
    const rpc = sidebar()?.gwRequest;
    return typeof rpc === "function"
      ? rpc(method, params, timeoutMs)
      : Promise.reject(new Error("网关未连接"));
  };
  const toast = (text: string) => {
    const legacyToast = target[LEGACY_TOAST];
    if (typeof legacyToast === "function") {
      (legacyToast as (text: string) => void)(text);
    } else {
      sidebar()?.toast?.(text);
    }
  };
  const el = (tag: string, className?: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
  const button = (label: string, className: string, onClick: () => void): HTMLButtonElement => {
    const node = el("button", className, label) as HTMLButtonElement;
    node.type = "button";
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
    });
    return node;
  };

  type ChatPaneLike = HTMLElement & {
    state?: { sessionKey?: unknown; chatMessage?: unknown; requestUpdate?: () => void };
    requestUpdate?: () => void;
  };

  let tagInput: HTMLTextAreaElement | null = null;
  const setCommandTag = (on: boolean): void => {
    const input = tagInput ?? doc.querySelector<HTMLTextAreaElement>(INPUT);
    const combo = input?.closest(COMBO);
    if (!combo) {
      return;
    }
    let tag = combo.querySelector(`.${B}__tag`);
    if (on && !tag) {
      tag = el("span", `${B}__tag`, "命令");
      combo.prepend(tag);
    } else if (!on) {
      tag?.remove();
    }
    combo.classList.toggle(`${B}--on`, on);
  };
  const setHintFor = (text: string, input: HTMLTextAreaElement | null): void => {
    const combo = input?.closest(COMBO) ?? null;
    let node = combo?.querySelector(`.${B}__hint`) ?? null;
    if (!text) {
      node?.remove();
      return;
    }
    if (!combo) {
      toast(text);
      return;
    }
    if (!node) {
      node = el("div", `${B}__hint`);
      node.setAttribute("role", "status");
      combo.prepend(node);
    }
    node.textContent = text;
  };
  const setHint = (text: string): void => {
    setHintFor(text, tagInput ?? doc.querySelector<HTMLTextAreaElement>(INPUT));
  };
  const repaint = (input: HTMLTextAreaElement | null, trusted: boolean): void => {
    if (!input) {
      return;
    }
    tagInput = input;
    try {
      controller.onComposerInput(input.value, trusted);
    } finally {
      tagInput = null;
    }
  };
  const sessionFromLocation = (): string | null => {
    const href =
      (target.location as { href?: string } | undefined)?.href ??
      doc.defaultView?.location?.href ??
      (typeof location !== "undefined" ? location.href : undefined);
    if (!href) {
      return null;
    }
    try {
      return new URL(href).searchParams.get("session");
    } catch {
      return null;
    }
  };
  const paneOf = (input: HTMLTextAreaElement | null): ChatPaneLike | null =>
    (input?.closest("openclaw-chat-pane") as ChatPaneLike | null) ?? null;
  const sessionOf = (input: HTMLTextAreaElement | null): string | null => {
    const paneKey = paneOf(input)?.state?.sessionKey;
    if (typeof paneKey === "string") {
      return paneKey;
    }
    return sessionFromLocation();
  };
  // The native send clears the input first; a command that didn't run goes back in
  // only when the originating draft is still empty / unchanged.
  const restoreInputText = (input: HTMLTextAreaElement, text: string): void => {
    const pane = paneOf(input);
    const stateDraft = pane?.state?.chatMessage;
    if (
      (input.value && input.value !== text) ||
      (typeof stateDraft === "string" && stateDraft && stateDraft !== text)
    ) {
      return;
    }
    if (pane?.state && typeof pane.state.chatMessage === "string") {
      pane.state.chatMessage = text;
      pane.state.requestUpdate?.();
      pane.requestUpdate?.();
    }
    if (input.value !== text) {
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    repaint(input, false);
  };
  const restoreComposerText = (text: string): void => {
    const input = doc.querySelector<HTMLTextAreaElement>(INPUT);
    if (input) {
      restoreInputText(input, text);
    }
  };
  const captureDraftOwner = (sessionKey: string): BangDraftOwner | null => {
    const inputs = [...doc.querySelectorAll<HTMLTextAreaElement>(INPUT)];
    const owners = inputs.filter((input) => sessionOf(input) === sessionKey);
    const active = doc.activeElement;
    const owner = owners.includes(active as HTMLTextAreaElement)
      ? (active as HTMLTextAreaElement)
      : owners.length === 1
        ? owners[0]
        : inputs.length === 1 && !sessionOf(inputs[0])
          ? inputs[0]
          : null;
    if (!owner) {
      return null;
    }
    const stillOwns = (): boolean =>
      owner.isConnected && (sessionOf(owner) || sessionKey) === sessionKey;
    return {
      stillOwns,
      setHint: (message: string) => setHintFor(message, owner),
      restoreComposerText: (text: string) => restoreInputText(owner, text),
      paintTag: () => repaint(owner, false),
    };
  };
  const confirmRun = (command: string, cwd: string): Promise<boolean> =>
    new Promise((resolve) => {
      const mask = el("div", `laolao-modal-mask pinkie-tools-mask pinkie-art-confirm ${B}__mask`);
      const box = el("div", `laolao-modal pinkie-tools-modal ${B}__dialog`);
      const opener = doc.activeElement;
      box.setAttribute("role", "alertdialog");
      box.setAttribute("aria-modal", "true");
      box.setAttribute("aria-label", "跑这条命令？");
      box.append(
        el("h3", "laolao-modal__title", "跑这条命令？"),
        el("pre", `${B}__command`, command),
        el("p", `pinkie-art-confirm__text ${B}__cwd`, `文件夹：${cwd}`),
      );
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          done(false);
        } else if (event.key === "Tab") {
          event.preventDefault();
          event.stopPropagation();
          (doc.activeElement === cancel ? run : cancel).focus({ preventScroll: true });
        }
      };
      const done = (result: boolean) => {
        mask.remove();
        doc.removeEventListener("keydown", onKey, true);
        if (opener instanceof HTMLElement && opener.isConnected) {
          opener.focus({ preventScroll: true });
        }
        resolve(result);
      };
      doc.addEventListener("keydown", onKey, true);
      const cancel = button("算了", "laolao-modal__button", () => done(false));
      const buttons = el("div", "laolao-modal__buttons");
      const run = button("跑", "laolao-modal__button laolao-modal__button--primary", () =>
        done(true),
      );
      buttons.append(cancel, run);
      box.append(buttons);
      mask.append(box);
      doc.body.append(mask);
      cancel.focus();
    });

  const controller = createComposerBangController({
    request,
    toast,
    setHint,
    setCommandTag,
    restoreComposerText,
    confirmRun,
    captureDraftOwner,
  });

  const bridge: ComposerBangBridge = Object.freeze({
    async intercept(sessionKey: string, req: unknown, reply: Reply) {
      const params = (req as { params?: unknown } | null | undefined)?.params;
      if (!params || typeof params !== "object") {
        return false;
      }
      return controller.intercept(sessionKey, req as BangSendRequest, reply);
    },
    parseBang,
    isEnabled: () => controller.isEnabled(),
  });

  const watches: Array<{ stop?: () => void } | undefined> = [];
  const mountSettingsCard = (root: Element | null | undefined): void => {
    if (!root || root.querySelector(".pk-shell-card")) {
      return;
    }
    const card = el("section", `${S}card pk-shell-card`);
    const head = el("header", `${S}card-header`);
    const icon = el("span", `${S}icon`);
    const putIcon = (
      pinkie.pageTools as { putIcon?: (host: Element, name: string) => void } | undefined
    )?.putIcon;
    if (typeof putIcon === "function") {
      putIcon(icon, "terminal");
    } else {
      const svg = doc.createElementNS(SVG_NS, "svg");
      const path = doc.createElementNS(SVG_NS, "path");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("class", "pinkie-page-mark");
      svg.setAttribute("aria-hidden", "true");
      path.setAttribute("d", TERMINAL_ICON_PATH);
      svg.append(path);
      icon.append(svg);
    }
    icon.setAttribute("aria-hidden", "true");
    head.append(icon, el("h3", `${S}card-title`, TITLE));
    const row = el("div", `${S}row`);
    const copy = el("div", `${S}row-copy`);
    // Metre allows no explanatory copy: the card is its title plus the switch.
    copy.append(el("span", `${S}row-title`, "打开"));
    const control = el("div", `${S}row-control`);
    const sw = el("button", `${S}switch`) as HTMLButtonElement;
    sw.type = "button";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-label", TITLE);
    sw.setAttribute("aria-checked", String(controller.isEnabled()));
    sw.append(el("span", `${S}switch-knob`));
    sw.addEventListener("click", async (event) => {
      event.stopPropagation();
      const next = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(next));
      sw.disabled = true;
      try {
        sw.setAttribute("aria-checked", String(await controller.setEnabled(next)));
      } catch (error) {
        sw.setAttribute("aria-checked", String(!next));
        toast(`没改成：${(error as { message?: unknown } | null)?.message || "不知道为什么"}`);
      } finally {
        sw.disabled = false;
      }
    });
    control.append(sw);
    row.append(copy, control);
    card.append(head, row);
    const footer = root.querySelector(`.${S}footer`);
    if (footer) {
      footer.before(card);
    } else {
      root.append(card);
    }
    const paint = () =>
      controller.readConfig().then((enabled) => {
        if (!sw.disabled) {
          sw.setAttribute("aria-checked", String(enabled));
        }
      });
    void paint();
    let shown = true;
    const poll = (
      pinkie.domWatch as
        | { poll?: (fn: () => void, ms: number) => { stop?: () => void } }
        | undefined
    )?.poll;
    const watch = poll?.(() => {
      if (!card.isConnected) {
        watch?.stop?.();
        return;
      }
      const visible = Boolean((card as HTMLElement).offsetParent);
      if (visible && !shown) {
        void paint();
      }
      shown = visible;
    }, 1200);
    watches.push(watch);
  };

  const onInput = (event: Event) => {
    const input = event.target;
    if (!(input instanceof HTMLTextAreaElement) || !input.matches(INPUT)) {
      return;
    }
    repaint(input, event.isTrusted);
  };
  const onSettingsReady = (event: Event) => {
    mountSettingsCard((event as CustomEvent<Element | null>).detail);
  };
  doc.addEventListener("input", onInput);
  target.addEventListener("pinkie:settings-ready", onSettingsReady);

  // Native installed first, so it wins: a late legacy `Pinkie.composerBang = …`
  // write is ignored instead of throwing (see model-name-util-boot.ts, #432).
  Object.defineProperty(pinkie, "composerBang", {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: false,
  });

  mountSettingsCard(doc.querySelector(`#laolao-user-settings .${S}scroll`));
  void controller.readConfig();

  return {
    bridge,
    controller,
    mountSettingsCard,
    dispose() {
      doc.removeEventListener("input", onInput);
      target.removeEventListener("pinkie:settings-ready", onSettingsReady);
      for (const watch of watches) {
        watch?.stop?.();
      }
    },
  };
}

/** Boot entry: decides at DOMContentLoaded, after every deferred injection has run. */
export function installComposerBang(
  target: ComposerBangTarget = globalThis as unknown as ComposerBangTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", () => void startComposerBang(target), { once: true });
  } else {
    startComposerBang(target);
  }
}
