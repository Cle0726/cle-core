import {
  UPDATE_MANUAL_URL,
  UPDATE_NOTES_MORE,
  UPDATE_STEP_LABELS,
  updateDialogView,
  type UpdateDialogState,
  type UpdateInfo,
  type UpdateRoute,
} from "./update-dialog-view.ts";
/**
 * K6: native update dialog, replacing super-pinkie
 * `ui/injections/laolao-update-dialog.js` (+ `.css`).
 *
 * One card for the whole updater flow (check → download → verify → install →
 * restart, plus "already current", "installed" and error). Texts and flags come
 * from `updateDialogView()`; this file supplies the DOM, focus handling and the
 * updater bridge (`window.pywebview.api` on Windows, the `laolaoUpdate` WebKit
 * message handler on macOS).
 *
 * Native host contract kept as-is (the desktop shells call these by name):
 *   - `window.__pinkieUpdateDialog = {open(info?), showInstalled(info)}`
 *     (app/windows_bridge_scripts.py, Launcher.swift, settings/sidebar menus)
 *   - `window.__pinkieUpdateResult(id, value)` (Launcher.swift replies)
 *   - `window.__pinkieUpdateProgress(event)` (windows_bridge.py, Launcher.swift)
 * Inert when a legacy injection already owns any of them; the legacy script in
 * turn returns early when `__pinkieUpdateDialog` exists, so only one runs.
 * No MutationObserver, no timers besides the per-request native timeout.
 */
import {
  isNewerUpdate,
  isUpdateSupportedMode,
  isValidNumber,
  notesOf,
  resolveUpdateRoute,
} from "./update-dialog.ts";

export const UPDATE_DIALOG_ID = "pinkie-update-v2";
export const UPDATE_ROUTE_KEY = "pinkie-update-route";
const BRIDGE_KEYS = ["__pinkieUpdateDialog", "__pinkieUpdateResult", "__pinkieUpdateProgress"];
/** Set by the macOS launcher when it speaks the request/response updater protocol. */
const MAC_UPDATER_FLAG = "__pinkieMacUpdaterV2";
const PREPARE_TIMEOUT_MS = 31 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 150_000;
// The native macOS response has only a numeric request ID, so do not recycle
// IDs if a new dialog owner is mounted while old native work is still ending.
let nextUpdateRequest = 0;

type UpdaterApi = {
  check_for_updates?: (route?: UpdateRoute) => Promise<unknown>;
  prepare_update?: (route?: UpdateRoute) => Promise<unknown>;
  apply_update?: () => Promise<unknown>;
};

type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (k: string, v: string) => void;
};

