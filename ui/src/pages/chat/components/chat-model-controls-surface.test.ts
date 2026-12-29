// K6 model-picker part 2: the Pinkie list surface rendered inside the combined picker.
import { existsSync, readFileSync } from "node:fs";
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelCatalogEntry } from "../../../api/types.ts";
import { RECENT_MODELS_KEY } from "../../../lib/model-picker/catalog-order.ts";
import { enhancementKey, tierChoiceKey } from "../../../lib/model-picker/reasoning-tiers.ts";
import { createSessionsListResult } from "../../../test-helpers/chat-model.ts";
import { pinkieSurfaceActive, resetModelSurfaceStates } from "./chat-model-controls-surface.ts";
import {
  closeChatModelPicker,
  renderChatModelControls,
  type ChatModelControlsProps,
} from "./chat-model-controls.ts";

// The gateway can include per-model reasoning tiers beyond the base catalog type.
const REASONING_LEVELS = {
  thinkingLevels: [
    { id: "low", label: "Low" },
    { id: "high", label: "High" },
  ],
};

const CATALOG: ModelCatalogEntry[] = [
  { id: "gpt-5", name: "GPT-5", provider: "openai", contextWindow: 400_000 },
  { id: "gpt-5-mini", name: "GPT-5 Mini", provider: "openai" },
  { id: "deepseek-chat", name: "DeepSeek Chat", provider: "deepseek" },
];

let container: HTMLElement;
let updates = 0;

function props(extra: Partial<ChatModelControlsProps> = {}): ChatModelControlsProps {
  return {
    activeRunId: null,
    connected: true,
    draftScope: container,
    gatewayAvailable: true,
    loading: false,
    modelCatalog: CATALOG,
    modelSwitching: false,
    sending: false,
    sessionKey: "main",
    sessionsResult: createSessionsListResult({ model: "gpt-5" }),
    stream: null,
    onRequestUpdate: () => {
      updates += 1;
      paint();
    },
    ...extra,
  };
}
const paint = (extra: Partial<ChatModelControlsProps> = {}) =>
  render(renderChatModelControls(props(extra)), container);

const menu = () => container.querySelector<HTMLElement>(".chat-controls__inline-select-menu")!;
const rows = () => [...container.querySelectorAll<HTMLButtonElement>("[data-chat-model-option]")];
const row = (suffix: string) =>
  rows().find((el) => el.getAttribute("data-chat-model-option")!.endsWith(suffix))!;
const visible = () =>
  rows()
    .filter((el) => !el.closest("[hidden]"))
    .map((el) => el.getAttribute("data-chat-model-option"));
const tab = (brand: string) =>
  container.querySelector<HTMLButtonElement>(`[data-pinkie-model-filter="${brand}"]`)!;
const search = () => container.querySelector<HTMLInputElement>(".chat-controls__model-search")!;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  updates = 0;
  localStorage.removeItem(RECENT_MODELS_KEY);
  resetModelSurfaceStates();
  localStorage.removeItem(enhancementKey("main"));
  localStorage.removeItem(tierChoiceKey("main"));
  Reflect.deleteProperty(window, "Pinkie");
});

afterEach(() => {
  render(null, container);
  container.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
  localStorage.removeItem(RECENT_MODELS_KEY);
  Reflect.deleteProperty(window, "Pinkie");
  vi.unstubAllGlobals();
});

describe("stock Control UI (no data-laolao-mode)", () => {
  it("keeps the provider-grouped list and publishes nothing", () => {
    paint();
    expect(pinkieSurfaceActive()).toBe(false);
    expect(container.querySelector("details")?.dataset.pinkieFallbackReady).toBeUndefined();
    expect(menu().hasAttribute("data-pinkie-picker-surface")).toBe(false);
    expect(menu().classList.contains("chat-controls__inline-select-menu--combined")).toBe(true);
    expect(search()).toBeNull();
    expect(container.querySelector(".pinkie-model-filters")).toBeNull();
    expect(rows().every((el) => !el.hidden && !el.hasAttribute("data-pinkie-brand"))).toBe(true);
    expect(
      row("deepseek-chat").closest("[data-chat-model-provider-group]")?.hasAttribute("hidden"),
    ).toBe(true);
    expect(Object.hasOwn(window, "Pinkie")).toBe(false);
    expect(localStorage.getItem(RECENT_MODELS_KEY)).toBeNull();
  });
});

