/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { FocusManager } from "../../a11y/focus-manager.js";
import "../composer/metre-composer-bar.js";
import type { EngineDescriptor, EngineMenuState } from "./engine-menu-state.js";
import { MetreEngineMenu } from "./metre-engine-menu.js";

const ENGINES: readonly EngineDescriptor[] = [
  {
    id: "metre",
    label: "Metre",
    kind: "built-in",
    available: true,
    models: [
      { id: "gemini-3.6-flash", label: "gemini-3.6-flash" },
      { id: "gpt-5.5", label: "GPT-5.5" },
    ],
  },
];

async function mount(state: EngineMenuState, composer?: HTMLElement): Promise<MetreEngineMenu> {
  const el = document.createElement("metre-engine-menu") as MetreEngineMenu;
  el.focusManager = new FocusManager();
  el.menuState = state;
  if (composer) {
    el.slot = "leading";
  }
  (composer ?? document.body).append(el);
  await el.updateComplete;
  return el;
}

function q(el: MetreEngineMenu, selector: string): HTMLElement | null {
  return el.shadowRoot!.querySelector(selector);
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("<metre-engine-menu> composer triggers", () => {
  it("keeps a second picker from taking over the active picker’s focus layer", async () => {
    const state = { engines: ENGINES, selectedEngineId: "metre", selectedModelId: null };
    const first = await mount(state);
    const second = await mount(state);
    second.focusManager = first.focusManager;
    await second.updateComplete;
    const trigger = (el: MetreEngineMenu) => q(el, '[data-testid="engine-chip"]')!;
    trigger(first).click();
    trigger(second).click();
    await Promise.all([first.updateComplete, second.updateComplete]);
    expect(q(second, '[role="menu"]')).toBeNull();
    second.remove();
    expect(first.focusManager.popTopLayer()).toBe(true);
    await first.updateComplete;
    expect(first.shadowRoot!.activeElement).toBe(trigger(first));
    document.body.append(second);
    trigger(second).click();
    await second.updateComplete;
    expect(q(second, '[role="menu"]')).not.toBeNull();
    expect(first.focusManager.popTopLayer()).toBe(true);
  });

  it.each(["engine", "model"])("names the shared composer menu from the %s chip", async (kind) => {
    const composer = document.createElement("metre-composer-bar");
    document.body.append(composer);
    await composer.updateComplete;
    const state: EngineMenuState = {
      engines: [{
        id: "demo", label: "示例引擎", kind: "built-in", available: true,
        models: [{ id: "sample", label: "示例模型" }],
      }],
      selectedEngineId: "demo",
      selectedModelId: "sample",
    };
    const el = await mount(state, composer);
    expect(el.assignedSlot).toBe(composer.shadowRoot!.querySelector('slot[name="leading"]'));
    let selections = 0;
    const selected = () => { selections += 1; };
    el.addEventListener("engine-select", selected);
    el.addEventListener("engine-model-select", selected);
    const trigger = q(el, `[data-testid="${kind}-chip"]`)!;
    trigger.click();
    await el.updateComplete;
    const menu = q(el, '[role="menu"]')!;
    const name = menu.getAttribute("aria-label");
    expect(Array.from(menu.querySelectorAll('[aria-checked="true"]'), (row) => row.textContent?.trim()))
      .toEqual(["示例引擎", "示例模型"]);
    expect(el.focusManager.popTopLayer()).toBe(true);
    await el.updateComplete;
    expect(q(el, '[role="menu"]')).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(trigger);
    expect(selections).toBe(0);
    expect(name).toBe("引擎与模型");
  });

  it("shows the engine name with a caret, and no model chip before a model is picked", async () => {
    const el = await mount({ engines: ENGINES, selectedEngineId: "metre", selectedModelId: null });
    const engineChip = q(el, '[data-testid="engine-chip"]')!;
    expect(engineChip.querySelector(".trigger-name")?.textContent).toBe("Metre");
    expect(engineChip.querySelector("svg.caret")).not.toBeNull();
    expect(q(el, '[data-testid="model-chip"]')).toBeNull();
  });

  it("falls back to 选择引擎 when no engine is selected", async () => {
    const el = await mount({ engines: ENGINES, selectedEngineId: null, selectedModelId: null });
    expect(q(el, '[data-testid="engine-chip"] .trigger-name')?.textContent).toBe("选择引擎");
  });

  it("renders a model chip with logo, model name and caret once a model is selected", async () => {
    const el = await mount({
      engines: ENGINES,
      selectedEngineId: "metre",
      selectedModelId: "gemini-3.6-flash",
    });
    const modelChip = q(el, '[data-testid="model-chip"]')!;
    expect(modelChip).not.toBeNull();
    expect(modelChip.querySelector("svg.logo")).not.toBeNull();
    expect(modelChip.querySelector(".trigger-name")?.textContent).toBe("gemini-3.6-flash");
    expect(modelChip.querySelector("svg.caret")).not.toBeNull();
    expect(modelChip.getAttribute("aria-haspopup")).toBe("menu");
    expect(modelChip.getAttribute("aria-label")).toBe("模型：gemini-3.6-flash");
  });

  it("ignores a selected model id that the selected engine does not offer", async () => {
    const el = await mount({ engines: ENGINES, selectedEngineId: "metre", selectedModelId: "nope" });
    expect(q(el, '[data-testid="model-chip"]')).toBeNull();
  });

  it("opens the same menu from the model chip", async () => {
    const el = await mount({
      engines: ENGINES,
      selectedEngineId: "metre",
      selectedModelId: "gpt-5.5",
    });
    q(el, '[data-testid="model-chip"]')!.click();
    await el.updateComplete;
    expect(q(el, '.menu[role="menu"]')).not.toBeNull();
    expect(q(el, '[data-testid="engine-chip"]')!.getAttribute("aria-expanded")).toBe("true");
    expect(q(el, '[data-testid="model-chip"]')!.getAttribute("aria-expanded")).toBe("true");
  });

  it.each(["engine-chip", "model-chip"] as const)("returns focus to the %s that opened the shared menu", async (id) => {
    const el = await mount({ engines: ENGINES, selectedEngineId: "metre", selectedModelId: "gpt-5.5" });
    const opener = q(el, "[data-testid=" + id + "]")!;
    const selections: string[] = [];
    for (const name of ["engine-select", "engine-model-select"]) {
      el.addEventListener(name, () => selections.push(name));
    }
    opener.focus();
    opener.click();
    await el.updateComplete;
    q(el, ".model-row")!.focus();
    // This is the operation the shell's overlay Escape handler performs.
    expect(el.focusManager.popTopLayer()).toBe(true);
    await el.updateComplete;
    expect(q(el, ".menu")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(opener);
    expect(selections).toEqual([]);
  });

  it.each([false, true])("resolves the model opener at dismissal after it disappears (reappeared=%s)", async (reappeared) => {
    const state = { engines: ENGINES, selectedEngineId: "metre", selectedModelId: "gpt-5.5" };
    const el = await mount(state);
    const original = q(el, ".model-chip")!;
    original.click();
    await el.updateComplete;
    el.menuState = { ...state, selectedModelId: null };
    await el.updateComplete;
    expect(original.isConnected).toBe(false);
    if (reappeared) {
      el.menuState = state;
      await el.updateComplete;
    }
    const liveChip = q(el, reappeared ? ".model-chip" : '[data-testid="engine-chip"]')!;
    expect(liveChip).not.toBe(original);
    expect(el.focusManager.popTopLayer()).toBe(true);
    await el.updateComplete;
    expect(el.shadowRoot!.activeElement).toBe(liveChip);
    expect(q(el, ".menu")).toBeNull();
  });

  it("keeps keyboard focus on the same model when an earlier catalog row disappears", async () => {
    const models = ["a", "b", "c"].map((id) => ({ id, label: "Model " + id }));
    const engine: EngineDescriptor = {
      id: "sample", label: "合成引擎", kind: "external-adapter", available: true, models,
    };
    const menuState = { engines: [engine], selectedEngineId: engine.id, selectedModelId: "c" };
    const el = await mount(menuState);
    let selections = 0;
    el.addEventListener("engine-model-select", () => { selections += 1; });
    const opener = q(el, '[data-testid="model-chip"]')!;
    opener.click();
    await el.updateComplete;
    const modelRows = () => Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".model-row"));
    const focused = modelRows()[1]!;
    focused.focus();
    el.menuState = { ...menuState, engines: [{ ...engine, models: models.slice(1) }] };
    await el.updateComplete;
    expect(modelRows().map((row) => row.textContent?.trim())).toEqual(["Model b", "Model c"]);
    expect(el.shadowRoot!.activeElement?.textContent?.trim()).toBe("Model b");
    expect(el.shadowRoot!.activeElement).toBe(focused);
    expect(modelRows()[1]!.getAttribute("aria-checked")).toBe("true");

    // If the focused model itself vanishes, focus must not transfer to another model.
    el.menuState = { ...menuState, engines: [{ ...engine, models: models.slice(2) }] };
    await el.updateComplete;
    expect(focused.isConnected).toBe(false);
    expect(modelRows().map((row) => row.textContent?.trim())).toEqual(["Model c"]);
    expect(el.shadowRoot!.activeElement).not.toBe(modelRows()[0]);

    // Dismiss without picking a model: this is the layer popped by the shell's Escape shortcut.
    expect(el.focusManager.popTopLayer()).toBe(true);
    await el.updateComplete;
    expect(el.shadowRoot!.activeElement).toBe(opener);
    expect(q(el, '[role="menu"]')).toBeNull();
    expect(selections).toBe(0);
  });

  it("applies an upward, bounded menu only to the mounted composer leading slot", async () => {
    const state = { engines: ENGINES, selectedEngineId: "metre", selectedModelId: null };
    const composer = document.createElement("metre-composer-bar");
    document.body.append(composer);
    await composer.updateComplete;
    const inComposer = await mount(state, composer);
    const standalone = await mount(state);

    expect(inComposer.assignedSlot).toBe(composer.shadowRoot!.querySelector('slot[name="leading"]'));
    expect(standalone.assignedSlot).toBeNull();
    expect(standalone.hasAttribute("slot")).toBe(false);
    for (const menu of [inComposer, standalone]) {
      q(menu, '[data-testid="engine-chip"]')!.click();
      await menu.updateComplete;
      expect(q(menu, '.menu[role="menu"]')).not.toBeNull();
    }

    // JSDOM mounts both shadow trees; real viewport geometry is checked by CI screenshots.
    const css = MetreEngineMenu.styles.cssText;
    const fallback = css.match(/^\s*\.menu\s*\{([^}]*)\}/m)?.[1] ?? "";
    const scoped = css.match(/:host\(\[slot="leading"\]\)\s*\.menu\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(fallback).toContain("top: calc(100% + 4px);");
    expect(fallback).not.toContain("overflow-y");
    expect(scoped).toContain("top: auto;");
    expect(scoped).toContain("bottom: calc(100% + 4px);");
    expect(scoped).toContain("max-block-size: min(320px, 45vh);");
    expect(scoped).toContain("overflow-y: auto;");
  });
});

