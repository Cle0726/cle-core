/**
 * K6 metre-engine boot (1/3 engine menu, 2/3 engine stage, 3/3 changes
 * drawer). Native replacement for super-pinkie
 * `ui/injections/laolao-metre-engine.js` (+ `.css`); the injection itself is
 * deleted in super-pinkie once this is in.
 *
 * Coexistence: the injection publishes no global and has no guard, so it is
 * detected by its own `<script src="…/laolao-metre-engine.js">` tag (as
 * live-voice-native does). While that tag is on the page this layer draws
 * nothing and calls nothing — the injection keeps the chip, the menu, the
 * settings switch, the stage and the sidebar labels, so nothing is drawn twice. The check runs at
 * every paint, so a tag removed later hands over without a reload.
 *
 * Wiring (same events and cadence as the injection):
 * - gateway: `window.__laolaoSidebar.gwRequest`, read at call time;
 * - toast: `window.__laolaoToast`, else `__laolaoSidebar.toast`;
 * - `pinkie:composer-chips` → repaint the chip; `laolao:modechange`,
 *   `popstate`, `visibilitychange` → re-read the session's engine choice;
 * - `pinkie:settings-engines` (+ slots already built) → the settings switch;
 * - stage: refresh every 1s running / 2s waiting / 4s idle (5s on Metre);
 *   `__laolaoSidebar.navigateSession` for 「回到 Metre」; the native C.le. factory
 *   with the shipped Three.js vendor after `__pinkieQuiet.loadSignature()`;
 * - changes drawer: `pinkie.engines.diff {threadId}` when 改动 opens it, then
 *   after each refresh while open, at most once per 4s;
 * - sidebar labels: `pinkie.engines.sessions` → `<style id="pk-eng-side">`.
 *
 * Publishes `Pinkie.metreEngine = { store, menu, stage }`; inert when that
 * slot is already taken.
 */

import { createCleStageSpaceFactory } from "../cle-signature/cle-stage-boot.ts";
import { createEngineMenu, type EngineMenu } from "./metre-engine-menu.ts";
import { mountEngineSettings, type SettingsHost } from "./metre-engine-settings.ts";
import { createSideLabels } from "./metre-engine-side.ts";
import { createEngineStage, type EngineStage } from "./metre-engine-stage.ts";
import { createEngineStore, type EngineStore, type Rpc } from "./metre-engine-store.ts";

export const LEGACY_SCRIPT_SELECTOR = 'script[src*="laolao-metre-engine.js"]';
const NO_GATEWAY = "还没连上本机服务";
const SETTINGS_SLOT = ".pinkie-user-settings__engines";
const SIDEBAR_KEY = "__laolaoSidebar";
const TOAST_KEY = "__laolaoToast";
const QUIET_KEY = "__pinkieQuiet";

type Target = Record<string, unknown> & {
  document?: Document;
  location?: Location;
};

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;

/** True while the legacy `laolao-metre-engine.js` injection is on the page. */
export function isLegacyMetreEngineInstalled(doc: Pick<Document, "querySelector">): boolean {
  return Boolean(doc.querySelector(LEGACY_SCRIPT_SELECTOR));
}

export interface MetreEngineBoot {
  store: EngineStore;
  menu: EngineMenu;
  stage: EngineStage;
  /** Native layer is drawing (Metre-independent: legacy absent). */
  active(): boolean;
  refresh(): Promise<void>;
  dispose(): void;
}