describe("Pinkie shell", () => {
  beforeEach(() => {
    document.documentElement.setAttribute("data-laolao-mode", "chat");
  });

  it("publishes the real native catalog readiness, including a settled empty catalog", () => {
    const details = () => container.querySelector<HTMLDetailsElement>("details")!;
    paint({ modelCatalog: [], sessionsResult: null, modelsLoading: true });
    expect(details().dataset.pinkieFallbackReady).toBe("0");
    expect(menu().getAttribute("aria-busy")).toBe("true");
    expect(rows()).toHaveLength(0);
    expect(container.querySelector(".pinkie-model-empty")?.textContent).toContain("正在加载");

    paint({ modelCatalog: CATALOG.slice(0, 1), modelsLoading: true });
    expect(details().dataset.pinkieFallbackReady).toBe("0");
    paint();
    expect(details().dataset.pinkieFallbackReady).toBe("1");
    expect(menu().getAttribute("aria-busy")).toBe("false");
    expect(rows()).toHaveLength(3);

    paint({ modelCatalog: [], modelSwitching: false });
    expect(details().dataset.pinkieFallbackReady).toBe("1");
    expect(rows()).toHaveLength(0);
    expect(container.querySelector(".pinkie-model-empty")?.textContent).toContain("暂无可选模型");

    paint({ connected: false });
    expect(details().dataset.pinkieFallbackReady).toBe("0");
  });

  it("does not carry a drafted enhancement onto another model", async () => {
    // getSafeLocalStorage deliberately avoids accessor globals in Vitest.
    vi.stubGlobal("localStorage", localStorage);
    const catalog: ModelCatalogEntry[] = [
      { ...CATALOG[0]!, reasoning: true },
      { ...CATALOG[1]!, reasoning: true },
    ];
    const onModelSelect = vi.fn().mockResolvedValue(true);
    const onThinkingSelect = vi.fn().mockResolvedValue(true);
    const extra = {
      modelCatalog: catalog,
      onModelSelect,
      onThinkingSelect,
      onRequestUpdate: () => paint(extra),
    };
    localStorage.setItem(enhancementKey("main"), "max");
    localStorage.setItem(
      tierChoiceKey("main"),
      JSON.stringify({
        model: "openai/gpt-5",
        tier: "max",
        backend: "",
      }),
    );
    paint(extra);
    const details = container.querySelector<HTMLDetailsElement>("details")!;
    const effort = container.querySelector<HTMLButtonElement>("[data-cle-effort-trigger]")!;
    effort.click();
    const slider = details.querySelector<HTMLInputElement>("[data-chat-thinking-slider]")!;
    slider.value = "8";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    expect(details.dataset.pinkieMaterial).toBe("ultra");
    details.querySelector("summary")!.click();
    tab("all").click();
    row("gpt-5-mini").click();
    expect(details.dataset.pinkieMaterial).not.toBe("ultra");
    // Nothing was written to storage until the actual save.
    expect(localStorage.getItem(enhancementKey("main"))).toBe("max");
    details.querySelector<HTMLButtonElement>(".chat-controls__picker-actions .primary")!.click();
    await vi.waitFor(() => expect(onModelSelect).toHaveBeenCalledWith("openai/gpt-5-mini", "main"));
    await vi.waitFor(() => expect(localStorage.getItem(enhancementKey("main"))).toBeNull());
    expect(localStorage.getItem(tierChoiceKey("main"))).toBeNull();
  });

  it("uses the actual selected endpoint to describe a folded family row", () => {
    paint({
      modelCatalog: [
        {
          id: "gemini-3.6-flash-low",
          name: "Gemini 3.6 Flash Low",
          provider: "mm",
          contextWindow: 32_000,
        },
        {
          id: "gemini-3.6-flash-high",
          name: "Gemini 3.6 Flash High",
          provider: "mm",
          contextWindow: 64_000,
        },
      ],
      sessionsResult: createSessionsListResult({
        model: "gemini-3.6-flash-high",
        defaultsModel: "gemini-3.6-flash-low",
        defaultsProvider: "mm",
        modelProvider: "mm",
      }),
    });
    const [family] = rows();
    expect(rows()).toHaveLength(1);
    expect(family.getAttribute("aria-selected")).toBe("true");
    expect(family.getAttribute("data-pinkie-family")).toBe("mm/gemini-3.6-flash-low");
    expect(
      container
        .querySelector("[data-chat-thinking-slider]")
        ?.getAttribute("data-pinkie-route-values"),
    ).toBe("low,high");
    expect(family.getAttribute("data-pinkie-context")).toBe("64k");
    expect(family.getAttribute("title")).toBe("模型来源：mm/gemini-3.6-flash-high");
    expect(family.getAttribute("aria-label")).toContain("模型来源 mm/gemini-3.6-flash-high");
    expect(family.textContent).toContain("Gemini 3.6 Flash");
    expect(container.querySelector("summary")?.getAttribute("data-pinkie-brand")).toBe("gemini");
  });

  it("shows only available catalog routes when the current and default models are unlisted", () => {
    paint({
      modelCatalog: [
        ...CATALOG,
        { id: "gpt-5-retired", name: "Retired", provider: "openai", available: false },
      ],
      sessionsResult: createSessionsListResult({
        model: "configured-active-model",
        modelProvider: "mm",
        defaultsModel: "configured-default-model",
        defaultsProvider: "mm",
      }),
    });
    expect(
      container
        .querySelector("summary[data-chat-model-select]")
        ?.getAttribute("data-chat-select-value"),
    ).toBe("mm/configured-active-model");
    expect(
      container.querySelector("summary .chat-controls__inline-select-label")?.textContent?.trim(),
    ).toBe("configured-active-model");
    expect(tab("all").textContent?.trim()).toBe("全部 3");
    expect(rows()).toHaveLength(3);
    expect(visible()).toEqual([]);
    expect(menu().querySelector(".chat-controls__model-options")?.hasAttribute("hidden")).toBe(
      true,
    );
    tab("all").click();
    expect(menu().querySelector(".chat-controls__model-options")?.hasAttribute("hidden")).toBe(
      false,
    );
  });

  it("orders advertised routes by the catalog presentation without adding an unlisted route", () => {
    const extra: Partial<ChatModelControlsProps> = {
      modelCatalog: [
        { id: "gemini-3-pro", name: "Gemini 3 Pro", provider: "google" },
        { id: "gemini-3-flash", name: "Gemini 3 Flash", provider: "google" },
        { id: "gpt-5.2", name: "GPT-5.2", provider: "openai" },
        { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", provider: "anthropic" },
        { id: "grok-4.5", name: "Grok 4.5", provider: "xai" },
      ],
      sessionsResult: createSessionsListResult({ model: "unlisted", modelProvider: "mm" }),
      onRequestUpdate: () => paint(extra),
    };
    paint(extra);
    tab("all").click();
    expect(visible()).toEqual([
      "openai/gpt-5.2",
      "google/gemini-3-flash",
      "google/gemini-3-pro",
      "anthropic/claude-sonnet-4-6",
      "xai/grok-4.5",
    ]);
  });

  it("shows only the catalog name on each populated All-tab row, retaining accessible routes", () => {
    const extra = {
      modelCatalog: [
        ...CATALOG,
        { id: "claude-sonnet-4-6", name: "Claude Sonnet", provider: "anthropic" },
      ],
      onRequestUpdate: () => paint(extra),
    };
    paint(extra);
    tab("all").click();
    const expected = new Map([
      ["openai/gpt-5", "GPT-5"],
      ["openai/gpt-5-mini", "GPT-5 Mini"],
      ["deepseek/deepseek-chat", "DeepSeek Chat"],
      ["anthropic/claude-sonnet-4-6", "Claude Sonnet"],
    ]);
    expect(new Set(visible())).toEqual(new Set(expected.keys()));
    for (const option of rows()) {
      const route = option.dataset.chatModelOption!;
      expect(option.textContent?.trim()).toBe(expected.get(route));
      expect(option.getAttribute("role")).toBe("option");
      expect(option.closest("openclaw-tooltip")).toBeNull();
      expect(option.getAttribute("title")).toBe(`模型来源：${route}`);
      expect(option.getAttribute("aria-label")).toBe(`${expected.get(route)}，模型来源 ${route}`);
    }
    const name = container.querySelector<HTMLElement>("summary .pinkie-external-model-name");
    expect(name?.title).toBe("GPT-5");
    expect(name?.textContent).toBe("GPT-5");
    expect(name?.parentElement?.getAttribute("aria-hidden")).toBe("true");
    expect(row("gpt-5").getAttribute("aria-selected")).toBe("true");
    expect(row("gpt-5").dataset.pinkieContext).toBe("400k");
  });

  it("resets the native rows on a repeated filter click and on arrow-key tab changes", () => {
    paint();
    const list = menu().querySelector<HTMLElement>(".chat-controls__model-options")!;
    tab("all").click();
    list.scrollTop = 77;
    tab("all").click();
    expect(list.scrollTop).toBe(0);
    list.scrollTop = 44;
    tab("all").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(tab("openai").getAttribute("aria-pressed")).toBe("true");
    expect(list.scrollTop).toBe(0);
  });

  it("keeps its discoverable surface and the empty state when the catalog has no rows", () => {
    paint({
      modelCatalog: [],
      sessionsResult: createSessionsListResult({ model: "gpt-5" }),
    });
    expect(menu().getAttribute("data-pinkie-picker-surface")).toBe("1");
    expect(rows()).toHaveLength(0);
    expect(container.querySelector<HTMLElement>(".pinkie-model-empty")?.hidden).toBe(false);
  });

  it("marks the menu and renders search, brand tabs and the empty line", () => {
    paint();
    expect(menu().getAttribute("data-pinkie-picker-surface")).toBe("1");
    expect(menu().classList.contains("chat-controls__inline-select-menu--combined")).toBe(false);
    expect(menu().classList.contains("chat-controls__inline-select-menu--native")).toBe(true);
    expect(search().placeholder).toBe("搜索模型");
    expect(
      [...container.querySelectorAll("[data-pinkie-model-filter]")].map((el) =>
        el.textContent!.trim(),
      ),
    ).toEqual(["常用模型", "全部 3", "OpenAI", "DeepSeek"]);
    expect(tab("common").getAttribute("aria-pressed")).toBe("true");
    expect(tab("openai").getAttribute("data-pinkie-brand")).toBe("openai");
    expect(tab("all").hasAttribute("data-pinkie-brand")).toBe(false);
    const empty = container.querySelector<HTMLElement>(".pinkie-model-empty")!;
    expect(empty.hidden).toBe(true);
    // Search and tabs sit above the browser, the empty line below it (injection order).
    const browser = container.querySelector(".chat-controls__model-options")!;
    expect(
      search().compareDocumentPosition(browser) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(browser.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("decorates rows with brand, context, route and order", () => {
    paint();
    const gpt = row("gpt-5");
    expect(gpt.getAttribute("data-pinkie-brand")).toBe("openai");
    expect(gpt.getAttribute("data-pinkie-context")).toBe("400k");
    expect(gpt.getAttribute("title")).toMatch(/^模型来源：.*gpt-5$/);
    expect(gpt.getAttribute("aria-label")).toMatch(/，模型来源 .*gpt-5$/);
    expect(gpt.style.getPropertyValue("--pinkie-model-order")).toBe("-1");
    expect(gpt.style.getPropertyValue("--model-brand-mask")).toContain(
      "laolao-provider-openai.svg",
    );
    expect(gpt.hasAttribute("data-chat-model-highlighted")).toBe(true);
    expect(row("deepseek-chat").getAttribute("data-pinkie-context")).toBe("");
  });

  it("does not mount while the script is loading or after it has initialized", () => {
    const script = document.createElement("script");
    script.src = "/laolao-model-picker.js?v=fixture";
    document.head.append(script);
    try {
      expect(pinkieSurfaceActive({ document })).toBe(false);
      paint();
      expect(search()).toBeNull();
      expect(container.querySelector("[data-cle-native-model-picker]")).toBeNull();
      expect(container.querySelector("details")?.dataset.pinkieFallbackReady).toBeUndefined();
    } finally {
      script.remove();
    }
    expect(pinkieSurfaceActive({ document, __pinkieCompactModelPicker: true })).toBe(false);
    expect(pinkieSurfaceActive({ document })).toBe(true);
    paint();
    expect(container.querySelectorAll(".chat-controls__model-search")).toHaveLength(1);
    expect(Object.hasOwn(window, "Pinkie")).toBe(false);
  });

  it("常用模型 shows the current model and the recent ones; tabs switch the filter", () => {
    localStorage.setItem(RECENT_MODELS_KEY, JSON.stringify(["deepseek/deepseek-chat"]));
    paint();
    expect(visible()).toHaveLength(2);
    expect(row("gpt-5-mini").hidden).toBe(true);
    expect(row("gpt-5-mini").hasAttribute("data-pinkie-filter-hidden")).toBe(true);

    tab("all").click();
    expect(updates).toBe(1);
    expect(visible()).toHaveLength(3);
    expect(tab("all").getAttribute("aria-pressed")).toBe("true");

    tab("deepseek").click();
    expect(visible()).toEqual([row("deepseek-chat").getAttribute("data-chat-model-option")]);
  });

  it("remembers the confirmed selection, not a drafted one", () => {
    paint();
    const stored = JSON.parse(localStorage.getItem(RECENT_MODELS_KEY)!) as string[];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(/gpt-5$/);

    tab("all").click();
    row("deepseek-chat").click();
    // Drafted only (not saved): the recent list keeps its order.
    expect(JSON.parse(localStorage.getItem(RECENT_MODELS_KEY)!)).toEqual(stored);
  });

  it("keeps recent models through a render before the full catalog arrives", () => {
    const recent = "deepseek/deepseek-chat";
    localStorage.setItem(RECENT_MODELS_KEY, JSON.stringify([recent]));

    paint({ modelCatalog: [CATALOG[0]!], modelsLoading: true });
    expect(visible()).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(RECENT_MODELS_KEY)!)).toEqual(["openai/gpt-5", recent]);

    paint();
    expect(row("deepseek-chat").hidden).toBe(false);
    expect(visible()).toHaveLength(2);
  });

  it("searches the whole catalog and shows the empty line when nothing matches", () => {
    paint();
    search().value = "mini";
    search().dispatchEvent(new Event("input"));
    expect(visible()).toHaveLength(1);
    expect(visible()[0]).toMatch(/gpt-5-mini$/);
    expect(row("gpt-5-mini").hasAttribute("data-chat-model-highlighted")).toBe(true);

    search().value = "no-such-model";
    search().dispatchEvent(new Event("input"));
    expect(visible()).toEqual([]);
    expect(container.querySelector<HTMLElement>(".pinkie-model-empty")!.hidden).toBe(false);
  });

  it("↓ moves the highlight, Enter picks it, pointer leaves keyboard mode", () => {
    localStorage.setItem(RECENT_MODELS_KEY, JSON.stringify(["deepseek/deepseek-chat"]));
    paint();
    const key = (k: string) =>
      search().dispatchEvent(
        new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }),
      );
    key("ArrowDown");
    expect(row("deepseek-chat").hasAttribute("data-chat-model-highlighted")).toBe(true);
    expect(row("gpt-5").hasAttribute("data-chat-model-highlighted")).toBe(false);
    expect(menu().hasAttribute("data-pinkie-keyboard")).toBe(true);
    const onClick = vi.fn();
    row("deepseek-chat").addEventListener("click", onClick);
    key("Enter");
    expect(onClick).toHaveBeenCalledTimes(1);
    menu().dispatchEvent(new Event("pointerdown"));
    paint();
    expect(menu().hasAttribute("data-pinkie-keyboard")).toBe(false);
  });

  it("←/→ on a tab moves to the neighbouring tab", () => {
    paint();
    tab("common").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    expect(tab("all").getAttribute("aria-pressed")).toBe("true");
    tab("all").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
    );
    expect(tab("common").getAttribute("aria-pressed")).toBe("true");
  });
  it("puts favourites ahead of mere recent models without saving a new selection", () => {
    const fav = "deepseek/deepseek-chat";
    (window as unknown as { Pinkie: unknown }).Pinkie = {
      metre: { fav: { pickerFavs: (values: string[]) => values.filter((value) => value === fav) } },
    };
    localStorage.setItem(RECENT_MODELS_KEY, JSON.stringify(["openai/gpt-5-mini"]));
    paint();
    const ordered = visible();
    expect(ordered).toContain(fav);
    expect(ordered.indexOf(fav)).toBeLessThan(ordered.indexOf("openai/gpt-5-mini"));
  });

  it("shows the nine semantic stops and preserves focus when switching to effort", () => {
    const reasoningCatalog = [
      {
        ...CATALOG[0]!,
        reasoning: true,
        ...REASONING_LEVELS,
      },
    ] as ModelCatalogEntry[];
    const extra = {
      modelCatalog: reasoningCatalog,
      onRequestUpdate: () => paint(extra),
    };
    paint(extra);
    const details = container.querySelector("details")!;
    details.open = true;
    const switcher = container.querySelector<HTMLButtonElement>(
      ".cle-native-model-picker__switch",
    )!;
    switcher.focus();
    switcher.click();
    expect(details.dataset.clePickerView).toBe("effort");
    expect(document.activeElement).toBe(switcher);
    const range = details.querySelector<HTMLInputElement>("[data-chat-thinking-slider]")!;
    expect(range.max).toBe("8");
    expect(range.dataset.chatThinkingValues?.split(",")).toEqual([
      "off",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "adaptive",
      "max",
      "ultra",
    ]);
    expect(details.querySelectorAll(".cle-native-model-picker__stops > span")).toHaveLength(9);
    expect(details.querySelector(".cle-native-model-picker__frame")).not.toBeNull();
    range.focus();
    range.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(switcher);
    expect(details.open).toBe(false);
  });

  it("publishes native artwork/tempo hooks for the nine semantic stops without committing slider drafts", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const onModelSelect = vi.fn();
    const onThinkingSelect = vi.fn();
    const reasoningCatalog = [
      {
        ...CATALOG[0]!,
        reasoning: true,
        ...REASONING_LEVELS,
      },
    ] as ModelCatalogEntry[];
    const extra = {
      modelCatalog: reasoningCatalog,
      onRequestUpdate: () => paint(extra),
      onModelSelect,
      onThinkingSelect,
    };
    paint(extra);
    const details = container.querySelector("details")!;
    const switcher = container.querySelector<HTMLButtonElement>("[data-cle-effort-trigger]")!;
    switcher.click();
    const range = details.querySelector<HTMLInputElement>("[data-chat-thinking-slider]")!;
    const names = [
      ["off", "Prestissimo", "0s"],
      ["minimal", "Presto", "0.75s"],
      ["low", "Allegro", "0.91s"],
      ["medium", "Moderato", "1.11s"],
      ["high", "Andante", "1.36s"],
      ["xhigh", "Adagio", "1.82s"],
      ["adaptive", "Rubato", "1.90s"],
      ["max", "Lento", "2.31s"],
      ["ultra", "Grave", "2.60s"],
    ];
    for (const [i, [tier, tempo, period]] of names.entries()) {
      range.value = String(i);
      range.dispatchEvent(new Event("input", { bubbles: true }));
      expect(details.dataset.pinkieMaterial).toBe(tier);
      expect(details.dataset.pinkieOutsideMaterial).toBe(tier);
      expect(
        details.querySelector<HTMLElement>(".cle-native-model-picker__frame")!.dataset.tier,
      ).toBe(tier);
      expect(switcher.dataset.pinkieMaterial).toBe(tier);
      expect(switcher.dataset.metreTempoLevel).toBe(tier);
      expect(switcher.style.getPropertyValue("--metre-tempo-period")).toBe(period);
      const label = switcher.querySelector<HTMLElement>(".pinkie-external-tier")!;
      expect(label.dataset.metreTempo).toBe(tempo);
      expect(
        details.querySelector<HTMLElement>(".pinkie-reasoning-current")?.dataset.metreTempo,
      ).toBe(tempo);
    }
    expect(onModelSelect).not.toHaveBeenCalled();
    expect(onThinkingSelect).not.toHaveBeenCalled();
    closeChatModelPicker(details);
  });

  it("leaves the native artwork hooks absent when the legacy picker owns the shell", () => {
    const script = document.createElement("script");
    script.src = "/laolao-model-picker.js";
    document.head.append(script);
    try {
      paint({
        modelCatalog: [
          {
            ...CATALOG[0]!,
            reasoning: true,
            ...REASONING_LEVELS,
          },
        ],
      });
      expect(container.querySelector("[data-cle-native-model-picker]")).toBeNull();
      expect(container.querySelector("[data-pinkie-outside-material]")).toBeNull();
      expect(container.querySelector(".pinkie-external-tier")).toBeNull();
    } finally {
      script.remove();
    }
  });

  it("Esc uses its own opener, but a close never pulls focus back from outside", () => {
    paint();
    const details = container.querySelector("details")!;
    const summary = details.querySelector("summary")!;
    details.open = true;
    search().focus();
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    search().dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(summary);
    const outside = document.createElement("button");
    container.append(outside);
    details.open = true;
    outside.focus();
    closeChatModelPicker(details);
    expect(document.activeElement).toBe(outside);
    expect(details.open).toBe(false);
  });

  it("scopes the day palette and reduced motion without introducing forbidden CSS", () => {
    const css = "src/styles/chat/layout.css";
    const layout = readFileSync(existsSync(css) ? css : `ui/${css}`, "utf8");
    const native = layout.split("/* K6: native catalog palette and geometry")[1]!;
    expect(native).toContain(':root[data-theme-mode="light"]');
    expect(native).toContain("--model-surface: #fff9fd");
    expect(native).toContain("--model-surface: #11141f");
    expect(native).toContain("prefers-reduced-motion: reduce");
    expect(native).not.toMatch(/!important|light-dark\(/);
  });

  it("renders a dedicated 官方模型 tab and separates official models from third-party brand tabs", () => {
    const mixedCatalog: ModelCatalogEntry[] = [
      ...CATALOG,
      { id: "hy4-flash", name: "HY4FLASH Free", provider: "official", contextWindow: 960_000 },
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", provider: "official" },
    ];
    const extra = { modelCatalog: mixedCatalog, onRequestUpdate: () => paint(extra) };
    paint(extra);
    const officialTab = tab("official");
    expect(officialTab).toBeTruthy();
    expect(officialTab.textContent?.trim()).toBe("官方模型");
    expect(officialTab.hasAttribute("data-pinkie-brand")).toBe(false);

    officialTab.click();
    expect(visible()).toEqual(["official/hy4-flash", "official/deepseek-v4.1-flash"]);

    tab("deepseek").click();
    expect(visible()).toEqual(["deepseek/deepseek-chat"]);
  });
});
