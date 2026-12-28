/**
 * K6 model-picker (part 2, list surface): the Pinkie model list on top of the native
 * picker — brand of each row, the brand filter tabs (常用模型 / 全部 / brands), the
 * 常用模型 order (current, Metre favourites, recent), search and the empty state.
 *
 * Ported from super-pinkie `ui/injections/laolao-model-picker.js` `syncCatalogSurface`
 * (:1448–1606) and its tab / search handlers (:1609–1677). The injection rewrote the
 * rendered rows in place; here the same decisions are computed from data and
 * `chat-model-controls.ts` renders them with the injection's class / data names, so
 * the injection's stylesheet (still loaded for the reasoning slider half) paints both.
 *
 * Pure. The reasoning slider, popup layout and the catalog fallback stay with the
 * injection until their own PR.
 */
import {
  modelBrand,
  normalizeModelLabel,
  repairModelName,
  unnamedModel,
} from "../../pages/chat/model-display.ts";
import { formatModelContext } from "./catalog-order.ts";

/** Brands that get a filter tab, in tab order; anything else is "crossmodel" (其他). */
export const SURFACE_BRANDS: readonly string[] = Object.freeze([
  "gemini",
  "openai",
  "codex",
  "deepseek",
  "minimax",
  "grok",
  "crossmodel",
  "zai",
  "kimi",
  "doubao",
  "claude",
  "alibaba",
  "mistral",
  "ollama",
  "hunyuan",
  "perplexity",
  "groq",
  "mimo",
  "stepfun",
  "antigravity",
  "workbuddy",
]);

export const BRAND_NAMES: Readonly<Record<string, string>> = Object.freeze({
  gemini: "Gemini",
  openai: "OpenAI",
  codex: "Codex",
  deepseek: "DeepSeek",
  minimax: "MiniMax",
  grok: "Grok",
  crossmodel: "其他",
  zai: "GLM",
  kimi: "Kimi",
  doubao: "豆包",
  claude: "Claude",
  alibaba: "Qwen",
  mistral: "Mistral",
  ollama: "Llama",
  hunyuan: "混元",
  perplexity: "Perplexity",
  groq: "Groq",
  mimo: "MiMo",
  stepfun: "StepFun",
  antigravity: "Antigravity",
  workbuddy: "WorkBuddy",
});

/** Single-colour icons follow the theme through a mask; the others are images. */
const MONO_BRANDS = new Set([
  "crossmodel",
  "openai",
  "codex",
  "grok",
  "groq",
  "kimi",
  "zai",
  "ollama",
  "mimo",
]);

/** Only the first slash separates the provider. Nested ids keep their namespace. */
function splitOption(value: string) {
  const slash = value.indexOf("/");
  return { provider: slash < 0 ? "" : value.slice(0, slash), id: value.slice(slash + 1) };
}

/** Brand of a `provider/id` option value (bare ids have no provider). */
export function surfaceBrand(value: string): string {
  const { provider, id } = splitOption(value);
  const brand = modelBrand(provider, id);
  return SURFACE_BRANDS.includes(brand) ? brand : "crossmodel";
}

/** The three custom properties the stylesheet reads for a brand icon. */
export function brandIconStyle(brand: string): Record<string, string> {
  const asset =
    brand === "crossmodel"
      ? "/provider-icons/ProviderIcon-crossmodel.svg"
      : `/laolao-provider-${brand}.svg`;
  const mono = MONO_BRANDS.has(brand);
  return {
    "--model-brand-mask": mono ? `url("${asset}")` : "none",
    "--model-brand-image": mono ? "none" : `url("${asset}")`,
    "--model-brand-ink": mono ? "currentColor" : "transparent",
  };
}

/** One rendered option, as the surface sees it. */
export type SurfaceRow = {
  /** `data-chat-model-option` value ("" for the default row). */
  value: string;
  label: string;
  providerLabel: string;
  /** Endpoint refs a family row stands for. */
  sources?: readonly string[];
  /** Endpoint the row really uses (a family row: the selected source, else its own ref). */
  route?: string;
  contextWindow?: number | null;
  disabled?: boolean;
};

/**
 * Row labels with the version digits joined ("5 5" → 5.5) and the date tail dropped,
 * except where dropping it would make two rows read the same.
 */
export function surfaceLabels(labels: readonly string[]): string[] {
  const plain = labels.map((label) => normalizeModelLabel(label));
  return labels.map((label, index) => {
    const collides =
      Boolean(plain[index]) && plain.filter((item) => item === plain[index]).length > 1;
    return normalizeModelLabel(repairModelName(label), collides) || repairModelName(label);
  });
}

export type SurfaceTab = { brand: string; label: string; title: string };

/** True when the option comes from Pinkie's built-in official service provider. */
export function isOfficialModel(value: string): boolean {
  return splitOption(value).provider === "official";
}

/** 常用模型, optional 官方模型, 全部 N, then one tab per non-official brand present. */
export function surfaceTabs(
  brands: readonly string[],
  named: number,
  officialCount = 0,
): SurfaceTab[] {
  const keys = officialCount > 0 ? ["common", "official", "all", ...brands] : ["common", "all", ...brands];
  return keys.map((brand) => {
    const label =
      brand === "all"
        ? `全部 ${named}`
        : brand === "common"
          ? "常用模型"
          : brand === "official"
            ? "官方模型"
            : BRAND_NAMES[brand] || "其他";
    const title =
      brand === "all"
        ? `全部 ${named} 个可选项`
        : brand === "common"
          ? "最近使用的6个模型"
          : brand === "official"
            ? `官方服务提供的 ${officialCount} 个模型`
            : label;
    return { brand, label, title };
  });
}

