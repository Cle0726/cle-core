/**
 * K6-18 feedback boot: native replacement for super-pinkie `ui/injections/laolao-feedback.js`
 * (帮碧琪变好).
 *
 * Hosts the pure helpers in `feedback-panel.ts`: the settings card (switch, local queue count,
 * 「看看会上传什么」 preview dialog, 「删除本机还没上传的记录」) and the one-time first-launch
 * question, shown only on release builds that have never asked (`pinkie.feedback.*` on the
 * gateway). Behaviour and copy match the injection line for line.
 *
 * Inert when the legacy injection is loaded: the decision waits for DOMContentLoaded, by which
 * time every deferred injection has run, and backs off if it owns `__pinkieFeedback`. Reads the
 * sidebar's `__laolaoSidebar.gwRequest`; adds no `window.__*`, no MutationObserver (the card
 * refreshes through `Pinkie.domWatch.poll`, like the injection).
 *
 * Source: ui/injections/laolao-feedback.js
 */
import { putPageIcon } from "../../lib/icons-page-tools.ts";
import {
  clearSuccessText,
  feedbackCardText,
  isDocked,
  previewPayload,
  toggleParams,
  toggleSuccessText,
  type FeedbackStatus,
} from "./feedback-panel.ts";

const S = "pinkie-user-settings__";
// Legacy globals this boot only reads (never adds).
const LEGACY_OWNER = "__pinkieFeedback";
const LEGACY_SIDEBAR = "__laolaoSidebar";
const OFFLINE = "暂时没有连上碧琪，稍后再试。";
const RETRY_MS = 500;
const RETRY_LIMIT = 40;
// One boot per window, shared by every copy of this module. Pinkie's index.html loads the entry
// as assets/index-*.js?v=…, while lazy chunks import ./index-*.js bare, so main.ts can evaluate
// twice; Symbol.for keeps the second startFeedback from asking the first-launch question again.
const BOOT_KEY = Symbol.for("cle-core.feedback.boot");
const ONBOARDING_ID = "pinkie-feedback-onboarding";

type Rpc = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>;
export type FeedbackStatusReply = FeedbackStatus & { ok?: boolean; asked?: boolean };

/** The globals this boot reads; `window` in production, a stub in tests. */
export interface FeedbackTarget {
  document: Document;
  location?: { search?: string };
  setTimeout?: (callback: () => void, ms: number) => unknown;
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener): void;
  [key: string]: unknown;
}

export interface FeedbackBoot {
  mount(root: Element | null | undefined): HTMLElement | null;
  refresh(): Promise<FeedbackStatusReply | null>;
  openPreview(): Promise<void>;
  clearPending(): Promise<void>;
  checkOnboarding(): Promise<boolean>;
  showOnboardingModal(): HTMLElement | null;
  closeModal(): void;
  dispose(): void;
}

const messageOf = (error: unknown): string =>
  String((error as { message?: unknown } | null)?.message || "");

// WebKit can report IME composition solely through keyCode 229.
// oxlint-disable-next-line unicorn/prefer-keyboard-event-key
const composing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

const slot = (target: FeedbackTarget) =>
  target as unknown as Record<symbol, FeedbackBoot | undefined>;

/**
 * Installs now. Returns null when the legacy injection already owns `__pinkieFeedback`, and the
 * running boot when this window already has one.
 */
