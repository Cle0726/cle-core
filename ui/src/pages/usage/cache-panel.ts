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

/** Notes under a model whose rate is below this many hits per input token. */
export const LOW_CACHE_RATE = 0.05;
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

function renderRow(name: string, metrics: CacheMetrics) {
  const rate = metrics.rate;
  return html`
    <div class="pk-cache__row">
      <div class="pk-cache__heading">
        <strong class="pk-cache__model">${name}</strong>
        <strong class="pk-cache__rate">${formatCacheRate(rate)}</strong>
      </div>
      <div class="pk-cache__numbers">${cacheNumbersLine(metrics)}</div>
      ${rate == null
        ? nothing
        : html`<div
              class="pk-cache__bar"
              role="img"
              aria-label="缓存命中率 ${formatCacheRate(rate)}"
            >
              <span class="pk-cache__fill" style="width: ${rate * 100}%"></span>
            </div>
            ${rate < LOW_CACHE_RATE
              ? html`<p class="pk-cache__note">这个模型几乎没命中缓存</p>`
              : nothing}`}
    </div>
  `;
}

export function renderCachePanel(
  models: readonly CachePanelModel[] | null | undefined,
  options: { metre: boolean },
) {
  const list = Array.isArray(models) ? models : [];
  const total = aggregateCacheMetrics(list.map((model) => ({ totals: model.totals ?? undefined })));
  return html`
    <section class="pk-cache">
      <div class="pk-cache__title">
        <h2 class="pk-cache__heading-title">缓存命中</h2>
        <strong class="pk-cache__total">合计命中率 ${formatCacheRate(total.rate)}</strong>
      </div>
      ${options.metre
        ? nothing
        : html`<p class="pk-cache__note">
            按有缓存记录的调用计算；极少数旧记录缺字段时，网关按 0 计入。
          </p>`}
      ${list.length ? nothing : html`<p class="pk-cache__empty">暂无缓存用量数据</p>`}
      ${list.map((model) => renderRow(cacheModelName(model), cacheMetrics(model.totals ?? {})))}
    </section>
  `;
}
