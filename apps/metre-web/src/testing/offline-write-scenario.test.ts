/* @vitest-environment jsdom */
import { render } from "lit";
import { assert, expect, it } from "vitest";
import { FocusManager } from "../a11y/focus-manager.js";
import { renderScenario } from "../components/metre-app-scenario.js";
import { resolveScenarioFromQuery } from "./scenario-app-adapter.js";

it("mw-offline-recover renders one named, natively disabled write button", () => {
  const snapshot = resolveScenarioFromQuery("?scenario=mw-offline-recover");
  assert(snapshot?.offline);
  // Keep the scenario detached: no application shell, connected children or clicks.
  const root = document.createElement("div");
  const focus = new FocusManager();
  const home = { catStatus: "idle", guideText: "" } as const;

  function expectControl(label: string) {
    const controls = root.querySelectorAll('[data-testid="offline-write-button"]');
    expect(controls).toHaveLength(1);
    const button = controls[0];
    assert.instanceOf(button, HTMLButtonElement);
    expect(button.type).toBe("button");
    expect(button.matches(":disabled")).toBe(true);
    expect(button.closest('[hidden], [inert], [aria-hidden="true" i]')).toBeNull();
    expect(button.textContent?.trim()).toBe(label);

    // Only the scene's plain labels: valid ID references outrank aria-label and text.
    // This detached check does not model CSS or the full accessible-name algorithm.
    const plainName = (element: Element) => {
      const override = element.getAttribute("aria-label")?.trim();
      if (override) {
        return override;
      }
      const copy = element.cloneNode(true) as Element;
      for (const hidden of copy.querySelectorAll('[hidden], [inert], [aria-hidden="true" i]')) {
        hidden.remove();
      }
      return copy.textContent?.trim() ?? "";
    };
    const ids = button.getAttribute("aria-labelledby")?.match(/\S+/g) ?? [];
    const targets = Array.from(root.querySelectorAll("[id]"));
    const refs = Array.from(new Set(ids))
      .map((id) => targets.find((element) => element.id === id))
      .filter((element) => element !== undefined);
    expect(refs.length ? refs.map(plainName).join(" ") : plainName(button)).toBe(label);
  }

  render(renderScenario(snapshot, focus, home, "dock"), root);
  expectControl("发送");

  const offline = { ...snapshot.offline, writeButtonLabelZh: "离线写入示例" };
  render(renderScenario({ ...snapshot, offline }, focus, home, "dock"), root);
  expectControl(offline.writeButtonLabelZh);
});
