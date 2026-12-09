/**
 * N13 metre-backstage boot (degraded, read-only): native replacement for the status-band
 * half of super-pinkie `laolao-metre-backstage.js`.
 *
 * Thin controller over the merged pure `metre-backstage` module (`describe` / `summary`).
 * It reads ONLY open signals -- `pinkie:run-view` (page busy/writing), the
 * `pinkie:sidebar-gateway-lost` / `-ready` events (connection; today these are dispatched only
 * by the legacy `laolao-sidebar.js` injection) and `pinkie:gateway-event` `chat` frames (backend
 * run active) -- and never the legacy globals `__pinkieRunStatus`, `__laolaoSidebar.gwRequest`
 * or `__pinkieMetreBoardData`.
 *
 * Degraded scope (pending coordinator ruling): no queue depth, no engine availability, no
 * external-engine voices, no details popover and no resync. The band is therefore not a
 * button: a non-focusable `role="status"` <span> with a colour-dot <i> and a text <span>,
 * placed in `.chat-main .agent-chat__composer-controls` so #530 metre-keys.css styles it. The
 * legacy " · 同步" suffix (the popover's resync button) is not shown.
 * laolao-metre-backstage.js therefore cannot be deleted yet.
 *
 * Yields to the legacy injection (own `window.PinkieMetreBackstage` or a `.pk-metre-backstage`
 * that is not ours) at start and again on every paint; read-only check, never published.
 * Publishes nothing on `window`.
 */
import { describe, summary, type Summary } from "./metre-backstage/index.ts";

const HOST = ".chat-main .agent-chat__composer-controls";
// The legacy injection publishes window.PinkieMetreBackstage (Object.freeze of describe/summary/...).
const LEGACY = "PinkieMetreBackstage";
const TICK_MS = 1000;
// summary() ends an unsynced run with the label of the legacy popover's resync button.
const RESYNC_SUFFIX = " · 同步";
const LOST = "pinkie:sidebar-gateway-lost";
const READY = "pinkie:sidebar-gateway-ready";

export interface MetreBackstageTarget {
  document: Document;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
  [key: string]: unknown;
}

export interface MetreBackstageBoot {
  readonly summary: Summary;
  paint(): void;
  dispose(): void;
}

interface GatewayDetail {
  event?: string;
  payload?: { state?: unknown };
}