export function startFeedback(target: FeedbackTarget): FeedbackBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, LEGACY_OWNER)) {
    return null;
  }
  const running = slot(target)[BOOT_KEY];
  if (running) {
    return running;
  }
  const rpc = () => (target[LEGACY_SIDEBAR] as { gwRequest?: Rpc } | undefined)?.gwRequest;
  const request = (method: string, params: Record<string, unknown> = {}, timeoutMs = 12_000) => {
    const fn = rpc();
    return typeof fn === "function"
      ? fn(method, params, timeoutMs)
      : Promise.reject(new Error(OFFLINE));
  };
  const later = (callback: () => void, ms: number) =>
    (target.setTimeout ?? ((fn: () => void, wait: number) => setTimeout(fn, wait)))(callback, ms);
  const node = (
    tag: string,
    className: string | null,
    text?: string | null,
    parent?: Element | null,
  ): HTMLElement => {
    const el = doc.createElement(tag);
    if (className) {
      el.className = className;
    }
    if (text !== null && text !== undefined) {
      el.textContent = text;
    }
    parent?.append(el);
    return el;
  };
  const docked = () =>
    isDocked(
      target.location?.search ?? "",
      doc.documentElement?.getAttribute("data-laolao-workspace-dock"),
    );

  let card: HTMLElement | null = null;
  let hint: HTMLElement | null = null;
  let toggleTitle: HTMLElement | null = null;
  let toggleHint: HTMLElement | null = null;
  let toggleBtn: HTMLButtonElement | null = null;
  let countText: HTMLElement | null = null;
  let uploadText: HTMLElement | null = null;
  let previewBtn: HTMLButtonElement | null = null;
  let previewId = 0;
  let clearBtn: HTMLButtonElement | null = null;
  let statusLine: HTMLElement | null = null;
  let lastStatus: FeedbackStatusReply | null = null;
  let busy = false;
  let onboardingShown = false;
  let onboardingPromise: Promise<boolean> | null = null;
  let activeModal: HTMLElement | null = null;
  let disposed = false;
  let wasSettingsVisible = false;

  const setStatus = (text: string, state: string) => {
    if (statusLine) {
      statusLine.textContent = text;
      statusLine.dataset.state = state;
    }
  };

  function closeModal(): void {
    previewId += 1;
    const modal = activeModal;
    activeModal = null;
    modal?.remove();
  }

  function renderCard(data: FeedbackStatusReply | null | undefined): void {
    if (!card || !data) {
      return;
    }
    lastStatus = data;
    const text = feedbackCardText(data, busy);
    hint!.textContent = text.hint;
    toggleTitle!.textContent = text.toggleTitle;
    toggleHint!.textContent = text.toggleHint;
    toggleBtn!.setAttribute("aria-checked", text.active ? "true" : "false");
    toggleBtn!.disabled = busy;
    countText!.textContent = text.count;
    uploadText!.textContent = text.upload;
    clearBtn!.disabled = text.clearDisabled;
    if (text.status) {
      setStatus(text.status, "");
    }
  }

  async function refresh(): Promise<FeedbackStatusReply | null> {
    if (!card || typeof rpc() !== "function") {
      return null;
    }
    try {
      const data = (await request("pinkie.feedback.status", {}, 8000)) as FeedbackStatusReply;
      if (data?.ok) {
        renderCard(data);
      }
      return data;
    } catch {
      return null;
    }
  }

  async function toggleSwitch(): Promise<void> {
    if (busy) {
      return;
    }
    const current = lastStatus || (await refresh());
    if (!current) {
      setStatus("暂时没有连上碧琪，请稍后再试。", "error");
      return;
    }
    busy = true;
    toggleBtn!.disabled = true;
    setStatus("正在保存…", "busy");
    try {
      const updated = (await request(
        "pinkie.feedback.setPrefs",
        toggleParams(current),
        8000,
      )) as FeedbackStatusReply;
      renderCard(updated);
      setStatus(toggleSuccessText(updated), "success");
    } catch (error) {
      setStatus(messageOf(error) || "保存失败，请重试。", "error");
    } finally {
      busy = false;
      if (lastStatus) {
        renderCard(lastStatus);
      }
    }
  }

  async function openPreview(): Promise<void> {
    closeModal();
    const opener = previewBtn;
    const start = doc.activeElement;
    const id = ++previewId;
    const stale = () =>
      disposed ||
      id !== previewId ||
      activeModal !== null ||
      opener?.isConnected === false ||
      Boolean(opener?.closest("[hidden]"));
    let payload: Parameters<typeof previewPayload>[0];
    try {
      payload = (await request("pinkie.feedback.preview", {}, 8000)) as typeof payload;
    } catch (error) {
      if (!stale()) {
        setStatus(messageOf(error) || "暂时读不到待传记录。", "error");
      }
      return;
    }
    if (stale() || doc.activeElement !== start) {
      return;
    }
    const { summary, shown } = previewPayload(payload);

    const backdrop = node("div", "pinkie-feedback-modal-backdrop");
    const dialog = node(
      "section",
      "pinkie-feedback-modal pinkie-feedback-modal--wide",
      null,
      backdrop,
    );
    dialog.tabIndex = -1;
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "pinkie-feedback-preview-title");

    const head = node("div", "pinkie-feedback-modal__head", null, dialog);
    const title = node("h3", "pinkie-feedback-modal__title", "看看会上传什么", head);
    title.id = "pinkie-feedback-preview-title";
    const closeBtn = node("button", "pinkie-feedback-modal__close", "×", head) as HTMLButtonElement;
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭预览");

    node("p", "pinkie-feedback-modal__copy", summary, dialog);
    node(
      "p",
      "pinkie-feedback-modal__note",
      "正式版上传前会在本机用作者公钥加密，仓库里看到的只是密文；里面不包含聊天原文、文件内容、路径用户名或密钥。",
      dialog,
    );
    const pre = node("pre", "pinkie-feedback-modal__pre", JSON.stringify(shown, null, 2), dialog);
    pre.tabIndex = 0;

    const footer = node("div", "pinkie-feedback-modal__footer", null, dialog);
    const okBtn = node(
      "button",
      "pinkie-feedback-modal__btn",
      "知道了",
      footer,
    ) as HTMLButtonElement;
    okBtn.type = "button";
    const dismiss = () => {
      if (activeModal !== backdrop) {
        return;
      }
      const restore = doc.activeElement === doc.body || backdrop.contains(doc.activeElement);
      closeModal();
      if (restore && opener?.isConnected && opener === previewBtn) {
        opener.focus();
      }
    };
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop || event.target === closeBtn || event.target === okBtn) {
        dismiss();
      }
    });
    backdrop.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || composing(event)) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        return;
      }
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      event.preventDefault();
      const order = event.shiftKey ? [okBtn, pre, closeBtn] : [closeBtn, pre, okBtn];
      const index = order.findIndex((element) => element === event.target);
      order[(index + 1) % order.length].focus();
    });

    doc.body.append(backdrop);
    activeModal = backdrop;
    okBtn.focus();
  }

  async function clearPending(): Promise<void> {
    if (busy) {
      return;
    }
    busy = true;
    clearBtn!.disabled = true;
    setStatus("正在删除本机待传记录…", "busy");
    try {
      const result = (await request("pinkie.feedback.clear", {}, 8000)) as {
        status?: FeedbackStatusReply;
        cleared?: number;
      } | null;
      if (result?.status) {
        renderCard(result.status);
      }
      setStatus(clearSuccessText(result?.cleared), "success");
    } catch (error) {
      setStatus(messageOf(error) || "删除失败，请重试。", "error");
    } finally {
      busy = false;
      if (lastStatus) {
        renderCard(lastStatus);
      }
    }
  }

  function mount(root: Element | null | undefined): HTMLElement | null {
    if (!root || root.querySelector("#pinkie-feedback-card")) {
      return card;
    }
    const section = node("section", `${S}card`);
    section.id = "pinkie-feedback-card";

    const header = node("header", `${S}card-header`, null, section);
    const icon = node("span", `${S}icon`, "", header);
    putPageIcon(icon, "feedback");
    icon.setAttribute("aria-hidden", "true");
    node("h3", `${S}card-title`, "帮碧琪变好", header);

    hint = node("p", `${S}card-hint`, "读取中…", section);

    const toggleRow = node("div", `${S}row`, null, section);
    const toggleCopy = node("div", `${S}row-copy`, null, toggleRow);
    toggleTitle = node("span", `${S}row-title`, "改进摘要上报", toggleCopy);
    toggleHint = node("span", `${S}hint`, "默认关闭", toggleCopy);
    const toggleControl = node("div", `${S}row-control`, null, toggleRow);
    toggleBtn = node("button", `${S}switch`, null, toggleControl) as HTMLButtonElement;
    toggleBtn.type = "button";
    toggleBtn.setAttribute("role", "switch");
    toggleBtn.setAttribute("aria-checked", "false");
    toggleBtn.setAttribute("aria-label", "帮碧琪变好开关");
    node("span", `${S}switch-knob`, null, toggleBtn);
    toggleBtn.addEventListener("click", () => void toggleSwitch());

    const dataRow = node("div", `${S}row`, null, section);
    const dataCopy = node("div", `${S}row-copy`, null, dataRow);
    node("span", `${S}row-title`, "本机待传记录", dataCopy);
    const meta = node("div", "pinkie-feedback-card__meta", null, dataCopy);
    countText = node("span", "", "读取中…", meta);
    uploadText = node("span", "", "", meta);

    const dataActions = node("div", `${S}row-control ${S}actions`, null, dataRow);
    previewBtn = node("button", `${S}button`, "看看会上传什么", dataActions) as HTMLButtonElement;
    previewBtn.type = "button";
    previewBtn.addEventListener("click", () => void openPreview());

    clearBtn = node(
      "button",
      `${S}text-button`,
      "删除本机还没上传的记录",
      dataActions,
    ) as HTMLButtonElement;
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => void clearPending());

    statusLine = node("p", `${S}status`, "", section);
    statusLine.setAttribute("aria-live", "polite");

    const footer = root.querySelector(`.${S}footer`);
    if (footer) {
      footer.before(section);
    } else {
      root.append(section);
    }
    card = section;
    void refresh();
    return card;
  }

  function showOnboardingModal(): HTMLElement | null {
    // The page-level check also covers a stray copy painted by anything else (legacy included).
    if (onboardingShown || activeModal || doc.getElementById(ONBOARDING_ID)) {
      return null;
    }
    onboardingShown = true;
    closeModal();

    const backdrop = node("div", "pinkie-feedback-modal-backdrop");
    backdrop.id = ONBOARDING_ID;
    const dialog = node("section", "pinkie-feedback-modal", null, backdrop);
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "pinkie-feedback-ask-title");

    const head = node("div", "pinkie-feedback-modal__head", null, dialog);
    const title = node("h2", "pinkie-feedback-modal__title", "愿意帮碧琪变好吗？", head);
    title.id = "pinkie-feedback-ask-title";
    const closeBtn = node("button", "pinkie-feedback-modal__close", "×", head) as HTMLButtonElement;
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "暂不开启并关闭");

    node(
      "p",
      "pinkie-feedback-modal__copy",
      "只上传使用情况的摘要，不上传聊天内容。开启后，只会在本地脱敏并加密后发送你常用的模式、任务类型、用到的工具、是否成功，以及你纠正过的问题分类。",
      dialog,
    );
    node(
      "p",
      "pinkie-feedback-modal__note",
      "绝不上传聊天原文、文件内容、文件路径里的用户名、网址参数、称呼或密钥。之后随时可以在「设置 → 帮碧琪变好」里开关、查看待传内容或删除记录。",
      dialog,
    );

    const actions = node("div", "pinkie-feedback-modal__equal-actions", null, dialog);
    const declineBtn = node(
      "button",
      "pinkie-feedback-modal__equal-btn",
      "暂不开启",
      actions,
    ) as HTMLButtonElement;
    declineBtn.type = "button";
    declineBtn.dataset.choice = "decline";
    const acceptBtn = node(
      "button",
      "pinkie-feedback-modal__equal-btn",
      "愿意帮忙",
      actions,
    ) as HTMLButtonElement;
    acceptBtn.type = "button";
    acceptBtn.dataset.choice = "accept";

    const choose = async (consent: boolean) => {
      declineBtn.disabled = true;
      acceptBtn.disabled = true;
      closeBtn.disabled = true;
      try {
        const updated = (await request(
          "pinkie.feedback.setPrefs",
          { consent, asked: true },
          8000,
        )) as FeedbackStatusReply;
        if (updated?.ok) {
          renderCard(updated);
        }
      } catch {
        // Same as the injection: the question just closes; it is asked again next launch.
      }
      closeModal();
    };

    declineBtn.addEventListener("click", () => void choose(false));
    acceptBtn.addEventListener("click", () => void choose(true));
    closeBtn.addEventListener("click", () => void choose(false));
    backdrop.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        void choose(false);
      }
      if (
        event.key !== "Tab" ||
        event.defaultPrevented ||
        composing(event) ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const [edge, destination] = event.shiftKey ? [closeBtn, acceptBtn] : [acceptBtn, closeBtn];
      if (event.target === edge) {
        event.preventDefault();
        destination.focus();
      }
    });

    doc.body.append(backdrop);
    activeModal = backdrop;
    declineBtn.focus();
    return backdrop;
  }

  function checkOnboarding(): Promise<boolean> {
    if (onboardingShown || docked()) {
      return Promise.resolve(false);
    }
    if (onboardingPromise) {
      return onboardingPromise;
    }
    onboardingPromise = (async () => {
      if (typeof rpc() !== "function") {
        return false;
      }
      try {
        const data = (await request("pinkie.feedback.status", {}, 8000)) as FeedbackStatusReply;
        if (!data?.ok) {
          return false;
        }
        if (card) {
          renderCard(data);
        }
        // 仅正式版且从未询问过时问一次；开发版不弹窗。
        if (data.isRelease === true && data.asked === false) {
          showOnboardingModal();
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        onboardingPromise = null;
      }
    })();
    return onboardingPromise;
  }

  function waitAndPromptOnboarding(attempt = 0): void {
    if (disposed || onboardingShown || docked()) {
      return;
    }
    if (doc.getElementById("laolao-splash") || typeof rpc() !== "function") {
      if (attempt < RETRY_LIMIT) {
        later(() => waitAndPromptOnboarding(attempt + 1), RETRY_MS);
      }
      return;
    }
    void checkOnboarding();
  }

  function syncWhenSettingsOpens(): void {
    const settingsRoot = card?.closest("#laolao-user-settings") as HTMLElement | null | undefined;
    const visible = Boolean(settingsRoot && settingsRoot.hidden === false);
    if (visible && !wasSettingsVisible) {
      void refresh();
    }
    wasSettingsVisible = visible;
  }

  const onSettingsReady = (event: Event) => {
    mount((event as CustomEvent<Element | null>).detail);
  };
  const onSplashCleared = () => waitAndPromptOnboarding(0);
  target.addEventListener("pinkie:settings-ready", onSettingsReady);
  target.addEventListener("laolao:splash-cleared", onSplashCleared, { once: true });

  const scroll = doc.querySelector(`#laolao-user-settings .${S}scroll`);
  if (scroll) {
    mount(scroll);
  }
  waitAndPromptOnboarding(0);
  const poll = (
    (target.Pinkie as Record<string, unknown> | undefined)?.domWatch as
      | { poll?: (fn: () => void, ms: number) => { stop?: () => void } }
      | undefined
  )?.poll;
  const watch = poll?.(syncWhenSettingsOpens, 1200);

  const boot: FeedbackBoot = {
    mount,
    refresh,
    openPreview,
    clearPending,
    checkOnboarding,
    showOnboardingModal,
    closeModal,
    dispose() {
      disposed = true;
      target.removeEventListener("pinkie:settings-ready", onSettingsReady);
      target.removeEventListener("laolao:splash-cleared", onSplashCleared);
      watch?.stop?.();
      closeModal();
      card?.remove();
      card = null;
      if (slot(target)[BOOT_KEY] === boot) {
        delete slot(target)[BOOT_KEY];
      }
    },
  };
  slot(target)[BOOT_KEY] = boot;
  return boot;
}

/**
 * Boot entry: decides at DOMContentLoaded, after every deferred injection has run.
 *
 * The entry module runs with `readyState` already `interactive`: in Pinkie's index.html it sits
 * at the head fragment's native-assets slot, before `laolao-feedback.js` (defer), so the legacy
 * owner global is not set yet. Only a fully loaded document (`complete`) is decided right away.
 */
export function installFeedback(
  target: FeedbackTarget = globalThis as unknown as FeedbackTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startFeedback(target);
    return;
  }
  doc.addEventListener("DOMContentLoaded", () => void startFeedback(target), { once: true });
}
