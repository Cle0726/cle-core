import type { UpdateDialogState, UpdateInfo, UpdateRoute } from "./update-dialog-view.ts";

export const UPDATE_READY_NOTICE_KEY = "pinkie-update-ready-notified-v1";
export const UPDATE_READY_TOAST_ID = "pinkie-update-ready";
const UPDATE_BUTTON = '#pinkie-native-window-controls [data-act="update"]';
const INITIAL_MAC_DELAY = 15_000;
const MAC_INTERVAL = 7_200_000;
const RETRY_DELAY = 500;
const TOAST_DURATION = 9_000;

export type UpdateOffer = UpdateInfo & {
  version?: string;
  currentVersion?: string;
  temporaryError?: boolean;
  supported?: boolean;
  ready?: boolean;
  route?: UpdateRoute;
};

export type UpdateBackgroundApi = {
  check_for_updates: (route: UpdateRoute) => Promise<unknown>;
  prepare_update: (route: UpdateRoute) => Promise<unknown>;
};

export type UpdateBackgroundController = {
  state: UpdateDialogState;
  api: () => UpdateBackgroundApi | null;
  supported: () => boolean;
  paint: () => void;
  node: () => Element | null;
};

export type UpdateBackgroundPort = Readonly<{
  run: (offer?: UpdateOffer) => Promise<void>;
  ready: (info: UpdateOffer) => void;
  bind: (controller: UpdateBackgroundController) => void;
  isOffer: (info: UpdateOffer | null | undefined) => boolean;
}>;

type UpdateBackgroundOptions = {
  doc: Document;
  storage?: Pick<Storage, "getItem" | "setItem">;
  open: (info: UpdateOffer) => void;
  isMac: () => boolean;
  owns: () => boolean;
  setTimer: (fn: () => void, delay: number) => unknown;
  clearTimer: (id: unknown) => void;
};

function versionParts(value: unknown): number[] | undefined {
  const match =
    typeof value === "string" ? /^v?(\d{1,9}(?:\.\d{1,9}){0,3})$/.exec(value.trim()) : null;
  return match ? match[1].split(".").map(Number).concat(0, 0, 0).slice(0, 4) : undefined;
}

function newer(target: unknown, current: unknown): boolean {
  const a = versionParts(target);
  const b = versionParts(current);
  if (!a || !b?.some(Boolean)) {
    return false;
  }
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
}

// Versionless development installs keep their manual check, but never download in the background.
function isOffer(info: UpdateOffer | null | undefined): boolean {
  return Boolean(
    info?.available &&
    (!versionParts(info.currentVersion)?.some(Boolean) || newer(info.version, info.currentVersion)),
  );
}

function asOffer(value: unknown): UpdateOffer | null {
  return value && typeof value === "object" ? (value as UpdateOffer) : null;
}

