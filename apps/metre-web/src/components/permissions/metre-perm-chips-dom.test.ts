/* @vitest-environment jsdom */
// 外部引擎（runtimePolicy 非空）下只留档位芯片，不渲染 .pk-perm-note 说明句。
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-perm-chips.js";
import type { MetrePermChips } from "./metre-perm-chips.js";
import { ANTIGRAVITY_RUNTIME_POLICY } from "./perm-policy.js";

const snapshot = { hash: "h", file: { version: 1, agents: { metre: { security: "full", ask: "off" } } } };

async function mount(runtimePolicy: MetrePermChips["runtimePolicy"]): Promise<MetrePermChips> {
  const element = document.createElement("metre-perm-chips");
  element.gateway = { get: async () => snapshot, set: async () => snapshot } as unknown as MetrePermChips["gateway"];
  element.runtimePolicy = runtimePolicy;
  document.body.append(element);
  await element.updateComplete;
  await vi.waitFor(() => expect(element.shadowRoot?.querySelector(".pk-perm-chip")).not.toBeNull());
  await element.updateComplete;
  return element;
}

describe("<metre-perm-chips> runtime policy note", () => {
  afterEach(() => document.body.replaceChildren());

  it("external engine (runtimePolicy set): no .pk-perm-note, chips still rendered", async () => {
    const element = await mount(ANTIGRAVITY_RUNTIME_POLICY);
    expect(element.shadowRoot?.querySelector(".pk-perm-note")).toBeNull();
    expect(element.shadowRoot?.querySelector('[data-chip-id="runtime-mode"]')).not.toBeNull();
  });

  it("built-in engine (runtimePolicy null): no .pk-perm-note either", async () => {
    const element = await mount(null);
    expect(element.shadowRoot?.querySelector(".pk-perm-note")).toBeNull();
  });
});
