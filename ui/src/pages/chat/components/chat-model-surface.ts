// K6 model-picker part 2: the Pinkie model-list surface (search, brand tabs, 常用模型
// order, context labels, empty state, keyboard) rendered natively inside the combined
// picker. Ported from `laolao-model-picker.js` `syncCatalogSurface` and its handlers;
// the decisions live in `lib/model-picker/catalog-surface.ts`.
//
// Only in the Pinkie shell (`<html data-laolao-mode>`): the stock Control UI keeps its
// provider-grouped list. The markup keeps the injection's class / data names so its
// stylesheet — still loaded for the reasoning-slider half — paints it unchanged. The
// injection steps aside per call while `window.Pinkie.modelPickerSurface` is set.
import { html, nothing, type TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";
import {
  RECENT_MODELS_KEY,
  recentModels,
  type RecentStorage,
} from "../../../lib/model-picker/catalog-order.ts";
import {
  brandIconStyle,
  searchKeyTarget,
  surfaceRecentOrder,
  surfaceView,
  tabKeyTarget,
  type SurfaceRow,
  type SurfaceRowView,
  type SurfaceView,
} from "../../../lib/model-picker/catalog-surface.ts";

export const NATIVE_SURFACE_KEY = "modelPickerSurface";

type SurfaceState = {
  brand: string;
  query: string;
  highlighted: string | null;
  keyboard: boolean;
  remembered: string | null;
};

const states = new Map<string, SurfaceState>();

function stateFor(sessionKey: string): SurfaceState {
  let state = states.get(sessionKey);
  if (!state) {
    state = { brand: "common", query: "", highlighted: null, keyboard: false, remembered: null };
    states.set(sessionKey, state);
  }
  return state;
}

/** Test hook: forget every picker's tab / search state. */
export function resetModelSurfaceStates(): void {
  states.clear();
}

type SurfaceHost = {
  document?: Document;
  localStorage?: RecentStorage;
  Pinkie?: unknown;
};

const hostWindow = (): SurfaceHost =>
  (typeof window === "undefined" ? {} : window) as unknown as SurfaceHost;

/** The Pinkie shell marks `<html data-laolao-mode>`; the stock Control UI never does. */
export function pinkieSurfaceActive(host: SurfaceHost = hostWindow()): boolean {
  return Boolean(host.document?.documentElement?.hasAttribute("data-laolao-mode"));
}

/**
 * Publishes `window.Pinkie.modelPickerSurface` (frozen, non-writable) so the injection's
 * list rewrite stands down. Keeps an existing `Pinkie` object and its other keys.
 */
export function publishNativeSurface(host: SurfaceHost = hostWindow()): void {
  const existing = host.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return;
  }
  const pinkie = existing ?? {};
  if (pinkie !== existing) {
    host.Pinkie = pinkie;
  }
  if (!Object.hasOwn(pinkie, NATIVE_SURFACE_KEY)) {
    Object.defineProperty(pinkie, NATIVE_SURFACE_KEY, {
      value: Object.freeze({ version: 1 }),
      enumerable: true,
      configurable: true,
    });
  }
}