/**
 * The recent list to keep: the newly confirmed model first (when it changed), then the
 * stored recents mapped onto rows (a family row also answers for its sources), then the
 * selection; at most 6.
 */
export function surfaceRecentOrder(params: {
  rows: readonly SurfaceRow[];
  stored: readonly string[];
  selected: string | null;
  /** False while a selection is still being saved: nothing new is remembered. */
  confirmed: boolean;
  /** Selection already remembered by an earlier render. */
  previous?: string | null;
}): string[] {
  const { rows, selected } = params;
  const normalize = (value: string) =>
    rows.find((row) => row.value === value || (row.sources ?? []).includes(value))?.value;
  const head = selected && params.confirmed && params.previous !== selected ? [selected] : [];
  const stored = params.stored.map(normalize).filter((value): value is string => Boolean(value));
  return [...new Set([...head, ...stored, ...(selected ? [selected] : [])])].slice(0, 6);
}

export type SurfaceRowView = {
  value: string;
  brand: string;
  label: string;
  context: string;
  title: string;
  ariaLabel: string;
  /** CSS `order` inside the flattened list. */
  order: number;
  hidden: boolean;
  highlighted: boolean;
};

export type SurfaceView = {
  rows: SurfaceRowView[];
  tabs: SurfaceTab[];
  /** Active tab after falling back to 常用模型 when its brand left the list. */
  brand: string;
  visible: number;
  /** Value of the highlighted row (keyboard target), or null. */
  highlighted: string | null;
};

export function surfaceView(params: {
  rows: readonly SurfaceRow[];
  selected: string | null;
  brand: string;
  query: string;
  recent: readonly string[];
  favs?: readonly string[];
  /** Highlight carried over from the last keyboard move, if still visible. */
  highlighted?: string | null;
}): SurfaceView {
  const { rows, selected } = params;
  const query = params.query.trim().toLocaleLowerCase();
  const brands = rows.map((row) => surfaceBrand(row.value));
  const officialFlags = rows.map((row) => isOfficialModel(row.value));
  const unnamedFlags = rows.map((row) => {
    const { provider, id } = splitOption(row.value);
    return row.value !== selected && unnamedModel(id, provider);
  });
  let named = 0;
  let officialNamed = 0;
  for (let index = 0; index < rows.length; index += 1) {
    if (!unnamedFlags[index]) {
      named += 1;
      if (officialFlags[index]) {
        officialNamed += 1;
      }
    }
  }
  const present = SURFACE_BRANDS.filter((brand) =>
    rows.some((_, index) => !officialFlags[index] && !unnamedFlags[index] && brands[index] === brand),
  );
  const brand =
    ["all", "common"].includes(params.brand) ||
    (params.brand === "official" && officialNamed > 0) ||
    present.includes(params.brand)
      ? params.brand
      : "common";
  const favs = params.favs ?? [];
  const common = new Set([...favs, ...params.recent]);
  const labels = surfaceLabels(rows.map((row) => row.label));
  let visible = 0;
  const views = rows.map((row, index): SurfaceRowView => {
    const isSelected = row.value === selected;
    const order = query
      ? index
      : brand !== "common"
        ? isSelected
          ? -1
          : index
        : isSelected
          ? -1
          : favs.includes(row.value)
            ? favs.indexOf(row.value)
            : params.recent.includes(row.value)
              ? favs.length + params.recent.indexOf(row.value)
              : rows.length + favs.length + index;
    const haystack = [row.label, row.providerLabel, row.value, JSON.stringify(row.sources ?? [])]
      .join(" ")
      .toLocaleLowerCase();
    const included =
      brand === "all" ||
      (brand === "common"
        ? Boolean(query) || common.has(row.value)
        : brand === "official"
          ? officialFlags[index]
          : !officialFlags[index] && brands[index] === brand);
    const unnamed = unnamedFlags[index] ?? false;
    const hidden = unnamed || !included || Boolean(query && !haystack.includes(query));
    if (!hidden) {
      visible += 1;
    }
    const route = row.route || row.value;
    const label = labels[index] ?? row.label;
    return {
      value: row.value,
      brand: brands[index] ?? "crossmodel",
      label,
      context: formatModelContext(row.contextWindow),
      title: `模型来源：${route}`,
      ariaLabel: `${[label, row.providerLabel].filter(Boolean).join(" ")}，模型来源 ${route}`,
      order,
      hidden,
      highlighted: false,
    };
  });
  const enabled = views.filter((view, index) => !view.hidden && !rows[index]?.disabled);
  const target =
    enabled.find((view) => view.value === params.highlighted) ??
    enabled.find((view) => view.value === selected) ??
    enabled[0];
  if (target) {
    target.highlighted = true;
  }
  return {
    rows: views,
    tabs: surfaceTabs(present, named, officialNamed),
    brand,
    visible,
    highlighted: target?.value ?? null,
  };
}

/** Next tab for ←/→/Home/End (wrapping), or null for any other key. */
export function tabKeyTarget(key: string, index: number, count: number): number | null {
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return count - 1;
  }
  if (key === "ArrowLeft" || key === "ArrowRight") {
    return (index + (key === "ArrowLeft" ? -1 : 1) + count) % count;
  }
  return null;
}

/**
 * Next highlighted row for ↓/↑ in the search box, over the visible rows in display
 * order (wrapping); null for any other key or an empty list.
 */
export function searchKeyTarget(view: SurfaceView, key: string): string | null {
  if (key !== "ArrowDown" && key !== "ArrowUp") {
    return null;
  }
  const rows = view.rows.filter((row) => !row.hidden).toSorted((a, b) => a.order - b.order);
  if (!rows.length) {
    return null;
  }
  const current = rows.findIndex((row) => row.highlighted);
  const next =
    current < 0 ? 0 : (current + (key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
  return rows[next]?.value ?? null;
}
