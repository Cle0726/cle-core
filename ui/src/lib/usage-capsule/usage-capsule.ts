// Control UI module implements the top-bar cumulative usage capsule.
//
// Ported from `usage-capsule.js` (legacy inline script, laolao top-bar usage
// chips). All DOM access, the fetch transport, the wall-clock, and the
// element-resize watcher are injected via {@link UsageCapsuleDeps} so this
// module touches no globals on import. `createUsageCapsule(deps)` returns a
// handle with explicit `mount`/`refresh`/`dispose`; nothing runs until
// `mount()` is called, and the caller drives the refresh cadence — the
// legacy 15s/1s `domWatch.poll` timers and the header-mutation-driven
// rebuild are gone; call `refresh()` on whatever schedule the host wants.

/* 仅兼容旧版统计的展示系数，不是模型真实单价；新版优先显示统计源估算。 */
export interface UsageCapsulePricingTier {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const PRICING: Record<string, UsageCapsulePricingTier> = {
  default: { input: 0.2, output: 1.5, cacheRead: 0.02, cacheWrite: 0 },
};

export const pricingEnabled = Object.values(PRICING).some(
  (p) => p.input > 0 || p.output > 0 || p.cacheRead > 0 || p.cacheWrite > 0,
);

export function fmtTok(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) {
    return "—";
  }
  if (n >= 1e9) {
    return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  }
  if (n >= 1e6) {
    return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  }
  if (n >= 1e3) {
    return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  }
  return String(Math.round(n));
}

export function fmtCost(usd: number): string {
  return "$" + (usd >= 0.01 ? usd.toFixed(2) : usd.toFixed(4));
}

export function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

export function pick(source: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return null;
}

// Mirrors the source's `merged(key)` closure exactly: when `base` is finite
// the result is `base` *plus* any finite `extra` — not a straight
// either/or pick between the two — and `extra` only stands alone when
// `base` itself is null.
export function mergeStat(base: number | null, extra: number | null): number | null {
  return base == null ? extra : base + (extra ?? 0);
}

export interface UsageCapsuleSummary {
  input: number;
  output: number;
  cacheRead: number;
  hasCache: boolean;
}

export function summarize(payload: unknown): UsageCapsuleSummary {
  const container = payload as { sessions?: unknown[]; items?: unknown[] } | null | undefined;
  const arr = (container && (container.sessions ?? container.items)) || [];
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let hasCache = false;
  for (const entry of arr) {
    const s = (entry ?? {}) as Record<string, unknown>;
    input += num((s.inputTokens as number | undefined) ?? s.input);
    output += num((s.outputTokens as number | undefined) ?? s.output);
    const cr = pick(s, ["cacheRead", "cacheReadTokens", "cache_read_input_tokens"]);
    if (cr != null) {
      hasCache = true;
    }
    cacheRead += num(cr);
  }
  return { input, output, cacheRead, hasCache };
}

/* ───────── DI controller ───────── */

