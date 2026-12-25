// K6 metre-cat memory chip & popover boot: native replacement for the memory-chip
// half of super-pinkie `ui/injections/laolao-metre-cat.js` (deferred by 375-metre-cat.ts).
//
// Renders the `◆ N` project-memory chip inside `.pk-run__body`, its 9-category
// mastery popover (`.pk-metre-pop` / `.pk-metre-known`), and the folder-switch
// status banner (`.pk-metre-switch`) in Metre mode. Queries `pinkie.metre.memory`
// (`{ sessionKey, action: "stats" }`) through `window.Pinkie.nativeRpc` (with a
// read-only fallback to the legacy sidebar RPC bridge when present).
//
// Inert when `window.__pinkieMetreCat` or a foreign `.pk-metre-mem` already owns
// the chip. Zero new `window.__*` globals, zero `innerHTML`, zero `MutationObserver`.

import { isNativeMetreCatOwner, metreCatReducedMotion } from "../metre-cat-boot.ts";

export const METRE_MEMORY_CATEGORIES: Readonly<Record<string, string>> = Object.freeze({
  overview: "项目概况",
  structure: "目录和关键文件",
  commands: "怎么跑、测、打包",
  conventions: "规矩",
  decisions: "定下的事",
  preferences: "偏好",
  pitfalls: "踩过的坑",
  people: "协作者",
  open: "没做完的",
});

const LEGACY_METRE_CAT = "__pinkieMetreCat";
const LEGACY_SIDEBAR = "__laolaoSidebar";
const REFRESH_INTERVAL_MS = 60_000;
const REFRESH_STALE_MS = 55_000;
const SWITCH_FADE_MS = 3000;
const SWITCH_REMOVE_MS = 3600;
const RPC_TIMEOUT_MS = 8000;

export interface MetreMemoryStats {
  readonly ok?: boolean;
  readonly count: number | null;
  readonly key: string;
  readonly folder: string;
  readonly name: string;
  readonly byCategory: Readonly<Record<string, number>>;
  readonly known: number;
  readonly sessionKey?: string;
}

export type MetreCatMemoryRpc = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

export interface MetreCatMemoryTarget {
  document: Document;
  innerHeight?: number;
  Pinkie?: Record<string, unknown>;
  addEventListener(
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ): void;
  matchMedia?: (query: string) => { matches: boolean };
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
  [key: string]: unknown;
}

export interface MetreCatMemoryApi {
  readonly version: 1;
  getMemory(): MetreMemoryStats;
  refresh(sessionKey?: string, flash?: boolean): Promise<void>;
  togglePopover(): void;
  dispose(): void;
}

export function isMetreSessionKey(key: unknown): key is string {
  return typeof key === "string" && key.startsWith("agent:metre:");
}

export function formatMemorySwitchMessage(
  next: Pick<MetreMemoryStats, "name" | "folder">,
  previousCount: number | null | undefined,
): string {
  const dest = next.name || next.folder || "没绑文件夹";
  return `已换到 ${dest}，上一个项目的 ${previousCount || 0} 条记忆不会带进来`;
}

function emptyMemory(): MetreMemoryStats {
  return {
    count: null,
    key: "",
    folder: "",
    name: "",
    byCategory: {},
    known: 0,
  };
}

function resolveRpc(
  target: MetreCatMemoryTarget,
  explicitRpc?: MetreCatMemoryRpc,
): MetreCatMemoryRpc | null {
  if (explicitRpc) {
    return explicitRpc;
  }
  const nativeRpc = target.Pinkie?.nativeRpc as { request?: unknown } | undefined;
  if (typeof nativeRpc?.request === "function") {
    const requestFn = nativeRpc.request as MetreCatMemoryRpc;
    return (method, params, timeoutMs) => requestFn.call(nativeRpc, method, params, timeoutMs);
  }
  const legacySidebar = Reflect.get(target, LEGACY_SIDEBAR) as { gwRequest?: unknown } | undefined;
  if (typeof legacySidebar?.gwRequest === "function") {
    const gwRequestFn = legacySidebar.gwRequest as MetreCatMemoryRpc;
    return (method, params, timeoutMs) =>
      gwRequestFn.call(legacySidebar, method, params, timeoutMs);
  }
  return null;
}

