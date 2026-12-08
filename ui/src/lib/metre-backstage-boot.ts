/**
 * N13 metre-backstage boot (degraded, read-only): native replacement for the status-band
 * half of super-pinkie `laolao-metre-backstage.js`.
 *
 * Thin controller over the merged pure `metre-backstage` module (`describe` / `summary`).
 * It reads ONLY open signals -- `pinkie:run-view` (page busy/writing), the sidebar's
 * `pinkie:sidebar-gateway-lost` / `-ready` events (connection) and `pinkie:gateway-event`
 * `chat` frames (backend run active) -- and never the legacy globals
 * `__pinkieRunStatus`, `__laolaoSidebar.gwRequest` or `__pinkieMetreBoardData`.
 *
 * Degraded scope: no queue depth, no engine availability, no external-engine voices, no
 * resync button, no popover. Those inputs are fixed to "unknown/empty", so the band shows
 * gateway state, an unsynced backend/page run, or nothing.
 *
 * Inert when the legacy injection is loaded (`window.__pinkieMetreBackstage` or an
 * existing `.pk-metre-backstage`). Publishes nothing on `window`.
 */
import { describe, summary, type Summary } from "./metre-backstage/index.ts";

const HOST = ".agent-chat__composer-combobox";
const LEGACY = ["_", "_pinkieMetreBackstage"].join("");
const TICK_MS = 1000;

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
  if (Object.hasOwn(target, LEGACY) || doc.querySelector(".pk-metre-backstage")) {
    return null;
  }
  let online: boolean | null = initialOnline;
  let backendActive: boolean | null = null;
  let busy = false;
  let writing = false;
  let since = 0;
  let band: HTMLElement | null = null;
  let current: Summary = { tone: "off", text: "" };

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
    current = compute();
    const host = isMetre() ? doc.querySelector(HOST) : null;
    if (!host || !current.text) {
      band?.remove();
      return;
    }
    if (!band) {
      band = doc.createElement("span");
      band.className = "pk-metre-backstage";
      band.setAttribute("role", "status");
    }
    if (band.parentElement !== host) {
      host.append(band);
    }
    band.dataset.tone = current.tone;
    band.textContent = current.text;
  }

  function track(): void {
    const disagree = backendActive != null && backendActive !== busy;
    if (!disagree) {
      since = 0;
    } else if (!since) {
      since = now();
    }
  }

  const onRunView: EventListener = (event) => {
    const detail = ((event as CustomEvent).detail ?? {}) as {
      kind?: string;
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
  const offs: Array<() => void> = [];
  for (const [type, fn] of [
    ["pinkie:run-view", onRunView],
    ["pinkie:gateway-event", onGateway],
    ["pinkie:sidebar-gateway-lost", onLost],
    ["pinkie:sidebar-gateway-ready", onReady],
    ["laolao:modechange", () => paint()],
  ] as Array<[string, EventListener]>) {
    target.addEventListener(type, fn);
    offs.push(() => target.removeEventListener(type, fn));
  }
  const timer = target.setInterval(paint, TICK_MS);
  paint();
  return {
    get summary() {
      return current;
    },
    paint,
    dispose() {
      target.clearInterval(timer);
      for (const off of offs) {
        off();
      }
      band?.remove();
    },
  };
}

/** Decides at DOMContentLoaded (after deferred legacy injections), so the two never both paint. */
export function installMetreBackstage(
  target: MetreBackstageTarget = globalThis as unknown as MetreBackstageTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", () => void startMetreBackstage(target), {
      once: true,
    });
  } else {
    startMetreBackstage(target);
  }
}
