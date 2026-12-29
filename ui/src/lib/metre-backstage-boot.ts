/**
 * N13 metre-backstage boot: native replacement for super-pinkie `laolao-metre-backstage.js`.
 *
 * Thin controller over the merged pure `metre-backstage` module (`describe` / `summary` /
 * `voiceState`). The band is the legacy `<button class="pk-metre-backstage">` in
 * `.chat-main .agent-chat__composer-controls` (styled by #530 metre-keys.css); clicking it opens
 * the `.pk-bs__pop` details dialog with the four cells (gateway / this run / queue / engines),
 * one row per external-engine voice, and the 「同步」 resync button while the run is unsynced.
 *
 * Data comes from native sources and the existing board-data compatibility bridge:
 * - the active chat pane registers a {@link MetreBackstageSource} (connection and backend run
 *   state from the native run-status runtime, page busy / writing / queue from its own state,
 *   `pinkie.engines.status`, and resync = refresh run status, clear a stale "running" page
 *   state when the backend is idle, reload `chat.history`);
 * - external-engine voices from the native board state event, or the existing
 *   board-data bridge while the legacy board still owns the data layer.
 *
 * Yields to the legacy injection (own `window.PinkieMetreBackstage` or a `.pk-metre-backstage`
 * that is not ours) at start and again on every paint. Publishes the established frozen
 * compatibility API only while the native owner is active; no new global names.
 */
import {
  describe,
  summary,
  voiceState,
  type BackendStatus,
  type Cell,
  type Connection,
  type DescribeResult,
  type EngineAvailability,
  type Summary,
  type VoiceTone,
} from "./metre-backstage/index.ts";

const HOST = ".chat-main .agent-chat__composer-controls";
// The legacy injection publishes window.PinkieMetreBackstage (Object.freeze of describe/summary/...).
const LEGACY = "PinkieMetreBackstage";
const UNSYNC_MS = 3000;
const RECHECK_MS = 500;
const ASK_EVERY_MS = 3000;
const ENGINE_EVERY_MS = 15_000;
const ENGINE_NUDGE_MS = 3000;
const ALIGNED_MS = 2000;
const VOICE_WORD: Record<VoiceTone, string> = {
  run: "在跑",
  wait: "等你",
  done: "交回",
  fail: "失败",
};

export interface MetreBackstageSnapshot {
  readonly key: string;
  readonly conn: Connection | null;
  readonly status: BackendStatus | null;
  readonly page: { readonly busy: boolean; readonly writing: boolean };
  readonly queue: number;
}

/** Registered by the chat pane; `snapshot()` returns null while that pane is not active. */
export interface MetreBackstageSource {
  snapshot(): MetreBackstageSnapshot | null;
  refreshStatus(): unknown;
  engines(): Promise<unknown>;
  resync(): Promise<void>;
}

const registry = new Set<MetreBackstageSource>();
const REGISTRY_EVENT = "pinkie:metre-backstage-source";

/** Called by the chat pane; returns the unregister function. */
export function registerMetreBackstageSource(
  source: MetreBackstageSource,
  target: Pick<EventTarget, "dispatchEvent"> = globalThis,
): () => void {
  registry.add(source);
  target.dispatchEvent(new Event(REGISTRY_EVENT));
  return () => {
    if (registry.delete(source)) {
      target.dispatchEvent(new Event(REGISTRY_EVENT));
    }
  };
}

export interface MetreBackstageTarget {
  document: Document;
  innerWidth: number;
  innerHeight: number;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  [key: string]: unknown;
}

export interface MetreBackstageOptions {
  now?: () => number;
  sources?: () => Iterable<MetreBackstageSource>;
}

export interface MetreBackstageBoot {
  readonly summary: Summary;
  readonly open: boolean;
  paint(): void;
  dispose(): void;
}

interface VoiceRow {
  readonly key: string;
  readonly name: string;
  readonly tone: VoiceTone;
}

interface BoardVoice {
  threadId?: unknown;
  title?: unknown;
  provider?: unknown;
  external?: unknown;
  status?: unknown;
  doing?: unknown;
  mark?: unknown;
}

function parseEngines(value: unknown): EngineAvailability | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const raw = value as { enabled?: unknown; running?: unknown };
  return {
    enabled: Boolean(raw.enabled),
    ...(typeof raw.running === "boolean" ? { running: raw.running } : {}),
  } as EngineAvailability;
}

