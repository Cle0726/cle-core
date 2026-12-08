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
    // mac-review 20:27Z: like k6-learning-devices, open the dialog only after the entry splash is
    // gone so the top bar is laid out.
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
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
      // run 47986948675: result and wave sat below the fold. Scroll the dialog to its end so
      // the checked RC result (value + waveform) is what the shot shows, fully in view.
      await new Promise((r) => {
        requestAnimationFrame(() => requestAnimationFrame(r));
      });
      if (dialog) {
        dialog.scrollTop = dialog.scrollHeight;
      }
      const diagram = body.querySelector(".pinkie-practice-diagram");
      const fieldEl = body.querySelector(".pinkie-practice-field");
      const waveEl = body.querySelector("svg.pinkie-practice-wave");
      const verdict = body.querySelector(".pinkie-il-verdict");
      const box = dialog?.getBoundingClientRect();
      const inView = (el) => {
        const r = el?.getBoundingClientRect();
        return Boolean(r && box && r.height > 0 && r.top >= box.top && r.bottom <= box.bottom);
      };
      const left = (el) => (el ? Math.round(el.getBoundingClientRect().left) : null);
      // Pinkie night: only [data-pinkie-night], data-theme-mode removed for the probe.
      const root = document.documentElement;
      const savedMode = root.getAttribute("data-theme-mode");
      const savedNight = root.getAttribute("data-pinkie-night");
      root.removeAttribute("data-theme-mode");
      root.setAttribute("data-pinkie-night", "");
      const nightSurface = dialog
        ? getComputedStyle(dialog).getPropertyValue("--il-surface").trim()
        : null;
      if (savedMode === null) {
        root.removeAttribute("data-theme-mode");
      } else {
        root.setAttribute("data-theme-mode", savedMode);
      }
      if (savedNight === null) {
        root.removeAttribute("data-pinkie-night");
      } else {
        root.setAttribute("data-pinkie-night", savedNight);
      }
      return {
        nightSurface,
        dialogTop: box ? Math.round(box.top) : null,
        topbarBottom: Math.round(
          document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0,
        ),
        waveInView: inView(waveEl),
        verdict: inView(verdict) ? verdict.textContent : null,
        tabsLeft: left(dialog?.querySelector(".pinkie-il-items")),
        slotLeft: left(slot),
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
    // kreview @bca554a8 / mac-review @6ad12fcf: Pinkie night with only [data-pinkie-night].
    if (report.nightSurface !== "#211b2b") {
      throw new Error(
        `Pinkie night ([data-pinkie-night] only) not applied (${report.nightSurface})`,
      );
    }
    if (!report.waveInView || !report.verdict?.includes("3.160603 V")) {
      throw new Error(`RC result is not fully in view (${JSON.stringify(report)})`);
    }
    if (report.topbarBottom > 0 && report.dialogTop < report.topbarBottom) {
      throw new Error(
        `practice dialog covers the top bar (${report.dialogTop} < ${report.topbarBottom})`,
      );
    }
    if (report.tabsLeft !== report.slotLeft) {
      throw new Error(`form and tabs are not aligned (${report.slotLeft} vs ${report.tabsLeft})`);
    }
    if (blocked.size === 0) {
      throw new Error("k6-learning-practice: legacy practice injection was never requested");
    }
    console.log(`k6-learning-practice: blocked ${[...blocked].join(", ")}`);
    await page.waitForTimeout(300);
  },
});