export function startMetreCatMemory(
  target: MetreCatMemoryTarget,
  options: { now?: () => number; rpc?: MetreCatMemoryRpc } = {},
): MetreCatMemoryApi | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  if (
    (Object.hasOwn(target, LEGACY_METRE_CAT) && !isNativeMetreCatOwner(target)) ||
    doc.querySelector(".pk-metre-mem")
  ) {
    return null;
  }
  const pinkie = (target.Pinkie ??= {});
  if (pinkie.metreCatMemory) {
    return null;
  }

  const now = options.now ?? Date.now;
  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const reduced = () => metreCatReducedMotion(target);

  let chip: HTMLButtonElement | null = null;
  let pop: HTMLDivElement | null = null;
  let memory: MetreMemoryStats = emptyMemory();
  let memoryFor = "";
  let memoryAt = 0;
  let wasActive = false;
  let disposed = false;

  const offs: Array<() => void> = [];
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  const scheduleTimeout = (fn: () => void, ms: number): void => {
    const handle = target.setTimeout(() => {
      pendingTimers.delete(handle);
      if (!disposed) {
        fn();
      }
    }, ms);
    pendingTimers.add(handle);
  };

  const on = (
    host: Pick<EventTarget, "addEventListener" | "removeEventListener">,
    type: string,
    listener: EventListener,
    opts?: AddEventListenerOptions | boolean,
  ): void => {
    host.addEventListener(type, listener, opts);
    offs.push(() => host.removeEventListener(type, listener, opts));
  };

  const buildKnownBar = (): HTMLSpanElement => {
    const bar = doc.createElement("span");
    bar.className = "pk-metre-known";
    for (const [name, label] of Object.entries(METRE_MEMORY_CATEGORIES)) {
      const cell = doc.createElement("i");
      const count = memory.byCategory[name] || 0;
      cell.className = count ? "is-on" : "";
      cell.title = `${label}：${count ? `${count} 条` : "还没了解"}`;
      bar.append(cell);
    }
    return bar;
  };

  const fillPop = (): void => {
    if (!pop) {
      return;
    }
    pop.replaceChildren();
    const head = doc.createElement("div");
    head.className = "pk-metre-pop__head";
    head.textContent = memory.folder
      ? `现在用的是：${memory.name || memory.folder}`
      : "现在没绑文件夹";
    head.title = memory.folder || "";
    const meta = doc.createElement("div");
    meta.className = "pk-metre-pop__meta";
    meta.textContent = `${memory.count ?? 0} 条 · 了解了 ${memory.known || 0} / 9 类`;
    pop.append(head, meta, buildKnownBar());
  };

  const togglePopover = (): void => {
    if (disposed || !chip) {
      return;
    }
    if (!pop) {
      pop = doc.createElement("div");
      pop.className = "pk-metre-pop";
      pop.hidden = true;
      doc.body.append(pop);
      on(doc, "click", (event) => {
        if (pop && !pop.hidden && event.target instanceof Node && !pop.contains(event.target)) {
          pop.hidden = true;
        }
      });
    }
    if (!pop.hidden) {
      pop.hidden = true;
      return;
    }
    fillPop();
    const rect = chip.getBoundingClientRect();
    const viewHeight = typeof target.innerHeight === "number" ? target.innerHeight : 800;
    pop.style.left = `${Math.max(8, rect.left)}px`;
    pop.style.bottom = `${Math.max(8, viewHeight - rect.top + 8)}px`;
    pop.hidden = false;
  };

  const mountChip = (): boolean => {
    if (disposed || !isMetre()) {
      return false;
    }
    const body = doc.querySelector(".pk-run__body");
    if (!body) {
      return false;
    }
    const foreign = [...doc.querySelectorAll(".pk-metre-mem")].some((el) => el !== chip);
    if (foreign) {
      dispose();
      return false;
    }
    if (chip && chip.isConnected && chip.parentElement === body) {
      return true;
    }
    // A run-body replacement is a new presentation surface. The legacy
    // controller creates a hidden chip there; it never moves a previously
    // visible chip (and its cached count) into the new run body.
    chip?.remove();
    chip = doc.createElement("button");
    chip.type = "button";
    chip.className = "pk-metre-mem";
    chip.hidden = true;
    chip.addEventListener("click", (event) => {
      event.stopPropagation();
      togglePopover();
    });
    body.prepend(chip);
    return true;
  };

  const renderChip = (flash: boolean): void => {
    if (!chip?.isConnected || !isMetre()) {
      return;
    }
    if (memory.count == null) {
      chip.hidden = true;
      return;
    }
    chip.hidden = false;
    chip.textContent = `◆ ${memory.count}`;
    chip.title = memory.folder ? `项目记忆：${memory.folder}` : "项目记忆：没绑文件夹";
    chip.setAttribute("aria-label", `项目记忆 ${memory.count} 条`);
    if (flash && !reduced()) {
      chip.classList.remove("is-flash");
      void chip.offsetWidth;
      chip.classList.add("is-flash");
    }
    if (pop && !pop.hidden) {
      fillPop();
    }
  };

  const announceSwitch = (next: MetreMemoryStats, previousCount: number | null): void => {
    const host = doc.querySelector(".pk-run");
    if (!host) {
      return;
    }
    const note = doc.createElement("div");
    note.className = "pk-metre-switch";
    note.setAttribute("role", "status");
    note.textContent = formatMemorySwitchMessage(next, previousCount);
    host.append(note);
    scheduleTimeout(() => note.classList.add("is-out"), SWITCH_FADE_MS);
    scheduleTimeout(() => note.remove(), SWITCH_REMOVE_MS);
  };

  const refreshStats = async (key = memoryFor, flash = false): Promise<void> => {
    if (disposed || !isMetreSessionKey(key)) {
      return;
    }
    const callRpc = resolveRpc(target, options.rpc);
    if (!callRpc) {
      return;
    }
    memoryFor = key;
    memoryAt = now();
    try {
      const raw = (await callRpc(
        "pinkie.metre.memory",
        { sessionKey: key, action: "stats" },
        RPC_TIMEOUT_MS,
      )) as Partial<MetreMemoryStats> | null | undefined;
      if (disposed || !raw || raw.ok === false || memoryFor !== key) {
        return;
      }
      const next: MetreMemoryStats = {
        ...(raw.ok === true ? { ok: true } : {}),
        count: typeof raw.count === "number" ? raw.count : null,
        key: typeof raw.key === "string" ? raw.key : "",
        folder: typeof raw.folder === "string" ? raw.folder : "",
        name: typeof raw.name === "string" ? raw.name : "",
        byCategory:
          raw.byCategory && typeof raw.byCategory === "object" ? { ...raw.byCategory } : {},
        known: typeof raw.known === "number" ? raw.known : 0,
        sessionKey: key,
      };
      const switched = Boolean(memory.key && next.key !== memory.key && memory.sessionKey === key);
      const before = memory.count;
      memory = next;
      // A stats reply is not a mount trigger. If run-view arrived before the
      // run body existed, the count stays cached until a later refresh; a
      // reply must not cause a premature chip to appear.
      renderChip(flash || (before !== null && before !== next.count));
      if (switched) {
        announceSwitch(next, before);
      }
    } catch {
      // Gateway unavailable: keep chip hidden until stats succeed.
    }
  };

  const intervalId = target.setInterval(() => {
    if (!disposed && isMetre() && memoryFor && !doc.hidden && now() - memoryAt > REFRESH_STALE_MS) {
      void refreshStats(memoryFor, false);
    }
  }, REFRESH_INTERVAL_MS);

  on(target, "pinkie:run-view", (event) => {
    if (!isMetre()) {
      return;
    }
    const detail =
      (event as CustomEvent<{ key?: string; live?: { active?: boolean } }>).detail ?? {};
    const active = Boolean(detail.live?.active);
    const started = active && !wasActive;
    const ended = wasActive && !active;
    wasActive = active;
    mountChip();
    if (detail.key !== memoryFor || started || ended) {
      void refreshStats(detail.key, started);
    }
  });

  on(target, "pinkie:gateway-event", (event) => {
    const detail = (
      event as CustomEvent<{
        payload?: { stream?: string; data?: { phase?: string; name?: string; toolName?: string } };
      }>
    ).detail;
    const payload = detail?.payload;
    const data = payload?.data;
    const toolName = String(data?.name || data?.toolName || "");
    if (payload?.stream === "tool" && data?.phase === "result" && toolName === "metre_memory") {
      void refreshStats(memoryFor, true);
    }
  });

  on(target, "laolao:modechange", () => {
    if (!isMetre()) {
      if (pop) {
        pop.hidden = true;
      }
    }
  });

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    target.clearInterval(intervalId);
    for (const handle of pendingTimers) {
      target.clearTimeout(handle);
    }
    pendingTimers.clear();
    for (const off of offs.splice(0)) {
      off();
    }
    chip?.remove();
    pop?.remove();
    chip = null;
    pop = null;
    if (pinkie.metreCatMemory === api) {
      delete pinkie.metreCatMemory;
    }
  };

  const api: MetreCatMemoryApi = Object.freeze({
    version: 1,
    getMemory: () => ({ ...memory, byCategory: { ...memory.byCategory } }),
    // Explicit native callers can request a refresh for an existing run body;
    // event-driven installation only happens on the run-view edge above.
    refresh: (key?: string, flash = false) => {
      if (isMetreSessionKey(key ?? memoryFor)) {
        mountChip();
      }
      return refreshStats(key, flash);
    },
    togglePopover,
    dispose,
  });

  pinkie.metreCatMemory = api;
  return api;
}

/**
 * Waits until DOMContentLoaded (after deferred legacy injections) before mounting.
 */
export function installMetreCatMemory(
  target: MetreCatMemoryTarget = globalThis as unknown as MetreCatMemoryTarget,
): () => void {
  const doc = target.document;
  if (!doc) {
    return () => {};
  }
  let boot: MetreCatMemoryApi | null = null;
  if (doc.readyState === "complete") {
    boot = startMetreCatMemory(target);
    return () => boot?.dispose();
  }
  let started = false;
  const go = () => {
    if (started) {
      return;
    }
    started = true;
    doc.removeEventListener("DOMContentLoaded", go);
    target.removeEventListener("load", go);
    boot = startMetreCatMemory(target);
  };
  doc.addEventListener("DOMContentLoaded", go);
  target.addEventListener("load", go);
  return () => {
    started = true;
    doc.removeEventListener("DOMContentLoaded", go);
    target.removeEventListener("load", go);
    boot?.dispose();
  };
}