/** Mirrors the source's global sidebar bridge lookup: read-only, optional. */
export interface UsageCapsuleSidebar {
  /** `timeoutMs` is optional: the source calls `sessions.list` without one. */
  gwRequest?(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
}

export interface UsageCapsuleDeps {
  doc: Document;
  /** `fetch(path, init)` shape — pass the global `fetch` or a test double. */
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Defaults to `performance.now` (falls back to `Date.now`), as in the source. Used for link latency. */
  clock?(): number;
  /**
   * Wall-clock for the live-generation duration. Defaults to `deps.clock`
   * when only that is injected (so tests driving `clock` keep working),
   * otherwise to `Date.now`, as in the source.
   */
  now?(): number;
  /** Replaces the source's global `$sidebar()` lookup. Read-only. */
  sidebar?: UsageCapsuleSidebar;
  /**
   * Replaces the source's global element-resize watcher. When omitted, the
   * capsule skips fit observation entirely (no global fallback).
   */
  observeResize?: (target: Element, cb: () => void) => { disconnect(): void };
}

export interface UsageCapsuleView {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  cost: number | null;
  persistent: boolean;
  costNote: string;
  stale: boolean;
  sourceUpdatedAt: number | null;
  quota: string | null;
  quotaNote: string;
  requests: number | null;
  successRate: number | null;
  source: string;
}

export interface UsageChipDef {
  key: string;
  label: string;
  cls?: string;
  naWhenNull?: boolean;
}

export interface UsageChipDom {
  el: HTMLSpanElement;
  labelEl: HTMLSpanElement;
  valueEl: HTMLSpanElement;
  key: string;
  def: UsageChipDef;
}

export interface UsageCapsuleHandle {
  /** Builds the capsule DOM and appends it to `parent`. Rebuilds it when a header re-render detached it. */
  mount(parent: HTMLElement): void;
  /** Fetches stats and re-renders. Safe to call repeatedly; re-entrant calls while one is in flight are no-ops, matching the source's `refreshing` guard. */
  refresh(): Promise<void>;
  /** Detaches the capsule and stops it from responding to further `refresh()` calls. Safe to call more than once. */
  dispose(): void;
  /** Re-renders the chips from the last fetched view (legacy `__laolaoUsage.render`). */
  render(): void;
  /** Re-reads the live-generation state from the document (legacy 1s poll body). */
  syncLive(): void;
  /** Updates only the `runtime` chip; works before the first successful refresh. */
  updateRuntimeChip(): void;
  /** Queues a fit pass that hides overflowing chips. */
  fit(): void;
  readonly view: UsageCapsuleView | null;
  readonly chips: readonly UsageChipDom[] | null;
  readonly link: { online: boolean; latency: number | null };
}

type ChipDef = UsageChipDef;
type Chip = UsageChipDom;

// Order and labels verbatim from the source's `CHIP_DEFS`.
const CHIP_DEFS: readonly ChipDef[] = [
  { key: "input", label: "输入" },
  { key: "output", label: "输出" },
  { key: "cacheRead", label: "缓存读", naWhenNull: true },
  { key: "runtime", label: "链路", cls: "laolao-usage__chip--runtime" },
  { key: "cost", label: "累计估算", cls: "laolao-usage__chip--cost", naWhenNull: true },
];

async function fetchJson(
  doFetch: UsageCapsuleDeps["fetch"],
  path: string,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await doFetch(path, { cache: "no-store" });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function costOf(v: UsageCapsuleView): number | null {
  if (v.persistent) {
    return v.cost;
  }
  if (typeof v.cost === "number" && Number.isFinite(v.cost)) {
    return v.cost;
  }
  if (!pricingEnabled) {
    return null;
  }
  const p = PRICING.default;
  return (
    ((v.input ?? 0) / 1e6) * p.input +
    ((v.output ?? 0) / 1e6) * p.output +
    (num(v.cacheRead) / 1e6) * p.cacheRead
  );
}

// Mirrors the source's module-level `clock` helper exactly (performance.now
// when available, Date.now otherwise) so the default behaves the same way
// whether or not a `deps.clock` override is supplied.
function defaultClock(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

interface RuntimeSnapshot {
  text: string;
  state: "live" | "online" | "offline";
}

function runtimeSnapshotOf(
  liveActive: boolean,
  liveStartedAt: number,
  linkOnline: boolean,
  linkLatency: number | null,
  now: number,
): RuntimeSnapshot {
  if (liveActive) {
    return {
      text: `生成 ${Math.max(1, Math.floor((now - liveStartedAt) / 1000))}s`,
      state: "live",
    };
  }
  if (linkOnline && linkLatency != null) {
    return { text: `在线 ${linkLatency}ms`, state: "online" };
  }
  return { text: "待连接", state: "offline" };
}

// Mirrors the source's inline title string built at the end of `render()`,
// verbatim text and conditions.
export function buildUsageTitle(view: UsageCapsuleView, cost: number | null): string {
  return [
    `${view.source}：输入 ${fmtTok(view.input)} · 输出 ${fmtTok(view.output)}` +
      (view.cacheRead != null ? ` · 缓存读 ${fmtTok(view.cacheRead)}` : ""),
    view.requests != null
      ? `请求 ${view.requests} 次` +
        (view.successRate != null ? ` · 成功率 ${view.successRate}%` : "")
      : null,
    view.quota
      ? `上游额度 ${view.quota}${view.quotaNote ? "（" + view.quotaNote + "）" : ""}`
      : "上游额度未知",
    cost != null
      ? `累计估算 ${fmtCost(cost)}（${view.costNote || "按内置展示系数计算，不是实际账单"}）`
      : "费用未知，不虚构金额",
    view.persistent ? "累计记录保存在本机，重启不清零；重复刷新不重复累加。" : null,
    view.stale ? "统计源暂不可用，显示最后保存的累计值。" : null,
    view.sourceUpdatedAt
      ? "统计源更新时间：" + new Date(view.sourceUpdatedAt).toLocaleString()
      : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
}

function createChip(doc: Document, def: ChipDef): Chip {
  const el = doc.createElement("span");
  el.className = "laolao-usage__chip" + (def.cls ? " " + def.cls : "");
  el.dataset.usageKey = def.key;
  el.setAttribute("draggable", "false");
  const labelEl = doc.createElement("span");
  labelEl.className = "laolao-usage__label";
  labelEl.textContent = def.label;
  const valueEl = doc.createElement("span");
  valueEl.className = "laolao-usage__value";
  el.append(labelEl, doc.createTextNode("\u00a0"), valueEl);
  return { el, labelEl, valueEl, key: def.key, def };
}

// Order in which chips are progressively hidden when the capsule (or its
// `.chat-pane__header` ancestor) overflows. Verbatim from the source.
const FIT_HIDE_ORDER = ["cacheRead", "output", "input", "runtime"] as const;

export function createUsageCapsule(deps: UsageCapsuleDeps): UsageCapsuleHandle {
  const { doc } = deps;
  const clock = deps.clock ?? defaultClock;
  const now: () => number = deps.now ?? deps.clock ?? (() => Date.now());
  const win = doc.defaultView;

  let wrap: HTMLDivElement | null = null;
  let chips: Chip[] | null = null;
  let view: UsageCapsuleView | null = null;
  let refreshing = false;
  let linkOnline = false;
  let linkLatency: number | null = null;
  let liveActive = false;
  let liveStartedAt = 0;
  const prevRaw: Record<string, number | null> = {};
  let fitFrame = 0;
  let fitObserver: { disconnect(): void } | null = null;
  let disposed = false;

  function fitChips(): void {
    fitFrame = 0;
    if (!wrap?.isConnected || !chips) {
      return;
    }
    const header = wrap.closest(".chat-pane__header");
    if (!header) {
      return;
    }
    for (const chip of chips) {
      chip.el.removeAttribute("data-fit-hidden");
    }
    const clipped = (): boolean =>
      wrap!.scrollWidth > wrap!.clientWidth + 1 || header.scrollWidth > header.clientWidth + 1;
    for (const key of FIT_HIDE_ORDER) {
      if (!clipped()) {
        break;
      }
      chips.find((chip) => chip.key === key)?.el.setAttribute("data-fit-hidden", "");
    }
  }

  function queueFit(): void {
    if (!win) {
      return;
    }
    if (fitFrame) {
      win.cancelAnimationFrame(fitFrame);
    }
    fitFrame = win.requestAnimationFrame(fitChips);
  }

  function observeHeader(header: Element): void {
    fitObserver?.disconnect();
    fitObserver = deps.observeResize ? deps.observeResize(header, queueFit) : null;
  }

  // 取消上一次未播完的脉冲动画，避免同一个 chip 上的动画互相叠加。
  const pulseAnimations = new WeakMap<HTMLElement, Animation>();

  function pulse(el: HTMLElement): void {
    if (win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    if (el.closest(".laolao-usage--live")) {
      return;
    }
    pulseAnimations.get(el)?.cancel();
    if (typeof el.animate !== "function") {
      return;
    }
    const animation = el.animate(
      [
        { transform: "scale(1)" },
        {
          transform: "scale(1.18)",
          background: "var(--accent, #e94f91)",
          color: "#ffffff",
          boxShadow: "0 0 0 4px var(--accent-glow, rgba(233, 79, 145, 0.2))",
          offset: 0.35,
        },
        { transform: "scale(1)" },
      ],
      { duration: 600, easing: "ease-out" },
    );
    pulseAnimations.set(el, animation);
  }

  // 只刷新“链路”chip；还没取到统计（view 为空）时也能显示在线/生成状态。
  function updateRuntimeChip(): void {
    const chip = chips?.find((c) => c.key === "runtime");
    if (!chip) {
      return;
    }
    const runtime = runtimeSnapshotOf(liveActive, liveStartedAt, linkOnline, linkLatency, now());
    if (chip.valueEl.textContent !== runtime.text) {
      chip.valueEl.textContent = runtime.text;
      queueFit();
    }
    if (chip.el.dataset.state !== runtime.state) {
      chip.el.dataset.state = runtime.state;
    }
  }

  // 源里由独立的 1s domWatch.poll 驱动；本模块没有自己的计时器，
  // 由调用方驱动的 refresh() 在每次取数前先同步一次直播状态。
  function syncLive(): void {
    const live = Boolean(doc.querySelector(".chat-send-btn--stop, #jobs .job"));
    if (live !== liveActive) {
      liveActive = live;
      liveStartedAt = live ? now() : 0;
      wrap?.classList.toggle("laolao-usage--live", live);
    }
    updateRuntimeChip();
  }

  function mount(parent: HTMLElement): void {
    // The preferred header can change while the old one is still connected.
    // Keep a single capsule and retarget its fit observer to the new header.
    if (wrap?.isConnected) {
      if (!parent.isConnected || parent.contains(wrap)) {
        return;
      }
      parent.appendChild(wrap);
      observeHeader(parent);
      queueFit();
      return;
    }
    wrap?.remove();
    wrap = doc.createElement("div");
    wrap.className = "laolao-usage";
    wrap.classList.toggle("laolao-usage--live", liveActive);
    chips = CHIP_DEFS.map((def) => createChip(doc, def));
    for (const chip of chips) {
      wrap.appendChild(chip.el);
    }
    parent.appendChild(wrap);
    observeHeader(parent);
    if (view) {
      render();
    }
  }

  function render(): void {
    if (!chips || !wrap || !view) {
      return;
    }
    const cost = costOf(view);
    const runtime = runtimeSnapshotOf(liveActive, liveStartedAt, linkOnline, linkLatency, now());
    const values: Record<
      string,
      { text: string; raw: number | null; state?: RuntimeSnapshot["state"] }
    > = {
      input: { text: fmtTok(view.input), raw: view.input },
      output: { text: fmtTok(view.output), raw: view.output },
      cacheRead: {
        text: view.cacheRead != null ? fmtTok(view.cacheRead) : "—",
        raw: view.cacheRead,
      },
      runtime: { text: runtime.text, raw: null, state: runtime.state },
      cost: { text: cost != null ? fmtCost(cost) : "—", raw: cost },
    };

    let needsFit = false;
    for (const chip of chips) {
      const v = values[chip.key];
      if (!v) {
        continue;
      }
      const prev = prevRaw[chip.key];
      const increased = typeof v.raw === "number" && typeof prev === "number" && v.raw > prev;
      const changed = chip.valueEl.textContent !== v.text;
      if (changed) {
        chip.valueEl.textContent = v.text;
        needsFit = true;
      }
      if (increased) {
        pulse(chip.el);
      }
      if (chip.key === "runtime" && v.state && chip.el.dataset.state !== v.state) {
        chip.el.dataset.state = v.state;
      }
      if (chip.def.naWhenNull) {
        chip.el.classList.toggle("laolao-usage__chip--na", v.raw == null);
      }
      prevRaw[chip.key] = v.raw;
    }

    if (needsFit) {
      queueFit();
    }

    const title = buildUsageTitle(view, cost);
    if (wrap.title !== title) {
      wrap.title = title;
    }
  }

  async function refresh(): Promise<void> {
    if (refreshing || disposed) {
      return;
    }
    refreshing = true;
    syncLive();
    const startedAt = clock();
    try {
      const partyPage = Boolean(doc.getElementById("party-usage"));
      const [fileStats, liveRuntime] = await Promise.all([
        fetchJson(deps.fetch, partyPage ? "/api/usage" : "/laolao-stats.json"),
        !partyPage && deps.sidebar?.gwRequest
          ? deps.sidebar.gwRequest("pinkie.usage.get", {}, 5000).catch(() => null)
          : null,
      ]);
      if (disposed) {
        return;
      }
      const liveRecord = liveRuntime as Record<string, unknown> | null;
      // A packaged macOS App cannot rewrite JSON inside its signed bundle.
      // Keep its build-time aggregate as a floor and merge newer live RPC
      // counters without double counting them.
      const stats: Record<string, unknown> | null =
        !partyPage && fileStats && liveRecord
          ? {
              ...fileStats,
              ...Object.fromEntries(
                ["input", "output", "cacheRead", "cacheWrite", "requests", "cost"].map((key) => [
                  key,
                  Number.isFinite(fileStats[key]) || Number.isFinite(liveRecord[key])
                    ? Math.max(Number(fileStats[key]) || 0, Number(liveRecord[key]) || 0)
                    : null,
                ]),
              ),
              quota: fileStats.quota || liveRecord.quota || null,
              quotaNote: fileStats.quotaNote || liveRecord.quotaNote || "",
              updatedAt: Math.max(
                Number(fileStats.updatedAt) || 0,
                Number(liveRecord.updatedAt) || 0,
              ),
              sourceUpdatedAt: Math.max(
                Number(fileStats.sourceUpdatedAt) || 0,
                Number(liveRecord.updatedAt) || 0,
              ),
              runtimeIncluded: true,
            }
          : fileStats || liveRecord;

      if (stats && (stats.scope === "lifetime" || Number.isFinite(stats.input))) {
        const runtime = stats.runtimeIncluded ? null : liveRecord;
        const merged = (key: string): number | null => {
          const base = Number.isFinite(stats[key]) ? (stats[key] as number) : null;
          const extra = runtime && Number.isFinite(runtime[key]) ? (runtime[key] as number) : null;
          return mergeStat(base, extra);
        };
        view = {
          input: merged("input"),
          output: merged("output"),
          cacheRead: merged("cacheRead"),
          cacheWrite: merged("cacheWrite"),
          cost: merged("cost"),
          persistent: stats.scope === "lifetime",
          costNote: (stats.costNote as string) || "按内置展示系数估算，不是实际账单或余额",
          stale: Boolean(stats.stale),
          sourceUpdatedAt: (stats.sourceUpdatedAt as number) ?? null,
          quota: (stats.quota as string) || null,
          quotaNote: (stats.quotaNote as string) || "",
          requests: (stats.requests as number) || null,
          successRate: (stats.successRate as number) ?? null,
          source: runtime
            ? "本机全模型累计 · 展示估算"
            : (stats.source as string) ||
              (stats.scope === "daily" ? "今日 · C.le 本地统计" : "累计 · C.le 本地统计"),
        };
      } else {
        const [quotaFile, payload] = await Promise.all([
          fetchJson(deps.fetch, "/laolao-quota.json"),
          deps.sidebar?.gwRequest ? deps.sidebar.gwRequest("sessions.list", { limit: 1000 }) : null,
        ]);
        if (disposed) {
          return;
        }
        const summary = summarize(payload);
        const quotaNote = (quotaFile && (quotaFile.note as string)) || "";
        view = {
          input: summary.input,
          output: summary.output,
          cacheRead: summary.hasCache ? summary.cacheRead : null,
          cacheWrite: null,
          cost: null,
          persistent: false,
          costNote: "",
          stale: false,
          sourceUpdatedAt: null,
          quota:
            quotaFile && quotaFile.value && !/示例/.test(quotaNote)
              ? String(quotaFile.value)
              : null,
          quotaNote,
          requests: null,
          successRate: null,
          source: "累计 · 网关会话",
        };
      }
      linkOnline = Boolean(view);
      linkLatency = linkOnline ? Math.max(0, Math.round(clock() - startedAt)) : null;
      render();
    } catch {
      if (disposed) {
        return;
      }
      linkOnline = false;
      linkLatency = null;
      updateRuntimeChip();
    } finally {
      refreshing = false;
    }
  }

  function dispose(): void {
    disposed = true;
    fitObserver?.disconnect();
    fitObserver = null;
    if (fitFrame && win) {
      win.cancelAnimationFrame(fitFrame);
    }
    fitFrame = 0;
    wrap?.remove();
    wrap = null;
    chips = null;
    view = null;
  }

  function fit(): void {
    queueFit();
  }

  return {
    mount,
    refresh,
    dispose,
    render,
    syncLive,
    updateRuntimeChip,
    fit,
    get view() {
      return view;
    },
    get chips() {
      return chips;
    },
    get link() {
      return { online: linkOnline, latency: linkLatency };
    },
  };
}