export function startMetreBackstage(
  target: MetreBackstageTarget,
  now: () => number = Date.now,
  initialOnline: boolean | null = null,
): MetreBackstageBoot | null {
  const doc = target.document;
  const legacyOwns = (own: Element | null): boolean =>
    Object.hasOwn(target, LEGACY) ||
    [...doc.querySelectorAll(".pk-metre-backstage")].some((el) => el !== own);
  if (legacyOwns(null)) {
    return null;
  }
  let online: boolean | null = initialOnline;
  let backendActive: boolean | null = null;
  let busy = false;
  let writing = false;
  let since = 0;
  let band: HTMLElement | null = null;
  let current: Summary = { tone: "off", text: "" };
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  const offs: Array<() => void> = [];

  const isMetre = () => doc.documentElement.getAttribute("data-laolao-mode") === "metre";

  function compute(): Summary {
    const t = now();
    const result = describe({
      conn: online == null ? null : { online },
      status: backendActive == null ? null : { active: backendActive },
      page: { busy, writing },
      queue: 0,
      engines: null,
      voices: [],
      since,
      now: t,
    });
    return summary({
      conn: online == null ? null : { online },
      cells: result.cells,
      unsynced: result.unsynced,
      voices: [],
    });
  }

  function paint(): void {
    if (disposed) {
      return;
    }
    // The legacy injection may arrive late (async / dynamically inserted / after load).
    if (legacyOwns(band)) {
      dispose();
      return;
    }
    current = compute();
    const host = isMetre() ? doc.querySelector(HOST) : null;
    if (!host) {
      band?.remove();
      return;
    }
    if (!band) {
      band = doc.createElement("span");
      band.className = "pk-metre-backstage";
      band.setAttribute("role", "status");
      const dot = doc.createElement("i");
      dot.setAttribute("aria-hidden", "true");
      band.append(dot, doc.createElement("span"));
    }
    if (band.parentElement !== host) {
      host.append(band);
    }
    band.dataset.tone = current.tone;
    const span = band.querySelector("span");
    if (span) {
      span.textContent = current.text.endsWith(RESYNC_SUFFIX)
        ? current.text.slice(0, -RESYNC_SUFFIX.length)
        : current.text;
    }
  }

  function track(): void {
    const disagree = backendActive != null && backendActive !== busy;
    if (!disagree) {
      since = 0;
    } else if (!since) {
      since = now();
    }
  }

  // The 1s repaint only runs while in Metre; it is cleared otherwise and restarted on modechange.
  function syncTimer(): void {
    if (isMetre() && timer == null) {
      timer = target.setInterval(paint, TICK_MS);
    } else if (!isMetre() && timer != null) {
      target.clearInterval(timer);
      timer = null;
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (timer != null) {
      target.clearInterval(timer);
      timer = null;
    }
    for (const off of offs.splice(0)) {
      off();
    }
    band?.remove();
    band = null;
  }

  const onRunView: EventListener = (event) => {
    const detail = ((event as CustomEvent).detail ?? {}) as {
      live?: { active?: boolean; state?: string };
    };
    busy = Boolean(detail.live?.active);
    writing = detail.live?.state === "writing";
    track();
    paint();
  };
  const onGateway: EventListener = (event) => {
    const detail = ((event as CustomEvent).detail ?? {}) as GatewayDetail;
    if (detail.event !== "chat") {
      return;
    }
    const state = String(detail.payload?.state ?? "");
    if (state === "delta" || state === "started") {
      backendActive = true;
    } else if (state === "final" || state === "error" || state === "aborted") {
      backendActive = false;
    } else {
      return;
    }
    track();
    paint();
  };
  const onLost: EventListener = () => {
    online = false;
    paint();
  };
  const onReady: EventListener = () => {
    online = true;
    paint();
  };
  const onMode: EventListener = () => {
    syncTimer();
    paint();
  };
  for (const [type, fn] of [
    ["pinkie:run-view", onRunView],
    ["pinkie:gateway-event", onGateway],
    [LOST, onLost],
    [READY, onReady],
    ["laolao:modechange", onMode],
  ] as Array<[string, EventListener]>) {
    target.addEventListener(type, fn);
    offs.push(() => target.removeEventListener(type, fn));
  }
  syncTimer();
  paint();
  return {
    get summary() {
      return current;
    },
    paint,
    dispose,
  };
}

/**
 * Decides at DOMContentLoaded (after deferred legacy injections), so the two never both paint.
 * Connection events dispatched before that are remembered and handed to the boot. Returns a
 * disposer (also cancels a boot that has not started yet).
 */
export function installMetreBackstage(
  target: MetreBackstageTarget = globalThis as unknown as MetreBackstageTarget,
): () => void {
  const doc = target.document;
  if (!doc) {
    return () => {};
  }
  let boot: MetreBackstageBoot | null = null;
  if (doc.readyState !== "loading") {
    boot = startMetreBackstage(target);
    return () => {
      boot?.dispose();
      boot = null;
    };
  }
  let early: boolean | null = null;
  const onEarlyLost: EventListener = () => {
    early = false;
  };
  const onEarlyReady: EventListener = () => {
    early = true;
  };
  target.addEventListener(LOST, onEarlyLost);
  target.addEventListener(READY, onEarlyReady);
  const unhookEarly = () => {
    target.removeEventListener(LOST, onEarlyLost);
    target.removeEventListener(READY, onEarlyReady);
  };
  const onLoaded = () => {
    unhookEarly();
    boot = startMetreBackstage(target, Date.now, early);
  };
  doc.addEventListener("DOMContentLoaded", onLoaded, { once: true });
  return () => {
    unhookEarly();
    doc.removeEventListener("DOMContentLoaded", onLoaded);
    boot?.dispose();
    boot = null;
  };
}
