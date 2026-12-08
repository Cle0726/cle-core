// K6: laolao-learning-explore.js (+ .css) migrated into cle-core. The figures / controls /
// render code were ported to ui/src/lib/learning-suite/explore-view.ts (the maths was already
// native in explore.ts, #72); learning-explore-boot.ts installs it as Pinkie.learning.explore;
// styles moved to ui/src/styles/learning-explore.css.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-learning-explore.js   -> 200, empty body
//   laolao-learning-explore.css  -> 200, empty body
// The injection mounts nothing by itself (learning cards call it), so the script draws an RLC
// resonance lab, a logic function on its K-map, a JK flip-flop timing lab and the TCP handshake
// with the native renderer in a panel.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-learning-explore\.(?:js|css)(?:[?#]|$)/;

await captureShots({
  name: "k6-learning-explore",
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
      () => typeof window.Pinkie?.learning?.explore?.render === "function",
      null,
      { timeout: 30_000 },
    );
    await page
      .locator(".agent-chat__composer-shell")
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
      .catch(() => console.warn("k6-learning-explore: composer not visible, using fallback box"));
    const report = await page.evaluate(() => {
      const api = window.Pinkie.learning.explore;
      const host = {
        button(text, onClick, cls) {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = text;
          b.className = cls || "pinkie-il-button";
          b.addEventListener("click", () => void onClick());
          return b;
        },
        preserve: (_el, fn) => fn(),
        uid: () => "shot",
        call: async () => ({}),
      };
      // In the product these visuals render inside the learning card (.pinkie-learning-inline),
      // which owns the --il-* tokens the SVG strokes / fills and the opaque surface read
      // (day + night via its own [data-theme-mode] rule). The legacy injection relied on the
      // same card, so the panel *is* that card here. It sits in the chat column above the
      // composer, like a message would, instead of covering the composer and the icon rail.
      const panel = document.createElement("div");
      panel.id = "k6-learning-explore-shot";
      panel.className = "pinkie-learning-inline";
      const shell = document.querySelector(".agent-chat__composer-shell")?.getBoundingClientRect();
      // run 48010649526 / 48013615048: top:16px still ran into the header pills left of
      // 累计估算. Start below every fixed/sticky overlay near the top that crosses the
      // composer's column, same rule as k6-learning-devices (#545).
      let top = 16;
      if (shell && shell.width > 0) {
        for (const el of document.body.querySelectorAll("*")) {
          if (!/^(fixed|sticky)$/.test(getComputedStyle(el).position)) {
            continue;
          }
          const r = el.getBoundingClientRect();
          const small = r.width * r.height < innerWidth * innerHeight * 0.4;
          const crosses = r.left < shell.right && r.right > shell.left;
          if (r.width > 0 && r.height > 0 && small && crosses && r.top < 160) {
            top = Math.max(top, r.bottom + 12);
          }
        }
      }
      const box =
        shell && shell.width > 0 && shell.top > 200
          ? `left:${Math.round(shell.left)}px;width:${Math.round(shell.width)}px;` +
            `top:${Math.round(top)}px;` +
            `bottom:${Math.round(innerHeight - shell.top + 12)}px;`
          : "inset:16px 16px 16px auto;width:min(760px,calc(100vw - 32px));";
      panel.style.cssText =
        `position:fixed;${box}z-index:9999;margin:0;overflow:auto;display:grid;gap:14px;` +
        "align-content:start;padding:14px;box-shadow:0 8px 32px rgba(0,0,0,.18)";
      document.body.append(panel);
      const mount = (visual) => {
        const element = document.createElement("section");
        const body = document.createElement("div");
        element.append(body);
        panel.append(element);
        const view = {
          body,
          element,
          data: { visual },
          ref: { sessionKey: "agent:learning:main", id: "shot" },
          loaded: true,
          visible: true,
          expanded: true,
          disposed: false,
          scheduleDraw: () => view.draw?.(),
          enqueue() {},
          flush: async () => true,
          say() {},
        };
        api.render(view, host);
        return view;
      };
      const v = (key, label, min, max, extra = {}) => ({ key, label, min, max, ...extra });
      mount({
        kind: "concept_lab",
        title: "RLC 串联谐振",
        definition: {
          concept: "rlc_series",
          vars: [
            v("U", "电源 U", 1, 20, { unit: "V" }),
            v("R", "电阻 R", 1, 100, { unit: "Ω" }),
            v("L", "电感 L", 10, 500, { unit: "mH" }),
            v("C", "电容 C", 1, 100, { unit: "μF" }),
            v("f", "频率 f", 10, 2000, { unit: "Hz", log: true }),
          ],
        },
        state: { values: { U: 10, R: 20, L: 100, C: 10, f: 120 } },
      });
      const tree = {
        op: "or",
        args: [
          {
            op: "and",
            args: [
              { op: "var", name: "A" },
              { op: "var", name: "B" },
            ],
          },
          {
            op: "and",
            args: [
              { op: "not", args: [{ op: "var", name: "A" }] },
              { op: "var", name: "C" },
            ],
          },
        ],
      };
      mount({
        kind: "logic_lab",
        title: "逻辑函数",
        definition: {
          variables: ["A", "B", "C"],
          expression: "AB + A'C + BC",
          sop: [
            [{ v: "A" }, { v: "B" }],
            [{ v: "A", neg: true }, { v: "C" }],
          ],
          outputs: [0, 1, 0, 1, 0, 0, 1, 1],
          tree,
        },
        state: { inputs: { A: 0, B: 1, C: 1 }, view: "kmap" },
      });
      mount({
        kind: "timing_lab",
        title: "JK 触发器",
        definition: {
          device: "jk",
          name: "JK 触发器",
          edge: "falling",
          inputNames: ["J", "K"],
          clocks: 8,
        },
        state: {
          q0: 0,
          inputs: { J: [1, 0, 1, 1, 0, 1, 0, 0], K: [0, 0, 1, 1, 1, 1, 0, 1] },
          cursor: 2,
        },
      });
      mount({
        kind: "sequence_lab",
        title: "TCP 三次握手",
        definition: {
          actors: ["客户端", "服务器"],
          seeds: { x: 100, y: 300 },
          start: ["CLOSED", "LISTEN"],
          why: "三次才能确认双方的发送和接收都正常。",
          messages: [
            { from: 0, to: 1, label: "SYN seq={x}", states: ["SYN-SENT", ""] },
            { from: 1, to: 0, label: "SYN+ACK seq={y} ack={x+1}", states: ["", "SYN-RCVD"] },
            { from: 0, to: 1, label: "ACK ack={y+1}", states: ["ESTABLISHED", "ESTABLISHED"] },
          ],
        },
        state: { step: 2, seeds: { x: 100, y: 300 } },
      });
      const figure = panel.querySelector(".pil-figure");
      const line = panel.querySelector(".pil-axis, .pil-curve, .pil-grid");
      const composer = document.querySelector(".agent-chat__composer-shell");
      return {
        labs: panel.querySelectorAll(".pil-x").length,
        svgs: panel.querySelectorAll("svg.pil-svg").length,
        kmap: Boolean(panel.querySelector("table.pil-kmap")),
        legacy: Object.hasOwn(window, "__pinkieLearningExplore"),
        figureRadius: figure ? getComputedStyle(figure).borderTopLeftRadius : null,
        stroke: line ? getComputedStyle(line).stroke : null,
        surface: getComputedStyle(panel).backgroundColor,
        overlap: composer
          ? Math.round(panel.getBoundingClientRect().bottom - composer.getBoundingClientRect().top)
          : null,
      };
    });
    console.log(`k6-learning-explore: ${JSON.stringify(report)}`);
    if (report.legacy) {
      throw new Error("legacy __pinkieLearningExplore still installed");
    }
    if (report.labs !== 4 || report.svgs < 3 || !report.kmap) {
      throw new Error(
        `native explore renderer did not draw as expected (${JSON.stringify(report)})`,
      );
    }
    if (report.figureRadius !== "12px") {
      throw new Error(`learning-explore.css not applied (${report.figureRadius})`);
    }
    // run 47986976992: --il-* missing → strokes "none", see-through panel, composer covered.
    if (!report.stroke || report.stroke === "none") {
      throw new Error(`figure strokes not drawn, --il-* tokens missing (${report.stroke})`);
    }
    if (/rgba\(.*,\s*0(?:\.\d+)?\)$|transparent/.test(report.surface)) {
      throw new Error(`learning card surface is not opaque (${report.surface})`);
    }
    if (report.overlap !== null && report.overlap > 0) {
      throw new Error(`explore panel overlaps the composer by ${report.overlap}px`);
    }
    if (blocked.size === 0) {
      console.warn("k6-learning-explore: legacy explore injection was never requested");
    } else {
      console.log(`k6-learning-explore: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
