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
 * Degraded scope: no external-engine voices, no resync button, no popover. Queue depth and
 * engine availability are accepted through `setQueue` / `setEngines` (no open signal wires them
 * yet, so they stay at 0 / unknown). The band is a clickable <button> with a colour-dot <i>,
 * placed in `.chat-main .agent-chat__composer-controls`, so #530 metre-keys.css styles it.
 * laolao-metre-backstage.js therefore cannot be deleted yet.
 *
 * Inert when the legacy injection is loaded (own `window.PinkieMetreBackstage` or an
 * existing `.pk-metre-backstage`; read-only check, never published). Publishes nothing on `window`.
 */
import {
  describe,
  summary,
  type EngineAvailability,
  type Summary,
} from "./metre-backstage/index.ts";

const HOST = ".chat-main .agent-chat__composer-controls";
// The legacy injection publishes window.PinkieMetreBackstage (Object.freeze of describe/summary/...).
const LEGACY = "PinkieMetreBackstage";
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
  setQueue(depth: number): void;
  setEngines(engines: EngineAvailability | null): void;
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
  let queue = 0;
  let engines: EngineAvailability | null = null;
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
      queue,
      engines,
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
    if (!host) {
      band?.remove();
      return;
    }
    if (!band) {
      band = doc.createElement("button");
      band.type = "button";
      band.className = "pk-metre-backstage";
      band.setAttribute("aria-label", "后台状态");
      const dot = doc.createElement("i");
      dot.setAttribute("aria-hidden", "true");
      band.append(dot, doc.createElement("span"));
    }
    if (band.parentElement !== host) {
      host.append(band);
    }
    band.dataset.tone = current.tone;
    const label = current.text || (current.tone === "ok" ? "后台正常" : "后台状态未知");
    band.title = label;
    const span = band.querySelector("span");
    if (span) {
      span.textContent = current.text;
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
    [
      "laolao:modechange",
      () => {
        syncTimer();
        paint();
      },
    ],
  ] as Array<[string, EventListener]>) {
    target.addEventListener(type, fn);
    offs.push(() => target.removeEventListener(type, fn));
  }
  // The 1s repaint only runs while in Metre; it is cleared otherwise and restarted on modechange.
  let timer: ReturnType<typeof setInterval> | null = null;
  function syncTimer(): void {
    if (isMetre() && timer == null) {
      timer = target.setInterval(paint, TICK_MS);
    } else if (!isMetre() && timer != null) {
      target.clearInterval(timer);
      timer = null;
    }
  }
  syncTimer();
  paint();
  return {
    get summary() {
      return current;
    },
    setQueue(depth) {
      queue = Math.max(0, Math.floor(depth) || 0);
      paint();
    },
    setEngines(next) {
      engines = next;
      paint();
    },
    paint,
    dispose() {
      if (timer != null) {
        target.clearInterval(timer);
        timer = null;
      }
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
