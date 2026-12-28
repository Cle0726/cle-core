// K6 model-picker part 2: the list surface decisions (brand, tabs, 常用模型 order, filter).
import { describe, expect, it } from "vitest";
import {
  BRAND_NAMES,
  SURFACE_BRANDS,
  brandIconStyle,
  searchKeyTarget,
  surfaceBrand,
  surfaceLabels,
  surfaceRecentOrder,
  surfaceTabs,
  surfaceView,
  tabKeyTarget,
  type SurfaceRow,
} from "./catalog-surface.ts";

const ROWS: SurfaceRow[] = [
  { value: "openai/gpt-5", label: "GPT-5", providerLabel: "OpenAI", contextWindow: 400_000 },
  { value: "openai/gpt-5-mini", label: "GPT-5 Mini", providerLabel: "OpenAI" },
  { value: "deepseek/deepseek-chat", label: "DeepSeek Chat", providerLabel: "DeepSeek" },
];

const view = (extra: Partial<Parameters<typeof surfaceView>[0]> = {}) =>
  surfaceView({
    rows: ROWS,
    selected: "openai/gpt-5",
    brand: "common",
    query: "",
    recent: ["deepseek/deepseek-chat", "openai/gpt-5"],
    ...extra,
  });
const byValue = (v: ReturnType<typeof surfaceView>) =>
  Object.fromEntries(v.rows.map((row) => [row.value, row]));

describe("brands", () => {
  it("keeps the injection's tab brands and names", () => {
    expect(SURFACE_BRANDS).toHaveLength(21);
    expect(SURFACE_BRANDS[0]).toBe("gemini");
    expect(BRAND_NAMES.crossmodel).toBe("其他");
    expect(BRAND_NAMES.alibaba).toBe("Qwen");
  });

  it("reads the brand from the option value and falls back to crossmodel", () => {
    expect(surfaceBrand("openai/gpt-5")).toBe("openai");
    expect(surfaceBrand("deepseek/deepseek-chat")).toBe("deepseek");
    expect(surfaceBrand("claude-opus-4.6")).toBe("claude");
    expect(surfaceBrand("acme/auto")).toBe("crossmodel");
  });

  it("masks single-colour icons and paints coloured ones as images", () => {
    expect(brandIconStyle("openai")).toEqual({
      "--model-brand-mask": 'url("/laolao-provider-openai.svg")',
      "--model-brand-image": "none",
      "--model-brand-ink": "currentColor",
    });
    expect(brandIconStyle("gemini")).toEqual({
      "--model-brand-mask": "none",
      "--model-brand-image": 'url("/laolao-provider-gemini.svg")',
      "--model-brand-ink": "transparent",
    });
    expect(brandIconStyle("crossmodel")["--model-brand-mask"]).toBe(
      'url("/provider-icons/ProviderIcon-crossmodel.svg")',
    );
  });
});

describe("surfaceLabels", () => {
  it("joins version digits and keeps a date only where dropping it would collide", () => {
    expect(surfaceLabels(["GPT 5 5", "X 20250101", "Y 20250101", "Y 20250202"])).toEqual([
      "GPT 5.5",
      "X",
      "Y 20250101",
      "Y 20250202",
    ]);
    expect(surfaceLabels(["A Â· B"])).toEqual(["A · B"]);
  });
});

describe("surfaceTabs", () => {
  it("puts 常用模型 and 全部 first, inserting 官方模型 when official models exist", () => {
    expect(surfaceTabs(["openai"], 7)).toEqual([
      { brand: "common", label: "常用模型", title: "最近使用的6个模型" },
      { brand: "all", label: "全部 7", title: "全部 7 个可选项" },
      { brand: "openai", label: "OpenAI", title: "OpenAI" },
    ]);
    expect(surfaceTabs(["openai"], 9, 2)).toEqual([
      { brand: "common", label: "常用模型", title: "最近使用的6个模型" },
      { brand: "official", label: "官方模型", title: "官方服务提供的 2 个模型" },
      { brand: "all", label: "全部 9", title: "全部 9 个可选项" },
      { brand: "openai", label: "OpenAI", title: "OpenAI" },
    ]);
  });
});

