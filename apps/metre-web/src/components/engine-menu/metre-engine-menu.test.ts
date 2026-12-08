/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { FocusManager } from "../../a11y/focus-manager.js";
import type { EngineDescriptor, EngineMenuState } from "./engine-menu-state.js";
import "./metre-engine-menu.js";
import type { MetreEngineMenu } from "./metre-engine-menu.js";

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

async function mount(state: EngineMenuState): Promise<MetreEngineMenu> {
  const el = document.createElement("metre-engine-menu") as MetreEngineMenu;
  el.focusManager = new FocusManager();
  el.menuState = state;
  document.body.append(el);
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
});