export function installMetreEngine(
  target: Target = globalThis as unknown as Target,
): MetreEngineBoot | null {
  const maybeDoc = target.document;
  if (!maybeDoc) {
    return null;
  }
  const doc: Document = maybeDoc;
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn?.metreEngine) {
    return null;
  }
  const win = target as unknown as Window;
  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const active = () => !isLegacyMetreEngineInstalled(doc);

  const rpc: Rpc = (method, params = {}, timeout = 15000) => {
    const sidebar = asObject(target[SIDEBAR_KEY]);
    const request = sidebar?.gwRequest;
    return typeof request === "function"
      ? (request as Rpc).call(sidebar, method, params, timeout)
      : Promise.reject(new Error(NO_GATEWAY));
  };
  const toast = (text: string) => {
    const direct = target[TOAST_KEY];
    if (typeof direct === "function") {
      (direct as (text: string) => void)(text);
      return;
    }
    const sidebar = asObject(target[SIDEBAR_KEY]);
    if (typeof sidebar?.toast === "function") {
      (sidebar.toast as (text: string) => void).call(sidebar, text);
    }
  };
  const sessionKey = () => {
    try {
      const key = new URL(String(target.location?.href ?? "")).searchParams.get("session") || "";
      return key.startsWith("agent:metre:") ? key : "";
    } catch {
      return "";
    }
  };

  const store = createEngineStore({
    rpc,
    toast,
    sessionKey,
    selfName: () => "Metre",
    modelLabel: (slug) => {
      const upstream = asObject(asObject(target.Pinkie)?.metreEngineUpstream);
      const label = upstream?.modelLabel;
      return typeof label === "function" ? (label as (s: string) => string)(slug) : undefined;
    },
  });
  const repaint = () => {
    if (active()) {
      menu.paintComposerChip();
      stage.paint();
    }
  };
  const menu = createEngineMenu({ doc, win, store, isMetre, repaint });
  const createSpace = createCleStageSpaceFactory(target, {
    prepare: async () => {
      const quiet = asObject(target[QUIET_KEY]);
      if (typeof quiet?.loadSignature === "function") {
        await (quiet.loadSignature as () => unknown).call(quiet);
      }
    },
  });
  const stage = createEngineStage({
    doc,
    win,
    store,
    menu,
    isMetre,
    repaint,
    schedule: (ms) => schedule(ms),
    createSpace,
    navigateSession: (key) => {
      const sidebar = asObject(target[SIDEBAR_KEY]);
      if (typeof sidebar?.navigateSession === "function") {
        (sidebar.navigateSession as (k: string) => void).call(sidebar, key);
      }
    },
  });
  const side = createSideLabels({ doc, rpc, isMetre, active });
  const settingsDeps = { doc, store, repaint };
  const mountSettings = (host: unknown) => {
    if (active()) {
      mountEngineSettings(host as SettingsHost, settingsDeps);
    }
  };
  const scanSettings = () =>
    doc.querySelectorAll<HTMLElement>(SETTINGS_SLOT).forEach(mountSettings);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let loading = false;
  let disposed = false;
  const schedule = (ms: number) => {
    clearTimeout(timer);
    if (!disposed) {
      timer = setTimeout(() => void refresh(), ms);
    }
  };
  async function refresh() {
    clearTimeout(timer);
    if (disposed) {
      return;
    }
    if (!active()) {
      menu.close();
      schedule(3000);
      return;
    }
    menu.closeIfStale();
    scanSettings();
    const key = sessionKey();
    if (!isMetre() || !key) {
      store.key = "";
      store.view = null;
      repaint();
      schedule(isMetre() && doc.querySelector(".chat-main") ? 250 : 3000);
      return;
    }
    if (doc.hidden) {
      schedule(4000);
      return;
    }
    if (key !== store.key) {
      stage.reset();
    }
    if (loading) {
      schedule(500);
      return;
    }
    loading = true;
    try {
      // The legacy refresh paints only after the session and catalog are
      // available, not once with an incomplete account name and again later.
      await store.loadView({ notify: false });
      if (disposed) {
        return;
      }
      if (stage.external()) {
        await store.loadCatalog(false);
      }
    } finally {
      loading = false;
    }
    if (disposed) {
      return;
    }
    if (store.key === key) {
      repaint();
      stage.afterRefresh();
    }
    schedule(stage.cadence());
  }

  const reloadNativeHistory = (key: string) => {
    const pane = ([...doc.querySelectorAll(".chat-main > *")].find((el) =>
      el.tagName.endsWith("-CHAT-PANE"),
    ) ?? null) as (Element & { state?: { sessionKey?: unknown } }) | null;
    const actions = asObject(target["__pinkieMessageActions"]);
    const paneKey = String(pane?.state?.sessionKey || key);
    if (pane && paneKey && typeof actions?.reloadHistory === "function") {
      void (actions.reloadHistory as (p: unknown, k: string) => Promise<void>).call(
        actions,
        pane,
        paneKey,
      );
    }
    if (typeof win.dispatchEvent === "function") {
      win.dispatchEvent(new Event("pinkie:session-selected"));
    }
  };
  const unsubscribe = store.onChange((reason) => {
    if (reason === "engine") {
      if (!stage.external() && store.key) {
        reloadNativeHistory(store.key);
      }
      return;
    }
    repaint();
  });
  const onSettings = (event: Event) => mountSettings((event as CustomEvent).detail?.host);
  const onChips = () => repaint();
  const onMode = () => {
    menu.closeIfStale();
    if (isMetre()) {
      schedule(20);
      repaint();
      side.soon(150);
    } else {
      store.key = "";
      store.view = null;
      menu.close();
      repaint();
    }
  };
  const onPop = () => {
    menu.closeIfStale();
    schedule(50);
    side.soon(300);
  };
  const onVisible = () => {
    if (!doc.hidden) {
      schedule(50);
      void side.refresh();
    }
  };
  win.addEventListener("pinkie:settings-engines", onSettings);
  win.addEventListener("pinkie:composer-chips", onChips);
  win.addEventListener("laolao:modechange", onMode);
  win.addEventListener("popstate", onPop);
  doc.addEventListener("visibilitychange", onVisible);
  menu.attach();
  scanSettings(); // the settings page may already be built
  schedule(800);
  side.soon(1200);

  const boot: MetreEngineBoot = {
    store,
    menu,
    stage,
    active,
    refresh,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      menu.detach();
      stage.unmount();
      side.dispose();
      win.removeEventListener("pinkie:settings-engines", onSettings);
      win.removeEventListener("pinkie:composer-chips", onChips);
      win.removeEventListener("laolao:modechange", onMode);
      win.removeEventListener("popstate", onPop);
      doc.removeEventListener("visibilitychange", onVisible);
    },
  };
  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie.metreEngine = { store, menu, stage };
  return boot;
}
