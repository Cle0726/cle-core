// K6 model-picker part 2: the Pinkie model-list surface (search, brand tabs, 常用模型
// order, context labels, empty state, keyboard) rendered natively inside the combined
// picker. Ported from `laolao-model-picker.js` `syncCatalogSurface` and its handlers;
// the decisions live in `lib/model-picker/catalog-surface.ts`.
//
// Only the Pinkie shell without its legacy picker script gets this surface.
// The legacy view remains the sole owner when the script is installed.
import { html, noChange, nothing, type TemplateResult } from "lit";
import { AsyncDirective } from "lit/async-directive.js";
import { directive, type ElementPart } from "lit/directive.js";
import { repeat } from "lit/directives/repeat.js";
import {
  recentModels,
  rememberModel,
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
  __pinkieCompactModelPicker?: unknown;
};

const hostWindow = (): SurfaceHost =>
  (typeof window === "undefined" ? {} : window) as unknown as SurfaceHost;

/** Read the installed injection's existing sentinel; never set it from Core. */
export function pinkieSurfaceActive(host: SurfaceHost = hostWindow()): boolean {
  const doc = host.document;
  return Boolean(
    doc?.documentElement.hasAttribute("data-laolao-mode") &&
    Object.getOwnPropertyDescriptor(host, "__pinkieCompactModelPicker")?.value !== true &&
    !doc.querySelector('script[src*="laolao-model-picker.js"]'),
  );
}