export type UpdateDialogTarget = Record<string, unknown> & {
  document?: Document;
  localStorage?: StorageLike;
  pywebview?: { api?: UpdaterApi };
  webkit?: { messageHandlers?: { laolaoUpdate?: { postMessage: (message: unknown) => void } } };
  __pinkieMacUpdaterV2?: unknown;
  setTimeout?: (handler: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
};

export type UpdateDialogBridge = {
  open: (info?: UpdateInfo) => boolean;
  showInstalled: (info?: UpdateInfo) => boolean;
};

export type UpdateDialogBoot = {
  bridge: UpdateDialogBridge;
  /** Test hook: current dialog state. */
  state: () => Readonly<UpdateDialogState>;
  dispose: () => void;
};

const ICON_CLOSE = "M6 6l12 12M18 6L6 18";
const ICON_MORE = "M6 9l6 6 6-6";
const ICON_CHECK = "M5 12.5l4.2 4.2L19 7";
const ICON_SHIELD = "M12 3l7 3v5.5c0 4.4-3 8.2-7 9.5-4-1.3-7-5.1-7-9.5V6l7-3z";
const ICON_GLOBE =
  "M12 3a9 9 0 100 18 9 9 0 000-18zm0 0c2.5 2.4 3.8 5.4 3.8 9s-1.3 6.6-3.8 9m0-18C9.5 5.4 8.2 8.4 8.2 12s1.3 6.6 3.8 9M3.5 9h17M3.5 15h17";
const icon = (path: string): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;

// Static markup only: every dynamic value is written later through textContent.
const MARKUP = `<section class="pinkie-upd" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="pinkie-upd-title" aria-describedby="pinkie-upd-intro">
  <button type="button" class="pinkie-upd__close" aria-label="关闭更新窗口">${icon(ICON_CLOSE)}</button>
  <header class="pinkie-upd__hero">
    <div class="pinkie-upd__headline">
      <div class="pinkie-upd__eyebrow"><span class="pinkie-upd__brand">碧琪</span><span class="pinkie-upd__version"></span></div>
      <h2 id="pinkie-upd-title"></h2><p id="pinkie-upd-intro" class="pinkie-upd__intro"></p>
    </div>
    <div class="pinkie-upd__mascot" aria-hidden="true"><img alt="" draggable="false"></div>
  </header>
  <div class="pinkie-upd__route" role="radiogroup" aria-label="下载线路">
    <span class="pinkie-upd__route-label">${icon(ICON_GLOBE)}下载线路</span>
    <div class="pinkie-upd__segments">
      <button type="button" role="radio" data-route="official">官方线路</button>
      <button type="button" role="radio" data-route="mirror">国内线路</button>
    </div>
  </div>
  <div class="pinkie-upd__panel">
    <ol class="pinkie-upd__steps" aria-label="更新步骤">${UPDATE_STEP_LABELS.map((label) => `<li><i aria-hidden="true"></i><span>${label}</span></li>`).join("")}</ol>
    <div class="pinkie-upd__measure" aria-live="polite"><strong></strong><span></span></div>
    <div class="pinkie-upd__track" role="progressbar" aria-label="更新进度" aria-valuemin="0" aria-valuemax="100"><div></div></div>
    <p class="pinkie-upd__detail"><span></span><span></span></p>
  </div>
  <div class="pinkie-upd__notes" hidden><h3>碧琪的新变化</h3>
    <p class="pinkie-upd__summary"><span></span><button type="button" class="pinkie-upd__more" aria-expanded="false" aria-controls="pinkie-upd-details"><span>${UPDATE_NOTES_MORE}</span>${icon(ICON_MORE)}</button></p>
    <ul id="pinkie-upd-details"></ul></div>
  <p class="pinkie-upd__reassure">${icon(ICON_SHIELD)}<span>安装时会暂时退出，<strong>你的记忆和设置不会丢。</strong></span></p>
  <div class="pinkie-upd__actions"><a class="pinkie-upd__manual" href="${UPDATE_MANUAL_URL}" target="_blank" rel="noopener noreferrer" hidden>手动下载</a><button type="button" class="pinkie-upd__switch" hidden>换国内线路</button><button type="button" class="pinkie-upd__later">稍后再说</button><button type="button" class="pinkie-upd__primary"></button></div>
</section>`;

function readSavedRoute(target: UpdateDialogTarget): unknown {
  try {
    return target.localStorage?.getItem(UPDATE_ROUTE_KEY) ?? null;
  } catch {
    return null;
  }
}

function readTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

function publish(target: UpdateDialogTarget, key: string, value: unknown): void {
  // Writable + configurable on purpose: a late legacy script must never hit a
  // read-only property (the #432 C7 crash).
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** A metadata event or prepare result may use either native notes format. */
function mergeReleaseMetadata(
  previous: UpdateInfo | null,
  response: Record<string, unknown>,
): UpdateInfo {
  const version = typeof response.version === "string" ? response.version : previous?.version;
  const notes = typeof response.notes === "string" ? response.notes : undefined;
  const summary = typeof response.summary === "string" ? response.summary : undefined;
  const details = Array.isArray(response.details) ? response.details : undefined;
  // A version-only result keeps notes for that release, not for a previous one.
  const inherit =
    version === previous?.version &&
    notes === undefined &&
    summary === undefined &&
    details === undefined;
  const metadata = { ...response };
  delete metadata.stage;
  return {
    ...previous,
    ...metadata,
    version,
    currentVersion:
      typeof response.currentVersion === "string"
        ? response.currentVersion
        : previous?.currentVersion,
    manualUrl:
      typeof response.manualUrl === "string"
        ? response.manualUrl
        : version === previous?.version
          ? previous?.manualUrl
          : undefined,
    notes: inherit ? previous?.notes : notes,
    summary: inherit ? previous?.summary : summary,
    details: inherit ? previous?.details : details,
  };
}

/** Installs the dialog bridge. Returns null without a document or when legacy owns it. */
export function installUpdateDialog(
  target: UpdateDialogTarget = globalThis as unknown as UpdateDialogTarget,
): UpdateDialogBoot | null {
  const doc = target.document;
  if (!doc || BRIDGE_KEYS.some((key) => Object.hasOwn(target, key))) {
    return null;
  }
  const setTimer =
    target.setTimeout ?? ((handler: () => void, ms: number) => setTimeout(handler, ms));
  const clearTimer = target.clearTimeout ?? ((id: unknown) => clearTimeout(id as never));

  const state: UpdateDialogState = {
    stage: "check",
    info: null,
    progress: null,
    busy: false,
    route: resolveUpdateRoute(readSavedRoute(target), readTimeZone()),
    notesOpen: false,
    errorAt: 0,
    errorMessage: "",
  };
  let opener: Element | null = null;
  let ownedBackdrop: HTMLElement | null = null;
  let preparing = false;
  let disposed = false;

  // macOS: request/response over the WebKit message handler, answered by
  // window.__pinkieUpdateResult(id, value).
  const pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (reason: Error) => void;
      timer: unknown;
    }
  >();
  const macRequest = (action: string, route?: UpdateRoute): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++nextUpdateRequest;
      const timer = setTimer(
        () => {
          pending.delete(id);
          reject(new Error("update timed out"));
        },
        action === "prepare" ? PREPARE_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
      );
      pending.set(id, { resolve, reject, timer });
      try {
        target.webkit?.messageHandlers?.laolaoUpdate?.postMessage({ action, request: id, route });
      } catch (error) {
        clearTimer(timer);
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  const macApi: Required<UpdaterApi> = {
    check_for_updates: (route) => macRequest("check", route),
    prepare_update: (route) => macRequest("prepare", route),
    apply_update: () => macRequest("apply"),
  };
  const api = (): UpdaterApi | null =>
    target.pywebview?.api ||
    (target[MAC_UPDATER_FLAG] && target.webkit?.messageHandlers?.laolaoUpdate ? macApi : null);
  const supported = (): boolean => {
    const bridge = api();
    return (
      isUpdateSupportedMode(doc.documentElement.dataset.laolaoMode) &&
      typeof bridge?.check_for_updates === "function" &&
      typeof bridge?.prepare_update === "function" &&
      typeof bridge?.apply_update === "function"
    );
  };

  const ownsBridge = (): boolean =>
    !disposed &&
    target[BRIDGE_KEYS[0]] === bridge &&
    target[BRIDGE_KEYS[1]] === onResult &&
    target[BRIDGE_KEYS[2]] === onProgress;
  const node = (): HTMLElement | null =>
    ownedBackdrop?.isConnected && doc.getElementById(UPDATE_DIALOG_ID) === ownedBackdrop
      ? ownedBackdrop
      : null;
  const close = (): void => {
    if (!ownsBridge() || state.stage === "install") {
      return;
    }
    const modal = node();
    if (!modal) {
      return;
    }
    modal.remove();
    (opener as HTMLElement | null)?.focus?.();
  };

  const paint = (): void => {
    if (!ownsBridge()) {
      return;
    }
    const root = node();
    if (!root) {
      return;
    }
    const view = updateDialogView(state);
    const q = <T extends Element = HTMLElement>(selector: string): T =>
      root.querySelector(selector) as T;
    root.dataset.stage = view.stage;
    q("#pinkie-upd-title").textContent = view.title;
    q("#pinkie-upd-intro").textContent = view.intro;
    q(".pinkie-upd__version").textContent = view.version;
    q(".pinkie-upd__panel").hidden = view.panelHidden;
    q(".pinkie-upd__reassure").hidden = view.reassureHidden;
    const img = q<HTMLImageElement>(".pinkie-upd__mascot img");
    if (img.getAttribute("src") !== view.sticker) {
      img.setAttribute("src", view.sticker);
    }
    root.querySelectorAll(".pinkie-upd__steps li").forEach((el, i) => {
      const step = view.steps[i];
      el.classList.toggle("done", Boolean(step?.done));
      el.classList.toggle("current", Boolean(step?.current));
      el.classList.toggle("failed", Boolean(step?.failed));
    });
    q(".pinkie-upd__measure strong").textContent = view.amount;
    q(".pinkie-upd__measure span").textContent = view.percent;
    const track = q(".pinkie-upd__track");
    track.classList.toggle("is-indeterminate", view.trackIndeterminate);
    track.classList.toggle("is-complete", view.trackComplete);
    track.setAttribute("aria-valuetext", view.amount);
    if (view.value === null) {
      track.removeAttribute("aria-valuenow");
    } else {
      track.setAttribute("aria-valuenow", String(Math.round(view.value)));
    }
    (track.firstElementChild as HTMLElement).style.width = view.barWidth;
    const detail = root.querySelectorAll(".pinkie-upd__detail span");
    detail[0].textContent = view.left;
    detail[1].textContent = view.right;

    const notesRoot = q(".pinkie-upd__notes");
    notesRoot.hidden = view.notesHidden;
    notesRoot.classList.toggle("is-open", view.notesOpen);
    const summaryRoot = q(".pinkie-upd__summary");
    summaryRoot.hidden = view.summaryHidden;
    (summaryRoot.firstElementChild as HTMLElement).textContent = view.summary;
    const more = q(".pinkie-upd__more");
    more.hidden = view.moreHidden;
    more.setAttribute("aria-expanded", String(view.notesOpen));
    (more.firstElementChild as HTMLElement).textContent = view.moreLabel;
    const list = q(".pinkie-upd__notes ul");
    list.hidden = view.detailsHidden;
    list.replaceChildren(
      ...view.details.map((note) => {
        const li = doc.createElement("li");
        li.innerHTML = icon(ICON_CHECK);
        const text = doc.createElement("span");
        text.textContent = note;
        li.append(text);
        return li;
      }),
    );

    q(".pinkie-upd__route").hidden = view.routeHidden;
    root.querySelectorAll<HTMLButtonElement>(".pinkie-upd__route button").forEach((button) => {
      const on = button.dataset.route === view.route;
      button.setAttribute("aria-checked", String(on));
      button.classList.toggle("on", on);
      button.tabIndex = on ? 0 : -1;
    });
    const manual = q<HTMLAnchorElement>(".pinkie-upd__manual");
    manual.href = view.manualHref;
    manual.hidden = view.manualHidden;
    q(".pinkie-upd__switch").hidden = view.switchHidden;
    const action = q<HTMLButtonElement>(".pinkie-upd__primary");
    action.textContent = view.primaryLabel;
    action.disabled = view.primaryDisabled;
    q(".pinkie-upd__later").hidden = view.laterHidden;
    q<HTMLButtonElement>(".pinkie-upd__close").disabled = view.closeDisabled;
  };

  const check = async (): Promise<void> => {
    if (!ownsBridge() || state.busy || state.stage === "install") {
      return;
    }
    Object.assign(state, { busy: true, stage: "check", progress: null, errorMessage: "" });
    const root = node();
    const routeControl = doc.activeElement?.closest<HTMLElement>(
      ".pinkie-upd__route, .pinkie-upd__switch",
    );
    // The check hides route controls. Keep their focus in the dialog before repainting.
    if (routeControl && !routeControl.hidden && root?.contains(routeControl)) {
      root.querySelector<HTMLElement>(".pinkie-upd")?.focus({ preventScroll: true });
    }
    paint();
    try {
      const info = (await api()?.check_for_updates?.(state.route)) as
        | (UpdateInfo & { temporaryError?: unknown; supported?: unknown; message?: unknown })
        | null
        | undefined;
      if (!ownsBridge()) {
        return;
      }
      state.notesOpen = false;
      if (info?.temporaryError || info?.supported === false) {
        Object.assign(state, {
          errorAt: 0,
          errorMessage: typeof info.message === "string" ? info.message : "",
          stage: "error",
        });
      } else if (info?.available && isNewerUpdate(info.version, info.currentVersion)) {
        Object.assign(state, { info, stage: info.ready ? "ready" : "available" });
      } else {
        Object.assign(state, { info: null, stage: "current" });
      }
    } catch {
      Object.assign(state, { errorAt: 0, stage: "error" });
    } finally {
      state.busy = false;
      paint();
    }
  };

  const download = async (): Promise<void> => {
    if (!ownsBridge() || state.busy || state.stage === "install") {
      return;
    }
    preparing = true;
    Object.assign(state, { busy: true, stage: "download", progress: null, errorMessage: "" });
    paint();
    try {
      const result = (await api()?.prepare_update?.(state.route)) as
        | (UpdateInfo & { message?: unknown })
        | null
        | undefined;
      if (!ownsBridge()) {
        return;
      }
      if (result?.ready) {
        const release = mergeReleaseMetadata(state.info, result);
        if (isNewerUpdate(release.version, release.currentVersion)) {
          const info = { ...release, ready: true };
          Object.assign(state, { info, stage: "ready" });
          // The background owner supplies the window badge and deduplicates
          // notices. Resolve it at completion (it may have loaded meanwhile).
          try {
            const updates = (
              target.Pinkie as { updates?: { ready?: (offer: UpdateInfo) => void } } | undefined
            )?.updates;
            updates?.ready?.(info);
          } catch {
            // A notice failure cannot undo successful verification.
          }
        } else {
          Object.assign(state, { info: null, stage: "current" });
        }
      } else {
        Object.assign(state, {
          errorAt: 1,
          errorMessage: typeof result?.message === "string" ? result.message : "",
          stage: "error",
        });
      }
    } catch {
      Object.assign(state, { errorAt: 1, stage: "error" });
    } finally {
      preparing = false;
      state.busy = false;
      if (!disposed && target[BRIDGE_KEYS[0]] === bridge) {
        paint();
      }
    }
  };

  const install = async (): Promise<void> => {
    if (
      !ownsBridge() ||
      !node() ||
      state.busy ||
      !(state.stage === "ready" || (state.stage === "error" && state.errorAt === 3)) ||
      state.info?.ready !== true ||
      !isNewerUpdate(state.info.version, state.info.currentVersion)
    ) {
      return;
    }
    Object.assign(state, { busy: true, stage: "install", errorMessage: "" });
    paint();
    try {
      const result = (await api()?.apply_update?.()) as
        | { started?: unknown; message?: unknown }
        | null
        | undefined;
      if (!ownsBridge()) {
        return;
      }
      if (!result?.started) {
        Object.assign(state, {
          errorAt: 3,
          errorMessage: typeof result?.message === "string" ? result.message : "",
          stage: "error",
        });
      }
    } catch {
      Object.assign(state, { errorAt: 3, stage: "error" });
    } finally {
      state.busy = false;
      paint();
    }
  };

  const primary = (event: Event): void => {
    if (!ownsBridge() || !node()?.contains(event.currentTarget as Node)) {
      return;
    }
    if (state.stage === "available") {
      void download();
    } else if (state.stage === "ready") {
      void install();
    } else if (state.stage === "error") {
      void (state.errorAt === 0 ? check() : state.errorAt === 3 ? install() : download());
    } else if (state.stage !== "install") {
      close();
    }
  };

  // 换线路：记住选择；还没开始下载时重新检查一次（两条线路看到的版本信息来自不同地方）。
  const chooseRoute = (route: string | undefined): void => {
    if (
      !ownsBridge() ||
      state.busy ||
      !["available", "error", "current"].includes(state.stage) ||
      (route !== "mirror" && route !== "official")
    ) {
      return;
    }
    const changed = state.route !== route;
    state.route = route;
    try {
      target.localStorage?.setItem(UPDATE_ROUTE_KEY, route);
    } catch {
      // Storage can be unavailable (private mode); the choice still applies now.
    }
    if (state.stage === "error" && state.errorAt === 1) {
      void download();
    } else if (changed || state.stage === "error") {
      void check();
    } else {
      paint();
    }
  };

  const mount = (): HTMLElement | null => {
    const existing = node();
    if (existing) {
      return existing;
    }
    if (doc.getElementById(UPDATE_DIALOG_ID)) {
      return null;
    }
    opener = doc.activeElement;
    const backdrop = doc.createElement("div");
    backdrop.id = UPDATE_DIALOG_ID;
    ownedBackdrop = backdrop;
    backdrop.innerHTML = MARKUP;
    const panel = backdrop.querySelector(".pinkie-upd") as HTMLElement;
    const img = backdrop.querySelector(".pinkie-upd__mascot img") as HTMLImageElement;
    img.addEventListener("error", () => {
      img.closest(".pinkie-upd__mascot")?.classList.add("is-missing");
    });
    const whenMounted = (action: () => void) => () => {
      if (ownsBridge() && node() === backdrop) {
        action();
      }
    };
    backdrop.querySelector(".pinkie-upd__close")?.addEventListener("click", whenMounted(close));
    backdrop.querySelector(".pinkie-upd__later")?.addEventListener("click", whenMounted(close));
    backdrop.querySelector(".pinkie-upd__primary")?.addEventListener("click", primary);
    backdrop.querySelector(".pinkie-upd__more")?.addEventListener(
      "click",
      whenMounted(() => {
        state.notesOpen = !state.notesOpen;
        paint();
      }),
    );
    backdrop.querySelector(".pinkie-upd__switch")?.addEventListener(
      "click",
      whenMounted(() => chooseRoute("mirror")),
    );
    const routes = backdrop.querySelectorAll<HTMLButtonElement>(".pinkie-upd__segments button");
    routes.forEach((button, index) => {
      button.addEventListener(
        "click",
        whenMounted(() => chooseRoute(button.dataset.route)),
      );
      button.addEventListener("keydown", (event) => {
        if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
          return;
        }
        const previous = event.key === "ArrowLeft" || event.key === "ArrowUp";
        if (!previous && event.key !== "ArrowRight" && event.key !== "ArrowDown") {
          return;
        }
        // Choosing a route can start a request. Arrow keys only move focus; Enter/Space confirm.
        event.preventDefault();
        routes[(index + (previous ? -1 : 1) + routes.length) % routes.length].focus();
      });
    });
    backdrop.addEventListener("keydown", (event) => {
      if (!ownsBridge() || node() !== backdrop) {
        return;
      }
      if (event.key === "Escape" && state.stage !== "install") {
        event.preventDefault();
        close();
      }
      if (event.key !== "Tab") {
        return;
      }
      const controls = [
        ...backdrop.querySelectorAll<HTMLElement>(
          "button:not(:disabled):not([hidden]),a:not([hidden])",
        ),
      ].filter((el) => el.offsetParent !== null);
      if (!controls.length) {
        return;
      }
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (doc.activeElement === panel || doc.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    doc.body.append(backdrop);
    // 焦点先放在对话框本身：读屏会读标题，键盘 Tab 一下就到按钮，也不会一打开就在关闭键上画一圈焦点框。
    panel.focus({ preventScroll: true });
    return backdrop;
  };

  const onResult = (id: unknown, value: unknown): void => {
    const request = pending.get(id as number);
    if (!request) {
      return;
    }
    pending.delete(id as number);
    clearTimer(request.timer);
    request.resolve(value);
  };

  const onProgress = (event: unknown): void => {
    if (!ownsBridge() || !preparing || !event || typeof event !== "object") {
      return;
    }
    const e = event as Record<string, unknown>;
    if (e.stage === "metadata") {
      state.info = mergeReleaseMetadata(state.info, e);
    } else if (
      e.stage === "download" &&
      state.stage === "download" &&
      isValidNumber(e.downloaded)
    ) {
      state.stage = "download";
      state.progress = e;
    } else if (e.stage === "verify") {
      state.stage = "verify";
    } else {
      return;
    }
    paint();
  };

  const bridge: UpdateDialogBridge = {
    open(info) {
      if (!ownsBridge() || !supported()) {
        return false;
      }
      if (!mount()) {
        return false;
      }
      if (state.busy || state.stage === "install") {
        paint();
        return true;
      }
      if (info?.available && isNewerUpdate(info.version, info.currentVersion)) {
        Object.assign(state, { info, stage: info.ready ? "ready" : "available", notesOpen: false });
        paint();
      } else if (
        state.stage === "ready" &&
        isNewerUpdate(state.info?.version, info?.currentVersion)
      ) {
        paint();
      } else {
        void check();
      }
      return true;
    },
    // Windows 更新装好后第一次打开：同一张卡，告诉用户这次碧琪变了什么。
    showInstalled(info) {
      if (!ownsBridge() || !supported() || state.busy || state.stage === "install") {
        return false;
      }
      const { summary, details } = notesOf(info);
      if (!summary && !details.length) {
        return false;
      }
      if (!mount()) {
        return false;
      }
      Object.assign(state, { info, stage: "installed", notesOpen: false });
      paint();
      return true;
    },
  };

  publish(target, "__pinkieUpdateResult", onResult);
  publish(target, "__pinkieUpdateProgress", onProgress);
  publish(target, "__pinkieUpdateDialog", bridge);

  return {
    bridge,
    state: () => state,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const request of pending.values()) {
        clearTimer(request.timer);
        request.reject(new Error("update dialog disposed"));
      }
      pending.clear();
      ownedBackdrop?.remove();
      const exports = [bridge, onResult, onProgress];
      BRIDGE_KEYS.forEach((key, index) => {
        if (target[key] === exports[index]) {
          delete target[key];
        }
      });
    },
  };
}