function parseVoices(detail: unknown): VoiceRow[] {
  const snapshot = (detail as { snapshot?: { voices?: unknown } } | null)?.snapshot;
  const list = Array.isArray(snapshot?.voices) ? (snapshot.voices as BoardVoice[]) : [];
  return list
    .filter((v) => v && v.external === true)
    .map((v) => ({
      key: String(v.threadId ?? ""),
      name: String(v.title || v.provider || "引擎").slice(0, 18),
      tone: voiceState({
        state: v.mark ?? (v.doing === true ? "run" : ""),
        status: v.status ?? "",
      }),
    }));
}

function readBoardBridgeVoices(target: MetreBackstageTarget): VoiceRow[] | undefined {
  const bridge = target["__pinkieMetreBoardData"];
  if (!bridge || typeof bridge !== "object") {
    return;
  }
  const sessions = (bridge as { data?: { sessions?: unknown } | null }).data?.sessions;
  if (!Array.isArray(sessions)) {
    return [];
  }
  return sessions
    .filter((s) => s && s.external === true)
    .map((s) => ({
      key: String(s.key ?? s.threadId ?? ""),
      name: String(s.engineName || s.title || s.label || "引擎").slice(0, 18),
      tone: voiceState(s),
    }));
}

export function startMetreBackstage(
  target: MetreBackstageTarget,
  options: MetreBackstageOptions = {},
): MetreBackstageBoot | null {
  const doc = target.document;
  const now = options.now ?? Date.now;
  const sources = options.sources ?? (() => registry);
  let api: Readonly<{
    describe: typeof describe;
    summary: typeof summary;
    voiceState: typeof voiceState;
    render: () => void;
  }> | null = null;
  const legacyOwns = (own: Element | null): boolean =>
    (Object.hasOwn(target, LEGACY) && (api == null || target[LEGACY] !== api)) ||
    [...doc.querySelectorAll(".pk-metre-backstage")].some((el) => el !== own);
  if (legacyOwns(null)) {
    return null;
  }
  let band: HTMLButtonElement | null = null;
  let pop: HTMLElement | null = null;
  let view: DescribeResult | null = null;
  let current: Summary = { tone: "off", text: "" };
  let source: MetreBackstageSource | null = null;
  let voices: VoiceRow[] = [];
  let engines: EngineAvailability | null = null;
  let enginesAt = 0;
  let askedAt = 0;
  let lastPair = "";
  let since = 0;
  let alignedUntil = 0;
  let shownUnsync = false;
  let syncing = false;
  let signature = "";
  let recheck: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const offs: Array<() => void> = [];

  const isMetre = () => doc.documentElement.getAttribute("data-laolao-mode") === "metre";

  function pickSource(): { source: MetreBackstageSource; snap: MetreBackstageSnapshot } | null {
    for (const candidate of sources()) {
      const snap = candidate.snapshot();
      if (snap) {
        return { source: candidate, snap };
      }
    }
    return null;
  }

  function askEngines(t: number): void {
    if (!source || t - enginesAt <= ENGINE_EVERY_MS) {
      return;
    }
    enginesAt = t;
    const asked = source;
    asked.engines().then(
      (value) => {
        if (disposed || source !== asked) {
          return;
        }
        engines = parseEngines(value);
        paint();
      },
      () => {},
    );
  }

  function compute(t: number): Connection | null {
    const picked = pickSource();
    source = picked?.source ?? null;
    const snap = picked?.snap ?? null;
    const conn = snap?.conn ?? null;
    const status = snap?.status ?? null;
    const page = snap?.page ?? { busy: false, writing: false };
    // Ask run-status again (its own pinkie.run.status path) when the backend has not answered
    // or disagrees with the page, at most every 3s and never while offline.
    if (
      source &&
      (!status || Boolean(status.active) !== page.busy) &&
      conn?.online !== false &&
      t - askedAt > ASK_EVERY_MS
    ) {
      askedAt = t;
      void source.refreshStatus();
    }
    const pair = `${status == null ? "?" : status.active}|${page.busy}`;
    if (pair !== lastPair) {
      const was = since;
      lastPair = pair;
      since = status != null && Boolean(status.active) !== page.busy ? t : 0;
      // Just realigned (the page cleared itself, or 同步 was pressed): say so for 2s.
      if (!since && was && (shownUnsync || t - was >= 1000)) {
        alignedUntil = t + ALIGNED_MS;
      }
      if (since) {
        shownUnsync = false;
      }
    }
    askEngines(t);
    voices = readBoardBridgeVoices(target) ?? voices;
    view = describe({
      conn,
      status,
      page,
      queue: snap?.queue ?? 0,
      engines,
      voices,
      since,
      now: t,
      aligned: alignedUntil > t,
    });
    if (view.unsynced) {
      shownUnsync = true;
    }
    current = summary({ conn, cells: view.cells, unsynced: view.unsynced, voices });
    return conn;
  }

  function seg(tone: string, text: string, title?: string): HTMLElement {
    const row = doc.createElement("div");
    row.className = "pk-bs__seg";
    row.dataset.tone = tone;
    if (title) {
      row.title = title;
    }
    const dot = doc.createElement("i");
    dot.setAttribute("aria-hidden", "true");
    const label = doc.createElement("span");
    label.textContent = text;
    row.append(dot, label);
    return row;
  }

  function cellRow(cell: Cell): HTMLElement {
    const row = seg(cell.tone, cell.full, cell.title);
    row.dataset.seg = cell.id;
    if (cell.sync) {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "pk-bs__sync";
      button.disabled = syncing;
      button.setAttribute("aria-busy", String(syncing));
      button.textContent = syncing ? "同步中" : "同步";
      button.addEventListener("click", () => void resync());
      row.append(button);
    }
    return row;
  }

  function fillPop(): void {
    if (!pop || !band?.isConnected || !band.getClientRects().length || !view) {
      closePop();
      return;
    }
    const rows = [
      ...view.cells.map(cellRow),
      ...voices.map((v) =>
        seg(v.tone === "done" ? "ok" : v.tone, `${v.name} ${VOICE_WORD[v.tone]}`),
      ),
    ];
    // Keep unchanged rows connected: replacing the sync button on every recheck
    // drops keyboard focus and can interrupt a Space press before keyup.
    for (const [index, row] of rows.entries()) {
      const currentRow = pop.children.item(index);
      if (!currentRow) {
        pop.append(row);
      } else if (!currentRow.isEqualNode(row)) {
        currentRow.replaceWith(row);
      }
    }
    while (pop.childElementCount > rows.length) {
      pop.lastElementChild?.remove();
    }
    const r = band.getBoundingClientRect();
    const w = pop.getBoundingClientRect().width;
    pop.style.left = `${Math.round(Math.max(8, Math.min(r.right - w, target.innerWidth - w - 8)))}px`;
    // Sit on top of the whole draft frame, not on the text being typed.
    const frame = band.closest(".agent-chat__input")?.getBoundingClientRect();
    const floor = frame?.height ? Math.min(frame.top, r.top) : r.top;
    pop.style.bottom = `${Math.round(target.innerHeight - floor + 6)}px`;
    pop.style.maxHeight = `${Math.max(120, Math.round(floor - 14))}px`;
    pop.style.overflowY = "auto";
  }

  function openPop(): void {
    if (!band || pop) {
      return;
    }
    pop = doc.createElement("div");
    pop.className = "pk-bs__pop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "后台状态明细");
    doc.body.append(pop);
    band.setAttribute("aria-expanded", "true");
    fillPop();
  }

  function closePop(): void {
    pop?.remove();
    pop = null;
    band?.setAttribute("aria-expanded", "false");
  }

  async function resync(): Promise<void> {
    if (syncing || !source) {
      return;
    }
    const asked = source;
    syncing = true;
    paint();
    try {
      await asked.resync();
    } catch {
      // The band reflects whatever state the resync managed to reach.
    } finally {
      syncing = false;
      lastPair = "";
      paint();
    }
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
    cancelRecheck();
    const host = isMetre() ? doc.querySelector(HOST) : null;
    if (!host) {
      // A mode/host change is not a backend realignment.
      lastPair = "";
      since = alignedUntil = 0;
      shownUnsync = false;
      closePop();
      band?.remove();
      return;
    }
    const t = now();
    const conn = compute(t);
    scheduleRecheck(t, conn);
    if (!band) {
      band = doc.createElement("button");
      band.type = "button";
      band.className = "pk-metre-backstage";
      band.setAttribute("aria-haspopup", "dialog");
      band.setAttribute("aria-expanded", "false");
      const dot = doc.createElement("i");
      dot.setAttribute("aria-hidden", "true");
      band.append(dot, doc.createElement("span"));
      band.addEventListener("click", () => (pop ? closePop() : openPop()));
    }
    if (band.parentElement !== host) {
      host.append(band);
    }
    // run-view comes from the shared run-status runtime; an unchanged
    // summary must not rewrite the composer DOM on every notification.
    const next = JSON.stringify(current);
    if (signature !== next) {
      signature = next;
      band.dataset.tone = current.tone;
      const label = current.text || (current.tone === "ok" ? "后台正常" : "后台状态未知");
      band.title = label;
      band.setAttribute("aria-label", `后台状态：${label}`);
      const span = band.querySelector("span");
      if (span) {
        span.textContent = current.text;
      }
    }
    if (pop) {
      fillPop();
    }
  }

  function cancelRecheck(): void {
    if (recheck != null) {
      target.clearTimeout(recheck);
      recheck = null;
    }
  }

  // The legacy band relies on the shared run-view / gateway / board events,
  // not a second periodic repaint. Recheck only a disagreement or the brief
  // alignment notice, at most every half second, and stop once settled.
  function scheduleRecheck(t: number, conn: Connection | null): void {
    if (conn?.online === false || (!since && alignedUntil <= t)) {
      return;
    }
    const delay = Math.max(
      20,
      Math.min(
        RECHECK_MS,
        since && t - since < UNSYNC_MS ? since + UNSYNC_MS - t + 5 : RECHECK_MS,
        alignedUntil > t ? alignedUntil - t + 5 : RECHECK_MS,
      ),
    );
    recheck = target.setTimeout(() => {
      recheck = null;
      paint();
    }, delay);
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    cancelRecheck();
    if (api != null && target[LEGACY] === api) {
      delete target[LEGACY];
    }
    for (const off of offs.splice(0)) {
      off();
    }
    closePop();
    band?.remove();
    band = null;
  }

  const on = (where: EventTarget, type: string, fn: EventListener, capture = false) => {
    where.addEventListener(type, fn, capture);
    offs.push(() => where.removeEventListener(type, fn, capture));
  };
  const repaint: EventListener = () => paint();
  on(target as unknown as EventTarget, "pinkie:run-view", repaint);
  on(target as unknown as EventTarget, REGISTRY_EVENT, repaint);
  on(target as unknown as EventTarget, "pinkie:sidebar-gateway-lost", repaint);
  on(target as unknown as EventTarget, "pinkie:sidebar-gateway-ready", repaint);
  on(target as unknown as EventTarget, "pinkie:metre-board-open", repaint);
  on(target as unknown as EventTarget, "pinkie:metre-board-closed", repaint);
  on(target as unknown as EventTarget, "resize", () => {
    if (band) {
      paint();
    }
  });
  // The score refreshed (external voices may have changed): ask the engine switch again too,
  // at most every 3s.
  const repaintBoard = () => {
    // Both event names can fire for the same refresh. paint() records an engine
    // request immediately, so the following notification cannot ask it again
    // until the shared 3s cooldown has elapsed.
    if (now() - enginesAt > ENGINE_NUDGE_MS) {
      enginesAt = 0;
    }
    paint();
  };
  on(target as unknown as EventTarget, "pinkie:metre-board-state", (event) => {
    voices = parseVoices((event as CustomEvent).detail);
    repaintBoard();
  });
  // Legacy board owners publish the current sessions through the compatibility
  // bridge rather than carrying a snapshot on their data notification.
  on(target as unknown as EventTarget, "pinkie:metre-board-data", repaintBoard);
  on(target as unknown as EventTarget, "pinkie:session-selected", () => {
    voices = [];
    lastPair = "";
    enginesAt = 0;
    closePop();
    // The legacy board may clear its data in a later selection listener.
    queueMicrotask(paint);
  });
  on(target as unknown as EventTarget, "laolao:modechange", repaint);
  on(
    doc,
    "pointerdown",
    (event) => {
      const node = event.target as Node | null;
      if (pop && !pop.contains(node) && !band?.contains(node)) {
        closePop();
      }
    },
    true,
  );
  on(doc, "keydown", (event) => {
    if ((event as KeyboardEvent).key === "Escape" && pop) {
      closePop();
      band?.focus();
    }
  });
  api = Object.freeze({
    describe,
    summary,
    voiceState,
    render: () => {
      signature = "";
      paint();
    },
  });
  target[LEGACY] = api;
  paint();
  return {
    get summary() {
      return current;
    },
    get open() {
      return pop != null;
    },
    paint,
    dispose,
  };
}

/**
 * Decides at DOMContentLoaded (after deferred legacy injections), so the two never both paint.
 * Returns a disposer (also cancels a boot that has not started yet).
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
  const onLoaded = () => {
    boot = startMetreBackstage(target);
  };
  doc.addEventListener("DOMContentLoaded", onLoaded, { once: true });
  return () => {
    doc.removeEventListener("DOMContentLoaded", onLoaded);
    boot?.dispose();
    boot = null;
  };
}
