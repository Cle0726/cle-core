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
    await page
      .locator(".agent-chat__composer-shell")
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
      .catch(() => console.warn("k6-learning-devices: composer not visible, using fallback box"));
    // run 48014387472: the occlusion check ran before captureShots' own splash wait, so the
    // entry splash was still on top. Wait for it here, same as lib.mjs does before capture.
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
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
      // run 47986919500: a full-height fixed panel sat under the top bar pills, the right icon
      // rail and the Pinkie sprite. In the product the lab is a card in the chat column, so the
      // panel takes the composer's column, starts below every fixed/sticky overlay at the top
      // and pulls its edges back from any overlay left inside that box (sprite, rail, search).
      const panel = document.createElement("div");
      panel.id = "k6-learning-devices-shot";
      panel.className = "pinkie-learning-inline";
      const overlays = [...document.body.querySelectorAll("*")]
        .filter((el) => /^(fixed|sticky)$/.test(getComputedStyle(el).position))
        .map((el) => el.getBoundingClientRect())
        .filter(
          (r) => r.width > 0 && r.height > 0 && r.width * r.height < innerWidth * innerHeight * 0.4,
        );
      const shell = document.querySelector(".agent-chat__composer-shell")?.getBoundingClientRect();
      const box = {
        left: 16,
        right: Math.min(innerWidth - 16, 16 + 760),
        top: 16,
        bottom: innerHeight - 16,
      };
      if (shell && shell.width > 0 && shell.top > 200) {
        Object.assign(box, { left: shell.left, right: shell.right, bottom: shell.top - 12 });
      }
      const crosses = (r) =>
        r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
      for (const r of overlays.filter((o) => o.top < 160 && crosses(o))) {
        box.top = Math.max(box.top, r.bottom + 12);
      }
      for (const r of overlays.filter(crosses)) {
        // Keep the bigger remainder: trim the edge the overlay is closest to.
        const cut = [
          ["right", (r.left - 12 - box.left) * (box.bottom - box.top)],
          ["bottom", (box.right - box.left) * (r.top - 12 - box.top)],
          ["left", (box.right - r.right - 12) * (box.bottom - box.top)],
        ].toSorted((x, y) => y[1] - x[1])[0][0];
        if (cut === "right") {
          box.right = r.left - 12;
        } else if (cut === "bottom") {
          box.bottom = r.top - 12;
        } else {
          box.left = r.right + 12;
        }
      }
      panel.style.cssText =
        `position:fixed;left:${Math.round(box.left)}px;top:${Math.round(box.top)}px;` +
        `width:${Math.round(box.right - box.left)}px;height:${Math.round(box.bottom - box.top)}px;` +
        "z-index:9999;margin:0;overflow:auto;display:grid;gap:14px;align-content:start;" +
        "padding:14px;box-sizing:border-box;box-shadow:0 8px 32px rgba(0,0,0,.18)";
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
      const panelBox = panel.getBoundingClientRect();
      const composer = document.querySelector(".agent-chat__composer-shell");
      // Every visible text node in the panel must be the topmost thing at its centre.
      const covered = [];
      for (const el of panel.querySelectorAll("*")) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        if (
          !own ||
          r.width === 0 ||
          x < panelBox.left ||
          x > panelBox.right ||
          y < panelBox.top ||
          y > panelBox.bottom
        ) {
          continue;
        }
        const top = document.elementFromPoint(x, y);
        if (top && !panel.contains(top)) {
          covered.push(
            `${el.textContent.trim().slice(0, 16)} <- ${top.tagName.toLowerCase()}.${String(top.className?.baseVal ?? top.className).split(" ")[0]}`,
          );
        }
      }
      return {
        box: [panelBox.left, panelBox.top, panelBox.right, panelBox.bottom].map(Math.round),
        covered: covered.slice(0, 8),
        // pointer-events:none overlays (the sprite) are invisible to elementFromPoint.
        overlayHits: overlays
          .filter(crosses)
          .map((r) => [r.left, r.top, r.right, r.bottom].map(Math.round)),
        overlap: composer
          ? Math.round(panelBox.bottom - composer.getBoundingClientRect().top)
          : null,
        surface: getComputedStyle(panel).backgroundColor,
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
    // run 47986919500: top bar pills, search ring, icon rail and the Pinkie sprite covered labels.
    if (report.overlayHits.length > 0) {
      throw new Error(`device panel still crosses overlays ${JSON.stringify(report.overlayHits)}`);
    }
    if (report.covered.length > 0) {
      throw new Error(`device panel labels are covered: ${report.covered.join(" | ")}`);
    }
    if (report.overlap !== null && report.overlap > 0) {
      throw new Error(`device panel overlaps the composer by ${report.overlap}px`);
    }
    if (/rgba\(.*,\s*0(?:\.\d+)?\)$|transparent/.test(report.surface)) {
      throw new Error(`device panel surface is not opaque (${report.surface})`);
    }
    if (blocked.size === 0) {
      console.warn("k6-learning-devices: legacy device injections were never requested");
    } else {
      console.log(`k6-learning-devices: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
