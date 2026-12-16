// K6 migration of super-pinkie ui/injections/laolao-usage-cache.js (DOM half):
// the 缓存命中 panel under the usage page, the retry delay while the gateway's
// usage cache is still rebuilding. The K6-16 pure metrics (cache-rate.ts,
// cle-core#81) are registered with the enginesSync bridge in pinkie-engines.ts.
import { html, nothing } from "lit";
import {
  aggregateCacheMetrics,
  cacheMetrics,
  type CacheCountTotals,
  type CacheMetrics,
} from "./cache-rate.ts";

export type CachePanelModel = {
  provider?: string | null;
  model?: string | null;
  totals?: CacheCountTotals | null;
};

/** Retry cadence while the usage cache is rebuilding: fast, then slow. */
export const CACHE_REFRESH_FAST_MS = 5_000;
export const CACHE_REFRESH_SLOW_MS = 30_000;
export const CACHE_REFRESH_FAST_ATTEMPTS = 12;

const PENDING = new Set(["refreshing", "stale", "partial"]);

export function formatCacheCount(value: number | null | undefined): string {
  return value == null ? "—" : value.toLocaleString();
}

export function formatCacheRate(value: number | null | undefined): string {
  return value == null ? "—" : `${(value * 100).toFixed(1)}%`;
}

export function cacheModelName(model: CachePanelModel): string {
  return [model.provider, model.model].filter(Boolean).join(" / ") || "未知模型";
}

/** True while either usage response says the gateway cache is still being rebuilt. */
export function isUsageCachePending(
  statuses: ReadonlyArray<{ status?: string | null } | null | undefined>,
): boolean {
  return statuses.some((entry) => PENDING.has(String(entry?.status ?? "")));
}

/** Delay before the next automatic reload, by how many reloads already ran. */
export function cacheRefreshDelay(attempts: number): number {
  return attempts >= CACHE_REFRESH_FAST_ATTEMPTS ? CACHE_REFRESH_SLOW_MS : CACHE_REFRESH_FAST_MS;
}

type TimerHandle = ReturnType<typeof setTimeout>;

export type CacheRefreshOptions = {
  isPending: () => boolean;
  isActive: () => boolean;
  isLoading: () => boolean;
  reload: () => void;
  setTimeout?: (fn: () => void, ms: number) => TimerHandle;
  clearTimeout?: (handle: TimerHandle) => void;
};

/** The injection's scheduleRefresh: while the usage cache is rebuilding and the
 *  page is mounted, reload once per delay; stop and reset as soon as it is not. */
export function createCacheRefreshScheduler(options: CacheRefreshOptions) {
  const schedule = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = options.clearTimeout ?? ((handle) => clearTimeout(handle));
  let timer: TimerHandle | null = null;
  let attempts = 0;
  const stop = () => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
    attempts = 0;
  };
  const check = () => {
    if (!options.isPending() || !options.isActive()) {
      stop();
      return;
    }
    if (timer !== null) {
      return;
    }
    timer = schedule(() => {
      timer = null;
      if (options.isActive() && !options.isLoading()) {
        attempts += 1;
        options.reload();
      }
    }, cacheRefreshDelay(attempts));
  };
  return { check, stop, attempts: () => attempts };
}

export function cacheNumbersLine(metrics: CacheMetrics): string {
  return `总输入 ${formatCacheCount(metrics.totalInput)} · 缓存命中 ${formatCacheCount(metrics.cacheRead)} · 缓存写入 ${formatCacheCount(metrics.cacheWrite)}`;
}

type CacheRow = { name: string; metrics: CacheMetrics; rateText: string };

function renderRow({ name, metrics, rateText }: CacheRow, index: number, repeated: boolean) {
  const rate = metrics.rate;
  const rowLabel = `第 ${index + 1} 项 ${name}`.trim();
  const barLabel = `缓存命中率 ${rateText}`;
  return html`
    <div class="pk-cache__row" role="group" aria-label=${rowLabel}>
      <div class="pk-cache__heading">
        <strong class="pk-cache__model">${name}</strong>
        <strong class="pk-cache__rate">${rateText}</strong>
      </div>
      <div class="pk-cache__numbers">${cacheNumbersLine(metrics)}</div>
      ${rate == null
        ? nothing
        : html`<div
            class="pk-cache__bar"
            role="img"
            aria-label=${repeated ? `${barLabel}，${rowLabel}` : barLabel}
          >
            <span class="pk-cache__fill" style="width: ${rate * 100}%"></span>
          </div>`}
    </div>
  `;
}

// 碧琪 / Metre 都不放解释性灰字（协调者 12-07 20:52）：只留标题、数字和命中条。
export function renderCachePanel(models: readonly CachePanelModel[] | null | undefined) {
  const list = Array.isArray(models) ? models : [];
  const total = aggregateCacheMetrics(list.map((model) => ({ totals: model.totals ?? undefined })));
  // Compare the displayed percentages: different fractions can round to the same graphic name.
  const counts = new Map<string, number>();
  const rows = list.map((model) => {
    const metrics = cacheMetrics(model.totals ?? {});
    const rateText = formatCacheRate(metrics.rate);
    counts.set(rateText, (counts.get(rateText) ?? 0) + 1);
    return { name: cacheModelName(model), metrics, rateText };
  });
  return html`
    <section class="pk-cache">
      <div class="pk-cache__title">
        <h2 class="pk-cache__heading-title">缓存命中</h2>
        <strong class="pk-cache__total">合计命中率 ${formatCacheRate(total.rate)}</strong>
      </div>
      ${list.length ? nothing : html`<p class="pk-cache__empty">暂无缓存用量数据</p>`}
      ${rows.map((row, index) => renderRow(row, index, counts.get(row.rateText) !== 1))}
    </section>
  `;
}
