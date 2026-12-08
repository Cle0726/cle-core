// K6: laolao-learning-practice.js (+ .css) migrated into cle-core. The card renderer was
// ported to ui/src/lib/learning-suite/practice-view.ts; learning-practice-boot.ts wires it and
// the existing 「练习与实验」 dialog (practice.ts, #72) onto Pinkie.learning.practice; styles
// moved to ui/src/styles/learning-practice.css.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-learning-practice.js   -> 200, empty body
//   laolao-learning-practice.css  -> 200, empty body
// The script opens the native dialog and draws a checked RC circuit card into its card slot
// with the native renderer (learning cards are not mounted natively yet: that is the inline PR).
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-learning-practice\.(?:js|css)(?:[?#]|$)/;

await captureShots({
  name: "k6-learning-practice",
  route: "chat",
  widths: [1440, 820],
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    await page.reload();
    await page.waitForFunction(
      () => typeof window.Pinkie?.learning?.practice?.render === "function",
      null,
      { timeout: 30_000 },
    );
    const report = await page.evaluate(async () => {
      const api = window.Pinkie.learning.practice;
      await api.open("agent:learning:main");
      const dialog = document.querySelector("dialog.pinkie-practice-dialog");
      const slot = dialog?.lastElementChild;
      let id = 0;
      const host = {
        node(tag, cls, text) {
          const n = document.createElement(tag);
          if (cls) {
            n.className = cls;
          }
          if (text !== undefined) {
            n.textContent = String(text);
          }
          return n;
        },
        button(text, onClick, cls) {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = text;
          b.className = cls || "pinkie-il-button";
          b.addEventListener("click", () => void onClick());
          return b;
        },
        preserve: (_el, fn) => fn(),
        uid: () => `shot${++id}`,
        call: async () => ({}),
        mergeState: (state, patch) => ({ ...state, ...patch }),
      };
      const element = document.createElement("section");
      const body = document.createElement("div");
      element.append(body);
      slot?.append(element);
      const view = {
        body,
        element,
        data: {
          visual: {
            kind: "circuit_lab",
            state: {
              prediction: "约 3.2V",
              checked: true,
              parameters: { circuit: "rc", voltage: 5, r1: 100, capacitance: 10, time: 0.001 },
            },
            analysis: {
              value: 3.1606027941,
              unit: "V",
              formula: "uC = U(1 − e^(−t/τ))",
              tau: 0.001,
              samples: Array.from({ length: 21 }, (_, i) => ({
                x: i * 0.00025,
                y: 5 * (1 - Math.exp(-i * 0.25)),
              })),
              note: "理想电容，忽略电源内阻。",
            },
          },
        },
        ref: { sessionKey: "agent:learning:main", id: "shot-rc" },
        pending: new Map(),
        disposed: false,
        visible: true,
        expanded: true,
        renderContent() {},
        enqueue() {},
        flush: async () => true,
        say() {},
        load: async () => undefined,
      };
      api.render(view, host);
      const diagram = body.querySelector(".pinkie-practice-diagram");
      const fieldEl = body.querySelector(".pinkie-practice-field");
      return {
        dialog: Boolean(dialog?.open),
        tabs: dialog ? dialog.querySelectorAll(".pinkie-il-items button").length : 0,
        wave: Boolean(body.querySelector("svg.pinkie-practice-wave")),
        legacy: Object.hasOwn(window, "__pinkieLearningPractice"),
        diagramRadius: diagram ? getComputedStyle(diagram).borderTopLeftRadius : null,
        fieldDisplay: fieldEl ? getComputedStyle(fieldEl).display : null,
      };
    });
    console.log(`k6-learning-practice: ${JSON.stringify(report)}`);
    if (report.legacy) {
      throw new Error("legacy __pinkieLearningPractice still installed");
    }
    if (!report.dialog || report.tabs < 8 || !report.wave) {
      throw new Error(`native practice did not draw as expected (${JSON.stringify(report)})`);
    }
    if (report.diagramRadius !== "10px" || report.fieldDisplay !== "grid") {
      throw new Error(`learning-practice.css not applied (${JSON.stringify(report)})`);
    }
    if (blocked.size === 0) {
      console.warn("k6-learning-practice: legacy practice injection was never requested");
    } else {
      console.log(`k6-learning-practice: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