describe("surfaceView", () => {
  it("常用模型 shows the current model first, then the recent ones; the rest is hidden", () => {
    const v = view();
    const rows = byValue(v);
    expect(v.brand).toBe("common");
    expect(rows["openai/gpt-5"]).toMatchObject({ order: -1, hidden: false, highlighted: true });
    expect(rows["deepseek/deepseek-chat"]).toMatchObject({ order: 0, hidden: false });
    expect(rows["openai/gpt-5-mini"]!.hidden).toBe(true);
    expect(v.visible).toBe(2);
    expect(v.highlighted).toBe("openai/gpt-5");
    expect(v.tabs.map((tab) => tab.brand)).toEqual(["common", "all", "openai", "deepseek"]);
    expect(v.tabs[1]!.label).toBe("全部 3");
  });

  it("Metre favourites sit between the current model and the recent ones", () => {
    const rows = byValue(view({ favs: ["openai/gpt-5-mini"] }));
    expect(rows["openai/gpt-5-mini"]).toMatchObject({ order: 0, hidden: false });
    expect(rows["deepseek/deepseek-chat"]!.order).toBe(1);
  });

  it("a brand tab shows that brand in catalog order", () => {
    const v = view({ brand: "deepseek" });
    const rows = byValue(v);
    expect(rows["deepseek/deepseek-chat"]).toMatchObject({ order: 2, hidden: false });
    expect(rows["openai/gpt-5"]!.hidden).toBe(true);
    expect(v.highlighted).toBe("deepseek/deepseek-chat");
  });

  it("全部 shows everything; a search covers the whole catalog from 常用模型", () => {
    expect(view({ brand: "all" }).visible).toBe(3);
    const v = view({ query: " MINI " });
    expect(v.rows.filter((row) => !row.hidden).map((row) => row.value)).toEqual([
      "openai/gpt-5-mini",
    ]);
    expect(byValue(v)["openai/gpt-5-mini"]!.order).toBe(1);
    expect(v.highlighted).toBe("openai/gpt-5-mini");
    expect(view({ query: "nothing-matches" }).visible).toBe(0);
  });

  it("falls back to 常用模型 when the active brand left the list", () => {
    expect(view({ brand: "kimi" }).brand).toBe("common");
  });

  it("hides unnamed models unless selected", () => {
    const rows: SurfaceRow[] = [
      ...ROWS,
      { value: "acme/auto", label: "auto", providerLabel: "Acme" },
    ];
    expect(byValue(view({ rows, brand: "all" }))["acme/auto"]!.hidden).toBe(true);
    expect(view({ rows, brand: "all" }).tabs[1]!.label).toBe("全部 3");
    const picked = view({ rows, brand: "all", selected: "acme/auto" });
    expect(byValue(picked)["acme/auto"]!.hidden).toBe(false);
    expect(picked.tabs[1]!.label).toBe("全部 4");
  });

  it("counts and searches official aliases in their own 官方模型 tab without mixing into brand tabs", () => {
    const rows = [
      { value: "official/vendor/orchid", label: "雪兰", providerLabel: "官方服务" },
      { value: "official/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", providerLabel: "官方服务" },
      { value: "deepseek/deepseek-chat", label: "DeepSeek Chat", providerLabel: "DeepSeek" },
      { value: "custom/official/vendor/orchid", label: "雪兰", providerLabel: "Custom" },
    ];
    const all = view({ rows, brand: "all" });
    expect(all.tabs.map((tab) => tab.brand)).toEqual(["common", "official", "all", "deepseek"]);
    expect(all.tabs.find((tab) => tab.brand === "all")!.label).toBe("全部 3");
    expect(all.rows.map((row) => row.hidden)).toEqual([false, false, false, true]);

    const officialOnly = view({ rows, brand: "official" });
    expect(officialOnly.rows.filter((row) => !row.hidden).map((row) => row.value)).toEqual([
      "official/vendor/orchid",
      "official/deepseek-v4.1-flash",
    ]);

    const userDeepSeek = view({ rows, brand: "deepseek" });
    expect(userDeepSeek.rows.filter((row) => !row.hidden).map((row) => row.value)).toEqual([
      "deepseek/deepseek-chat",
    ]);

    for (const query of ["雪兰", "vendor/ORCHID"]) {
      const result = view({ rows, brand: "official", query });
      expect(result.visible).toBe(1);
      expect(result.highlighted).toBe("official/vendor/orchid");
    }

    // Signing out removes official models and falls back from the official tab to 常用模型.
    expect(view({ rows: ROWS, brand: "official" }).brand).toBe("common");
  });

  it("labels the context window and the route", () => {
    const row = byValue(view())["openai/gpt-5"]!;
    expect(row.context).toBe("400k");
    expect(row.title).toBe("模型来源：openai/gpt-5");
    expect(row.ariaLabel).toBe("GPT-5 OpenAI，模型来源 openai/gpt-5");
    const family = surfaceView({
      rows: [{ ...ROWS[0]!, route: "openai/gpt-5-high" }],
      selected: null,
      brand: "all",
      query: "",
      recent: [],
    });
    expect(family.rows[0]!.title).toBe("模型来源：openai/gpt-5-high");
  });

  it("keeps a carried-over highlight while it is visible and skips disabled rows", () => {
    expect(view({ brand: "all", highlighted: "openai/gpt-5-mini" }).highlighted).toBe(
      "openai/gpt-5-mini",
    );
    expect(view({ highlighted: "openai/gpt-5-mini" }).highlighted).toBe("openai/gpt-5");
    const disabled = ROWS.map((row) => Object.assign({}, row, { disabled: true }));
    expect(view({ rows: disabled }).highlighted).toBeNull();
  });
});

