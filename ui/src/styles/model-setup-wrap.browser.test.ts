/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import { openModelSetupWizard } from "../pages/config/model-setup-wizard.ts";
import modelCss from "./model-setup.css?raw";
import settingsCss from "./settings-user.css?raw";

const provider = "ProviderEnterpriseWestRegionConfiguration".slice(0, 40);

describe("model setup in narrow settings", () => {
  it.each(["picker", "edit", "error"] as const)(
    "keeps long %s text and actions inside the wizard",
    (mode) => {
      const frame = document.createElement("iframe");
      frame.style.cssText = "width:320px;height:600px;border:0";
      document.body.append(frame);
      try {
        const doc = frame.contentDocument!;
        const style = doc.createElement("style");
        style.textContent = settingsCss + modelCss;
        doc.head.append(style);
        doc.body.innerHTML = `
        <div id="laolao-user-settings" style="inset:0;width:100%;font-family:monospace">
          <div class="pinkie-user-settings__scroll">
            <section class="pinkie-user-settings__card pinkie-model-setup">
              <div class="pinkie-model-setup__list"></div>
            </section>
          </div>
        </div>`;
        const listHost = doc.querySelector<HTMLElement>(".pinkie-model-setup__list")!;
        const wizard = openModelSetupWizard(
          {
            doc,
            win: frame.contentWindow!,
            listHost,
            presets: [
              { id: "custom", label: provider },
              { id: "example", label: "Example" },
            ],
            call: async () => {
              throw new Error("No model requests in a layout test");
            },
            onSaved: () => {},
            onClose: () => {},
          },
          mode === "picker"
            ? null
            : { id: "fixture", preset: "custom", label: mode === "edit" ? provider : "Example" },
        );
        if (mode === "error") {
          const result = wizard.querySelector<HTMLElement>(".pinkie-model-setup__result")!;
          result.hidden = false;
          result.dataset.tone = "error";
          result.textContent = "模型标识：" + "NoSuchSyntheticProviderForModel".repeat(4);
        }

        const action = wizard.querySelector<HTMLButtonElement>(
          ".pinkie-user-settings__actions button:last-child",
        )!;
        expect(wizard.clientWidth).toBeGreaterThan(0);
        expect(action.clientWidth).toBeGreaterThan(0);
        expect(wizard.scrollWidth).toBe(wizard.clientWidth);
        expect(action.getBoundingClientRect().right).toBeLessThanOrEqual(
          wizard.getBoundingClientRect().right,
        );
      } finally {
        frame.remove();
      }
    },
  );
});