function metreFavs(host: SurfaceHost, values: string[]): string[] {
  const fav = (host.Pinkie as { metre?: { fav?: { pickerFavs?: unknown } } } | undefined)?.metre
    ?.fav;
  if (typeof fav?.pickerFavs !== "function") {
    return [];
  }
  try {
    const out = (fav.pickerFavs as (values: string[]) => unknown)(values);
    return Array.isArray(out)
      ? out.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

export type ModelSurface = {
  view: SurfaceView;
  row(value: string): SurfaceRowView | undefined;
  /** Search box + brand tabs, rendered before the model browser. */
  head: TemplateResult;
  /** Empty-state line, rendered after the model browser. */
  empty: TemplateResult;
  keyboard: boolean;
  onPointerDown(): void;
};

const SEARCH_ICON = html`<svg
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  aria-hidden="true"
>
  <circle cx="10.5" cy="10.5" r="7"></circle>
  <path d="m16 16 5 5"></path>
</svg>`;

function optionButton(from: Element, value: string): HTMLButtonElement | null {
  const menu = from.closest(".chat-controls__inline-select-menu");
  for (const row of menu?.querySelectorAll<HTMLButtonElement>("[data-chat-model-option]") ?? []) {
    if (row.getAttribute("data-chat-model-option") === value) {
      return row;
    }
  }
  return null;
}

/**
 * The surface for one render of the combined picker, or null outside the Pinkie shell.
 * `confirmed` is false while a model change is drafted or saving: the recent list then
 * keeps its order (only a saved selection is remembered).
 */
export function resolveModelSurface(params: {
  sessionKey: string;
  rows: readonly SurfaceRow[];
  selected: string;
  confirmed: boolean;
  onRequestUpdate?: () => void;
  host?: SurfaceHost;
}): ModelSurface | null {
  const host = params.host ?? hostWindow();
  if (!pinkieSurfaceActive(host) || params.rows.length === 0) {
    return null;
  }
  publishNativeSurface(host);
  const state = stateFor(params.sessionKey);
  const selected = params.rows.some((row) => row.value === params.selected)
    ? params.selected
    : null;
  const recent = surfaceRecentOrder({
    rows: params.rows,
    stored: recentModels(host.localStorage),
    selected,
    confirmed: params.confirmed,
    previous: state.remembered,
  });
  if (params.confirmed) {
    if (selected) {
      state.remembered = selected;
    }
    try {
      const encoded = JSON.stringify(recent);
      if (host.localStorage?.getItem(RECENT_MODELS_KEY) !== encoded) {
        host.localStorage?.setItem(RECENT_MODELS_KEY, encoded);
      }
    } catch {
      // Browser storage can be unavailable.
    }
  }
  const view = surfaceView({
    rows: params.rows,
    selected,
    brand: state.brand,
    query: state.query,
    recent,
    favs: metreFavs(
      host,
      params.rows.map((row) => row.value),
    ),
    highlighted: state.highlighted,
  });
  state.brand = view.brand;
  const byValue = new Map(view.rows.map((row) => [row.value, row]));
  const update = () => params.onRequestUpdate?.();

  const onTabClick = (event: MouseEvent, brand: string) => {
    event.preventDefault();
    event.stopPropagation();
    state.brand = brand;
    state.highlighted = null;
    const menu = (event.currentTarget as Element).closest(".chat-controls__inline-select-menu");
    const browser = menu?.querySelector<HTMLElement>(".chat-controls__model-browser");
    if (browser) {
      browser.scrollTop = 0;
    }
    update();
  };
  const onTabKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) {
      return;
    }
    const tab = event.currentTarget as HTMLButtonElement;
    const tabs = [
      ...(tab.parentElement?.querySelectorAll<HTMLButtonElement>("[data-pinkie-model-filter]") ??
        []),
    ];
    const index = tabKeyTarget(event.key, tabs.indexOf(tab), tabs.length);
    if (index === null || !tabs[index]) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    tabs[index].focus({ preventScroll: true });
    tabs[index].click();
    tabs[index].scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  const onSearchInput = (event: Event) => {
    state.query = (event.currentTarget as HTMLInputElement).value;
    state.highlighted = null;
    update();
  };
  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
      return;
    }
    const input = event.currentTarget as HTMLInputElement;
    if (event.key === "Enter") {
      if (!view.highlighted) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      optionButton(input, view.highlighted)?.click();
      return;
    }
    const next = searchKeyTarget(view, event.key);
    if (next === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    state.highlighted = next;
    state.keyboard = true;
    optionButton(input, next)?.scrollIntoView?.({ block: "nearest" });
    update();
  };

  const head = html`
    <div class="chat-controls__model-search-wrap">
      ${SEARCH_ICON}
      <input
        type="search"
        class="chat-controls__model-search"
        placeholder="搜索模型"
        aria-label="搜索模型"
        autocomplete="off"
        .value=${state.query}
        @input=${onSearchInput}
        @keydown=${onSearchKeyDown}
        @click=${(event: MouseEvent) => event.stopPropagation()}
      />
    </div>
    <div class="pinkie-model-filters" role="group" aria-label="按模型品牌筛选，左右方向键切换">
      ${repeat(
        view.tabs,
        (tab) => tab.brand,
        (tab) => {
          const branded = !["all", "common", "crossmodel"].includes(tab.brand);
          const style = branded
            ? Object.entries(brandIconStyle(tab.brand))
                .map(([key, value]) => `${key}: ${value}`)
                .join("; ")
            : "";
          return html`<button
            type="button"
            class="pinkie-model-filter"
            data-pinkie-model-filter=${tab.brand}
            data-pinkie-brand=${branded ? tab.brand : nothing}
            style=${style || nothing}
            title=${tab.title}
            aria-label=${tab.label}
            aria-pressed=${tab.brand === view.brand ? "true" : "false"}
            @click=${(event: MouseEvent) => onTabClick(event, tab.brand)}
            @keydown=${onTabKeyDown}
          >
            ${tab.label}
          </button>`;
        },
      )}
    </div>
  `;
  const empty = html`<div class="pinkie-model-empty" role="status" ?hidden=${view.visible > 0}>
    没有匹配的模型，试试其他关键词或品牌
  </div>`;

  return {
    view,
    row: (value) => byValue.get(value),
    head,
    empty,
    keyboard: state.keyboard,
    onPointerDown: () => {
      state.keyboard = false;
    },
  };
}

/** Inline style string for a row's brand icon and its place in the flattened list. */
export function surfaceRowStyle(row: SurfaceRowView): string {
  return Object.entries({ ...brandIconStyle(row.brand), "--pinkie-model-order": String(row.order) })
    .map(([key, value]) => `${key}: ${value}`)
    .join("; ");
}
