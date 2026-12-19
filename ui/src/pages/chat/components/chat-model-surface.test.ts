// K6 model-picker part 2: the Pinkie list surface rendered inside the combined picker.
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelCatalogEntry } from "../../../api/types.ts";
import { RECENT_MODELS_KEY } from "../../../lib/model-picker/catalog-order.ts";
import { createSessionsListResult } from "../../../test-helpers/chat-model.ts";
import { renderChatModelControls, type ChatModelControlsProps } from "./chat-model-controls.ts";
import {
  pinkieSurfaceActive,
  publishNativeSurface,
  resetModelSurfaceStates,
} from "./chat-model-surface.ts";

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
  Reflect.deleteProperty(window, "Pinkie");
});

afterEach(() => {
  render(null, container);
  container.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
  localStorage.removeItem(RECENT_MODELS_KEY);
  Reflect.deleteProperty(window, "Pinkie");
});

describe("stock Control UI (no data-laolao-mode)", () => {
  it("keeps the provider-grouped list and publishes nothing", () => {
    paint();
    expect(pinkieSurfaceActive()).toBe(false);
    expect(menu().hasAttribute("data-pinkie-picker-surface")).toBe(false);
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

  it("uses the actual selected endpoint to describe a folded family row", () => {
    paint({
      modelCatalog: [
        { id: "gemini-3.6-flash-low", name: "Gemini 3.6 Flash Low", provider: "mm", contextWindow: 32_000 },
        { id: "gemini-3.6-flash-high", name: "Gemini 3.6 Flash High", provider: "mm", contextWindow: 64_000 },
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
    expect(family.getAttribute("data-pinkie-context")).toBe("64k");
    expect(family.textContent).toContain("Gemini 3.6 Flash");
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
    const browser = container.querySelector(".chat-controls__model-browser")!;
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

  it("publishes a frozen window.Pinkie.modelPickerSurface and keeps sibling keys", () => {
    (window as unknown as { Pinkie: Record<string, unknown> }).Pinkie = { other: 1 };
    paint();
    const pinkie = (window as unknown as { Pinkie: Record<string, unknown> }).Pinkie;
    expect(pinkie.other).toBe(1);
    expect(Object.isFrozen(pinkie.modelPickerSurface)).toBe(true);
    const first = pinkie.modelPickerSurface;
    publishNativeSurface();
    expect(pinkie.modelPickerSurface).toBe(first);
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
});