export function resetModelSurfaceSearch(sessionKey: string): void {
  const state = states.get(sessionKey);
  if (state) {
    state.brand = "common";
    state.query = "";
    state.highlighted = null;
    state.keyboard = false;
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
  catalogState?: "loading" | "settled" | "unavailable";
  rows: readonly SurfaceRow[];
  selected: string;
  confirmed: boolean;
  onRequestUpdate?: () => void;
  host?: SurfaceHost;
}): ModelSurface | null {
  const host = params.host ?? hostWindow();
  if (!pinkieSurfaceActive(host)) {
    return null;
  }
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
  if (params.confirmed && selected && state.remembered !== selected) {
    state.remembered = selected;
    // The current view can start with only a fallback row or show an agent's subset.
    // Only record the selection; never write the filtered view back to shared history.
    rememberModel(host.localStorage, selected);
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
          const branded = !["all", "common", "official", "crossmodel"].includes(tab.brand);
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
  const emptyMessage =
    params.rows.length === 0
      ? params.catalogState === "loading"
        ? "正在加载模型…"
        : params.catalogState === "unavailable"
          ? "模型列表暂时不可用"
          : "暂无可选模型"
      : "没有匹配的模型，试试其他关键词或品牌";
  const empty = html`<div class="pinkie-model-empty" role="status" ?hidden=${view.visible > 0}>
    ${emptyMessage}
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

/** Bounded to the chat pane, not the window; the popup must clear the composer. */
class NativePickerLayout extends AsyncDirective {
  private menu?: HTMLElement;
  private view: "model" | "effort" = "model";
  private enabled = false;
  private events?: AbortController;
  private size?: ResizeObserver;
  private effort?: Element;
  private stopFrame?: () => void;

  render(_enabled: boolean, _view: "model" | "effort") {
    return noChange;
  }

  override update(part: ElementPart, [enabled, view]: [boolean, "model" | "effort"]) {
    this.enabled = enabled;
    this.view = view;
    if (!enabled || this.menu !== part.element) {
      this.stop();
    }
    this.menu = part.element as HTMLElement;
    if (enabled && this.isConnected) {
      this.start();
      this.position();
    }
    return noChange;
  }

  override disconnected(): void {
    this.stop();
  }

  override reconnected(): void {
    if (this.enabled) {
      this.start();
      this.position();
    }
  }

  private stop(): void {
    this.events?.abort();
    this.events = undefined;
    this.size?.disconnect();
    this.size = undefined;
    this.effort = undefined;
    this.stopFrame?.();
    this.stopFrame = undefined;
  }

  private start(): void {
    const menu = this.menu;
    const win = menu?.ownerDocument.defaultView;
    const details = menu?.closest("details");
    if (this.events || !menu || !win || !details) {
      return;
    }
    const controller = new AbortController();
    this.events = controller;
    const onLayout = () => this.position();
    details.addEventListener("toggle", onLayout, { signal: controller.signal });
    win.addEventListener("resize", onLayout, { signal: controller.signal });
    win.addEventListener("scroll", onLayout, { capture: true, signal: controller.signal });
    win.visualViewport?.addEventListener("resize", onLayout, { signal: controller.signal });
    win.visualViewport?.addEventListener("scroll", onLayout, { signal: controller.signal });
    if (typeof ResizeObserver === "function") {
      this.size = new ResizeObserver(onLayout);
      for (const target of [
        menu,
        details,
        details.closest(".agent-chat__composer-shell"),
        details.closest(".chat-main, .card.chat"),
      ]) {
        if (target) {
          this.size.observe(target);
        }
      }
    }
  }

  private position(): void {
    const menu = this.menu;
    const win = menu?.ownerDocument.defaultView;
    const details = menu?.closest("details");
    if (!menu || !win || !details?.open || this.stopFrame) {
      return;
    }
    const frame = win.requestAnimationFrame(() => {
      this.stopFrame = undefined;
      if (!details.open || !menu.isConnected) {
        return;
      }
      const composer = details.closest(".agent-chat__composer-shell");
      const pane = details.closest(".chat-main, .card.chat");
      // Lit may append the sibling after the directive's first update. Its
      // label changes width between tiers without resizing details/composer;
      // observe the actual opener once it exists so the panel follows it.
      const effortButton = details.nextElementSibling;
      if (this.effort !== effortButton) {
        if (this.effort) {
          this.size?.unobserve(this.effort);
        }
        this.effort = effortButton ?? undefined;
        if (effortButton?.matches("[data-cle-effort-trigger]")) {
          this.size?.observe(effortButton);
        }
      }
      const trigger = (
        this.view === "effort" ? details.nextElementSibling : details.firstElementChild
      )?.getBoundingClientRect();
      if (!pane || !composer || !trigger) {
        return;
      }
      const bounds = pane.getBoundingClientRect();
      const anchor = composer.getBoundingClientRect();
      const viewport = win.visualViewport;
      const vx = viewport?.offsetLeft ?? 0;
      const vy = viewport?.offsetTop ?? 0;
      const left = Math.max(vx, bounds.left) + 8;
      const right = Math.min(vx + (viewport?.width ?? win.innerWidth), bounds.right) - 8;
      const top = Math.max(vy, bounds.top) + 8;
      const bottom = Math.min(vy + (viewport?.height ?? win.innerHeight), bounds.bottom) - 8;
      const effort = this.view === "effort";
      const width = Math.max(1, Math.min(effort ? 296 : 360, right - left));
      const anchorTop = Math.min(trigger.top, anchor.top);
      const above = Math.max(0, anchorTop - top - 8);
      const below = Math.max(0, bottom - trigger.bottom - 8);
      const upward = above >= 148 || above >= below;
      const put = (name: string, pixels: number) => {
        const value = `${pixels}px`;
        if (menu.style.getPropertyValue(name) !== value) {
          menu.style.setProperty(name, value);
        }
      };
      put("--cle-picker-width", width);
      put(
        "--cle-picker-max-height",
        Math.max(1, Math.min(effort ? 200 : 360, upward ? above : below)),
      );
      menu.toggleAttribute("data-cle-popup-bounded", true);
      const height = menu.getBoundingClientRect().height;
      const x = Math.max(left, Math.min(trigger.right - width, right - width));
      const y = Math.max(
        top,
        Math.min(upward ? anchorTop - 8 - height : trigger.bottom + 8, bottom - height),
      );
      const parent = menu.offsetParent ?? details;
      const origin = parent.getBoundingClientRect();
      put("--cle-picker-left", x - origin.left + parent.scrollLeft - parent.clientLeft);
      put("--cle-picker-top", y - origin.top + parent.scrollTop - parent.clientTop);
    });
    this.stopFrame = () => win.cancelAnimationFrame(frame);
  }
}

export const nativePickerLayout = directive(NativePickerLayout);
