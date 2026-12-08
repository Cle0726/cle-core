// K6: laolao-learning-devices.js (+ .css, + laolao-learning-devices-engine.js) migrated into
// cle-core. learning-devices-boot.ts wires the existing devices-view.ts / devices-engine.ts
// (#72 / #128) onto Pinkie.learning.devices; styles moved to ui/src/styles/learning-devices.css.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-learning-devices.js         -> 200, empty body
//   laolao-learning-devices.css        -> 200, empty body
//   laolao-learning-devices-engine.js  -> 200, empty body
// so the labs below are drawn by the native renderer and styled only by the new stylesheet.
// The injection mounts nothing by itself (learning cards call it), so the script mounts a
// zener lab, a 74LS161 counter after two CP pulses and a pointer-memory trace in a panel.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-learning-devices(?:-engine)?\.(?:js|css)(?:[?#]|$)/;

await captureShots({
  name: "k6-learning-devices",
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
      () => typeof window.Pinkie?.learning?.devices?.render === "function",
      null,
      {
        timeout: 30_000,
      },
    );
    const report = await page.evaluate(async () => {
      const api = window.Pinkie.learning.devices;
      await api.ready;
      let id = 0;
      const host = {
        button(text, onClick, cls) {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = text;
          if (cls) {
            b.className = cls;
          }
          b.addEventListener("click", () => void onClick());
          return b;
        },
        preserve: (_el, fn) => fn(),
        uid: () => `shot${++id}`,
        call: async () => ({}),
      };
      const panel = document.createElement("div");
      panel.id = "k6-learning-devices-shot";
      panel.style.cssText =
        "position:fixed;inset:16px 16px 16px auto;z-index:9999;width:min(720px,calc(100vw - 32px));" +
        "overflow:auto;display:grid;gap:14px;padding:14px;border-radius:14px;" +
        "background:var(--bg, #fff);box-shadow:0 8px 32px rgba(0,0,0,.18)";
      document.body.append(panel);
      const views = [];
      const mount = (visual) => {
        const element = document.createElement("section");
        const body = document.createElement("div");
        element.append(body);
        panel.append(element);
        const view = {
          data: { visual },
          body,
          element,
          draw() {},
          disposed: false,
          visible: true,
          expanded: true,
          generation: 1,
          ref: { sessionKey: "agent:learning:main" },
          enqueue() {},
          say() {},
          flush: async () => true,
        };
        views.push(view);
        api.render(view, host);
        return view;
      };
      const zenerFields = { Vin: 12, R: 330, RL: 1000, Vz: 5.1, Izmin: 1, Pmax: 0.5, PRmax: 0.5 };
      const zenerState = {
        values: { ...zenerFields },
        q: 0,
        seen: [],
        cursor: 0,
        history: [{ values: { ...zenerFields }, q: 0, reason: "初始状态" }],
      };
      mount({
        id: "shot-zener",
        kind: "device_lab",
        title: "稳压管并联稳压实验",
        definition: {
          device: "zener",
          initial: 0,
          values: zenerFields,
          minterms: [],
          exampleFields: [],
        },
        state: zenerState,
      });
      const counterFields = { CLK: 0, CLR_n: 1, LOAD_n: 1, ENP: 1, ENT: 1, DATA: 0 };
      const counter = mount({
        id: "shot-counter",
        kind: "device_lab",
        title: "74LS161 计数器",
        definition: {
          device: "counter161",
          initial: 14,
          values: counterFields,
          minterms: [],
          exampleFields: [],
        },
        state: {
          values: { ...counterFields },
          q: 14,
          seen: [],
          cursor: 0,
          history: [{ values: { ...counterFields }, q: 14, reason: "初始状态" }],
        },
      });
      const pulse = [...counter.body.querySelectorAll("button")].find(
        (b) => b.textContent === "一个 CP 脉冲",
      );
      pulse?.click();
      pulse?.click();
      const memoryBody = document.createElement("div");
      panel.append(memoryBody);
      api.renderMemory(
        memoryBody,
        [
          { id: "a", name: "a", type: "int[3]", values: [10, 20, 30] },
          {
            id: "p",
            name: "p",
            type: "int*",
            values: ["&a[1]"],
            pointer: { target: "a", index: 1 },
          },
        ],
        host,
      );
      const figure = panel.querySelector(".pld-figure");
      return {
        labs: panel.querySelectorAll(".pld-root").length,
        memory: panel.querySelectorAll(".pld-memory").length,
        counterQ: counter.data.visual.state.q,
        legacy: Object.hasOwn(window, "__pinkieLearningDevices"),
        figureRadius: figure ? getComputedStyle(figure).borderTopLeftRadius : null,
      };
    });
    console.log(`k6-learning-devices: ${JSON.stringify(report)}`);
    if (report.legacy) {
      throw new Error("legacy __pinkieLearningDevices still installed");
    }
    if (report.labs !== 2 || report.memory !== 1 || report.counterQ !== 0) {
      throw new Error(
        `native device renderer did not draw as expected (${JSON.stringify(report)})`,
      );
    }
    if (report.figureRadius !== "12px") {
      throw new Error(`learning-devices.css not applied (${report.figureRadius})`);
    }
    if (blocked.size === 0) {
      console.warn("k6-learning-devices: legacy device injections were never requested");
    } else {
      console.log(`k6-learning-devices: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