export function createUpdateBackground(options: UpdateBackgroundOptions) {
  const { doc, storage, setTimer, clearTimer } = options;
  let controller: UpdateBackgroundController | undefined;
  let disposed = false;
  let lastNotice = "";
  let toast: HTMLButtonElement | undefined;
  let macTimer: unknown;
  const timers = new Set<unknown>();
  const labels = new Map<
    Element,
    { title: string | null; aria: string | null; hadUpdate: boolean }
  >();
  const active = () => !disposed && options.owns();

  const schedule = (fn: () => void, delay: number): unknown => {
    const id = setTimer(() => {
      timers.delete(id);
      if (active()) {
        fn();
      }
    }, delay);
    timers.add(id);
    return id;
  };

  const clearReady = (): void => {
    toast?.remove();
    toast = undefined;
    for (const [button, { title, aria, hadUpdate }] of labels) {
      button.classList.toggle("has-update", hadUpdate);
      for (const [name, value] of [
        ["title", title],
        ["aria-label", aria],
      ] as const) {
        if (value === null) {
          button.removeAttribute(name);
        } else {
          button.setAttribute(name, value);
        }
      }
    }
    labels.clear();
  };

  function ready(info: UpdateOffer): void {
    if (!active() || !info?.ready || !versionParts(info.version)) {
      return;
    }
    const button = doc.querySelector(UPDATE_BUTTON);
    if (button && !labels.has(button)) {
      labels.set(button, {
        title: button.getAttribute("title"),
        aria: button.getAttribute("aria-label"),
        hadUpdate: button.classList.contains("has-update"),
      });
    }
    const text = "新版 " + info.version + " 已就绪，点击查看安装选项";
    button?.classList.add("has-update");
    button?.setAttribute("title", text);
    button?.setAttribute("aria-label", text);
    let previous = lastNotice;
    try {
      previous ||= storage?.getItem(UPDATE_READY_NOTICE_KEY) ?? "";
    } catch {
      // This WebView can still dedupe the notice in memory.
    }
    if (!info.version || (previous && !newer(info.version, previous))) {
      return;
    }
    lastNotice = info.version;
    try {
      storage?.setItem(UPDATE_READY_NOTICE_KEY, lastNotice);
    } catch {
      // Storage may be disabled.
    }
    if (controller?.node() || !doc.body) {
      return;
    }
    toast?.remove();
    const notice = doc.createElement("button");
    notice.id = UPDATE_READY_TOAST_ID;
    notice.type = "button";
    notice.textContent = "新版 " + info.version + " 已下载并校验 · 查看更新";
    notice.setAttribute("aria-live", "polite");
    notice.style.cssText =
      "position:fixed;top:52px;right:16px;max-width:calc(100vw - 32px);z-index:2147483001;padding:10px 16px;border:1px solid #8884;border-radius:12px;background:var(--metre-surface,var(--card,#fff));color:var(--metre-text,var(--text,#26222a));box-shadow:0 5px 24px #0002;font:inherit;font-size:13px;cursor:pointer";
    notice.addEventListener(
      "click",
      () => {
        notice.remove();
        if (active()) {
          options.open(info);
        }
      },
      { once: true },
    );
    toast = notice;
    doc.body.append(notice);
    schedule(() => notice.remove(), TOAST_DURATION);
  }

  async function run(offer?: UpdateOffer, retries = 8): Promise<void> {
    if (!active()) {
      return;
    }
    const ui = controller;
    if (offer && retries && (!ui || !ui.supported())) {
      schedule(() => void run(offer, retries - 1), RETRY_DELAY);
      return;
    }
    if (!ui?.supported() || ui.state.busy || ui.node()) {
      return;
    }
    const { state, paint } = ui;
    let previous = state.stage === "ready" ? state.info : null;
    const preferred = state.route;
    const routes: UpdateRoute[] = [preferred, preferred === "mirror" ? "official" : "mirror"];
    state.busy = true;
    state.stage = "check";
    state.progress = null;
    state.errorMessage = "";
    try {
      for (const route of routes) {
        try {
          if (!active() || controller !== ui || !ui.supported()) {
            return;
          }
          const suppliedRoute = offer?.route === "mirror" ? "mirror" : "official";
          const info =
            offer && suppliedRoute === route
              ? offer
              : asOffer(await ui.api()?.check_for_updates(route));
          if (!active() || controller !== ui) {
            return;
          }
          if (!info || info.temporaryError) {
            continue;
          }
          if (
            previous &&
            versionParts(info.currentVersion)?.some(Boolean) &&
            !newer(previous.version, info.currentVersion)
          ) {
            previous = state.info = null;
            clearReady();
          }
          if (
            info.supported === false ||
            !info.available ||
            !newer(info.version, info.currentVersion)
          ) {
            if (offer && newer(offer.version, offer.currentVersion) && suppliedRoute !== route) {
              continue;
            }
            state.stage = "current";
            break;
          }
          if (previous && !newer(info.version, previous.version)) {
            break;
          }
          state.info = info;
          state.route = route;
          state.notesOpen = false;
          state.stage = "download";
          paint();
          if (!active() || controller !== ui || !ui.supported()) {
            return;
          }
          const result = info.ready ? info : asOffer(await ui.api()?.prepare_update(route));
          if (!active() || controller !== ui) {
            return;
          }
          if (!result?.ready || !newer(result.version, info.currentVersion)) {
            continue;
          }
          state.info = { ...info, ...result };
          state.stage = "ready";
          ready(state.info);
          return;
        } catch {
          // Try the alternate existing route; background never installs.
        }
      }
      state.info = previous;
      state.route = preferred;
      if (previous) {
        state.stage = "ready";
      } else if (state.stage !== "current") {
        state.stage = "error";
        state.errorAt = 0;
      }
    } finally {
      state.busy = false;
      if (active() && controller === ui) {
        paint();
      }
    }
  }

  function tick(): void {
    void run().finally(() => {
      if (active()) {
        macTimer = schedule(tick, MAC_INTERVAL);
      }
    });
  }

  const port: UpdateBackgroundPort = Object.freeze({
    run: (offer?: UpdateOffer) => run(offer),
    ready,
    bind(ui: UpdateBackgroundController) {
      if (disposed) {
        return;
      }
      controller = ui;
      if (options.isMac() && macTimer === undefined) {
        macTimer = schedule(tick, INITIAL_MAC_DELAY);
      }
    },
    isOffer,
  });

  return {
    port,
    dispose() {
      disposed = true;
      controller = undefined;
      for (const id of timers) {
        clearTimer(id);
      }
      timers.clear();
      clearReady();
    },
  };
}