it("keeps the focused engine when a preceding adapter goes offline and disappears", async () => {
  const engines = ["a", "b", "c"].map((id): EngineDescriptor => ({
    id, label: "Engine " + id, kind: "external-adapter", available: true, models: [],
  }));
  const state = { engines, selectedEngineId: "c", selectedModelId: null };
  const el = await mount(state);
  q(el, '[data-testid="engine-chip"]')!.click();
  await el.updateComplete;
  const rows = () => el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".row");
  const button = rows()[1]!;
  button.focus();
  el.menuState = { ...state, engines: engines.slice(1) };
  await el.updateComplete;
  expect(el.shadowRoot!.activeElement).toBe(button);
  expect(button.textContent?.trim()).toBe("Engine b");
  el.menuState = { ...state, engines: engines.slice(2) };
  await el.updateComplete;
  expect(button.isConnected).toBe(false);
  expect(el.focusManager.popTopLayer()).toBe(true);
});

it.each([".row", ".model-row"])("retains a moved %s without overriding external focus", async (selector) => {
  const catalog = (ids: string) => {
    const models = [...ids].map((id) => ({ id, label: id }));
    return models.map((model): EngineDescriptor => ({
      id: model.id, label: model.label, kind: "external-adapter", available: true, models,
    }));
  };
  const state = { engines: catalog("abc"), selectedEngineId: "a", selectedModelId: "a" };
  const el = await mount(state);
  q(el, ".trigger")!.click();
  await el.updateComplete;
  const root = el.shadowRoot!;
  const outside = document.createElement("button");
  document.body.append(outside);
  for (const order of ["cab", "bca"]) {
    const button = root.querySelectorAll<HTMLButtonElement>(selector)[2]!;
    button.focus();
    const parent = button.parentElement!;
    const insert = parent.insertBefore.bind(parent);
    // jsdom does not always blur a focused button on a native DOM move.
    parent.insertBefore = (node, before) => {
      if (node.isSameNode(button)) {
        button.blur();
        if (order === "bca") {
          outside.focus();
        }
      }
      return insert(node, before);
    };
    el.menuState = { ...state, engines: catalog(order) };
    await el.updateComplete;
    parent.insertBefore = insert;
    expect(root.querySelector(selector)).toBe(button);
    if (order === "cab") {
      expect(root.activeElement).toBe(button);
    } else {
      expect(document.activeElement).toBe(outside);
    }
  }
});
