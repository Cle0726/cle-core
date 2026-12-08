/**
 * K6 metre-engine boot (1/3: engine menu). Native replacement for the menu
 * half of super-pinkie `ui/injections/laolao-metre-engine.js` (+ `.css`); the
 * engine stage and the changes drawer follow in their own PRs, and the
 * injection is deleted only after all three are in.
 *
 * Coexistence: the injection publishes no global and has no guard, so it is
 * detected by its own `<script src="…/laolao-metre-engine.js">` tag (as
 * live-voice-native does). While that tag is on the page this layer draws
 * nothing and calls nothing — the injection keeps the chip, the menu, the
 * settings switch and the stage, so nothing is drawn twice. The check runs at
 * every paint, so a tag removed later hands over without a reload.
 *
 * Wiring (same events and cadence as the injection):
 * - gateway: `window.__laolaoSidebar.gwRequest`, read at call time;
 * - toast: `window.__laolaoToast`, else `__laolaoSidebar.toast`;
 * - `pinkie:composer-chips` → repaint the chip; `laolao:modechange`,
 *   `popstate`, `visibilitychange` → re-read the session's engine choice;
 * - `pinkie:settings-engines` (+ slots already built) → the settings switch.
 *
 * Publishes `Pinkie.metreEngine = { store, menu }` for the stage PR; inert
 * when that slot is already taken.
 */

import { createEngineMenu, type EngineMenu } from "./metre-engine-menu.ts";
import { mountEngineSettings, type SettingsHost } from "./metre-engine-settings.ts";
import { createEngineStore, type EngineStore, type Rpc } from "./metre-engine-store.ts";

export const LEGACY_SCRIPT_SELECTOR = 'script[src*="laolao-metre-engine.js"]';
const NO_GATEWAY = "还没连上本机服务";
const SETTINGS_SLOT = ".pinkie-user-settings__engines";
const SIDEBAR_KEY = "__laolaoSidebar";
const TOAST_KEY = "__laolaoToast";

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
    modelLabel: (slug) => {
      const upstream = asObject(asObject(target.Pinkie)?.metreEngineUpstream);
      const label = upstream?.modelLabel;
      return typeof label === "function" ? (label as (s: string) => string)(slug) : undefined;
    },
  });
  const repaint = () => {
    if (active()) {
      menu.paintComposerChip();
    }
  };
  const menu = createEngineMenu({ doc, win, store, isMetre, repaint });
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
      schedule(3000);
      return;
    }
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
    if (loading) {
      schedule(500);
      return;
    }
    loading = true;
    try {
      await store.loadView();
    } finally {
      loading = false;
    }
    // The stage (next PR) polls faster while an external engine runs; the
    // menu alone only needs the injection's idle cadence.
    schedule(5000);
  }

  const unsubscribe = store.onChange((reason) => {
    if (reason !== "engine") {
      repaint();
    }
  });
  const onSettings = (event: Event) => mountSettings((event as CustomEvent).detail?.host);
  const onChips = () => repaint();
  const onMode = () => {
    if (isMetre()) {
      schedule(20);
      repaint();
    } else {
      store.key = "";
      store.view = null;
      menu.close();
      repaint();
    }
  };
  const onPop = () => schedule(50);
  const onVisible = () => {
    if (!doc.hidden) {
      schedule(50);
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

  const boot: MetreEngineBoot = {
    store,
    menu,
    active,
    refresh,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      menu.detach();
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
  pinkie.metreEngine = { store, menu };
  return boot;
}