describe("surfaceRecentOrder", () => {
  const rows: SurfaceRow[] = [
    { value: "mm/fam", label: "Fam", providerLabel: "", sources: ["mm/fam-low", "mm/fam-high"] },
    { value: "mm/a", label: "A", providerLabel: "" },
    { value: "mm/b", label: "B", providerLabel: "" },
  ];
  it("puts a newly confirmed selection first and maps family sources onto the row", () => {
    expect(
      surfaceRecentOrder({
        rows,
        stored: ["mm/fam-high", "mm/gone", "mm/b"],
        selected: "mm/a",
        confirmed: true,
        previous: "mm/b",
      }),
    ).toEqual(["mm/a", "mm/fam", "mm/b"]);
  });

  it("keeps the stored order while unconfirmed or unchanged, and caps at 6", () => {
    const base = { rows, stored: ["mm/b", "mm/fam"], selected: "mm/a" };
    expect(surfaceRecentOrder({ ...base, confirmed: false })).toEqual(["mm/b", "mm/fam", "mm/a"]);
    expect(surfaceRecentOrder({ ...base, confirmed: true, previous: "mm/a" })).toEqual([
      "mm/b",
      "mm/fam",
      "mm/a",
    ]);
    const many = Array.from({ length: 9 }, (_, i) => ({
      value: `mm/${i}`,
      label: "",
      providerLabel: "",
    }));
    expect(
      surfaceRecentOrder({
        rows: many,
        stored: many.map((row) => row.value),
        selected: null,
        confirmed: true,
      }),
    ).toHaveLength(6);
  });
});

describe("keyboard", () => {
  it("moves between tabs with wrap-around", () => {
    expect(tabKeyTarget("ArrowLeft", 0, 4)).toBe(3);
    expect(tabKeyTarget("ArrowRight", 3, 4)).toBe(0);
    expect(tabKeyTarget("Home", 2, 4)).toBe(0);
    expect(tabKeyTarget("End", 0, 4)).toBe(3);
    expect(tabKeyTarget("Enter", 0, 4)).toBeNull();
  });

  it("moves the row highlight in display order with wrap-around", () => {
    const v = view();
    expect(searchKeyTarget(v, "ArrowDown")).toBe("deepseek/deepseek-chat");
    expect(searchKeyTarget(v, "ArrowUp")).toBe("deepseek/deepseek-chat");
    expect(searchKeyTarget(v, "Tab")).toBeNull();
    expect(searchKeyTarget(view({ query: "zzz" }), "ArrowDown")).toBeNull();
  });
});
