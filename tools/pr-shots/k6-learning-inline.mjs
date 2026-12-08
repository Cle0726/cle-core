// K6: laolao-learning-inline.js (+ .css) migrated into cle-core. The card shell (lazy load,
// journaling, quiz / sentence / MapReduce / function-plot / process-flow cards, hand-off to
// practice / explore / devices) was ported to ui/src/lib/learning-suite/inline-view.ts;
// learning-inline-boot.ts installs it as Pinkie.learning.inline; styles moved to
// ui/src/styles/learning-inline.css.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-learning-inline.js   -> 200, empty body
//   laolao-learning-inline.css  -> 200, empty body
// The shot mounts a quiz, a process flow and a function plot through Pinkie.learning.inline in a
// panel; the gateway is wrapped so only these three cards get canned answers.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-learning-inline\.(?:js|css)(?:[?#]|$)/;

await captureShots({
  name: "k6-learning-inline",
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
      () => typeof window.Pinkie?.learning?.inline?.mount === "function",
      null,
      { timeout: 30_000 },
    );
    await page
      .locator(".agent-chat__composer-shell")
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
      .catch(() => console.warn("k6-learning-inline: composer not visible, using fallback box"));
    await page.evaluate(() => {
      const session = "agent:learning:main";
      const records = {
        "shot-quiz": {
          activity: {
            id: "shot-quiz",
            kind: "single_choice",
            question: "下面哪种结构是“后进先出”？",
            options: [
              { id: "1", label: "栈" },
              { id: "2", label: "队列" },
              { id: "3", label: "链表" },
            ],
            hint: "想想叠起来的盘子。",
            sources: [{ title: "数据结构", location: 42 }],
          },
          visual: null,
          drafts: { revision: 0, items: {} },
        },
        "shot-flow": {
          activity: null,
          visual: {
            definition: {
              steps: [
                {
                  id: "a",
                  label: "预处理",
                  description: "展开 #include 和宏。",
                  output: "翻译单元",
                },
                {
                  id: "b",
                  label: "编译",
                  description: "把 C 代码翻译成汇编。",
                  input: "翻译单元",
                  output: "汇编",
                },
                { id: "c", label: "汇编", input: "汇编", output: "目标文件" },
                { id: "d", label: "链接", input: "目标文件", output: "可执行文件" },
              ],
            },
            state: { selectedStep: "b" },
            revision: 1,
          },
        },
        "shot-plot": {
          activity: null,
          visual: {
            definition: {
              family: "quadratic",
              domain: [-5, 5],
              parameters: [
                { key: "a", label: "a", min: -3, max: 3, step: 0.1 },
                { key: "b", label: "b", min: -5, max: 5, step: 0.5 },
                { key: "c", label: "c", min: -5, max: 5, step: 1 },
              ],
            },
            state: { values: { a: 1, b: -1, c: -2 } },
            revision: 1,
          },
        },
      };
      const sidebarKey = "__laolaoSidebar";
      const sidebar = window[sidebarKey] || (window[sidebarKey] = {});
      const real = sidebar.gwRequest;
      sidebar.gwRequest = (method, params, timeout) => {
        const record = records[params?.id];
        if (record && method.startsWith("pinkie.learning.inline.")) {
          return Promise.resolve(
            method === "pinkie.learning.inline.get"
              ? structuredClone(record)
              : { drafts: { revision: 1 }, visual: structuredClone(record.visual) },
          );
        }
        return typeof real === "function"
          ? real.call(sidebar, method, params, timeout)
          : Promise.reject(new Error("offline"));
      };
      // In the product the cards sit in the message stream of the chat column, above the
      // composer. The panel mirrors that: aligned to .agent-chat__composer-shell, ending 12px
      // above it, so neither the composer nor the icon rail is covered (run 47986704493).
      const panel = document.createElement("div");
      panel.id = "k6-learning-inline-shot";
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
          : "inset:16px 16px 16px auto;width:min(720px,calc(100vw - 32px));";
      panel.style.cssText =
        `position:fixed;${box}z-index:9999;overflow:auto;display:grid;gap:14px;` +
        "align-content:start;padding:14px;border-radius:14px;box-shadow:0 8px 32px rgba(0,0,0,.18)";
      document.body.append(panel);
      for (const [id, kind, title] of [
        ["shot-quiz", "quiz", "课堂小测"],
        ["shot-flow", "process_flow", "C 程序的编译流程"],
        ["shot-plot", "function_plot", "二次函数"],
      ]) {
        const slot = document.createElement("div");
        panel.append(slot);
        window.Pinkie.learning.inline.mount({ v: 1, sessionKey: session, kind, id, title }, slot);
      }
    });
    await page
      .locator("#k6-learning-inline-shot svg")
      .first()
      .waitFor({ state: "attached", timeout: 15_000 });
    const report = await page.evaluate(() => {
      const panel = document.getElementById("k6-learning-inline-shot");
      const card = panel.querySelector(".pinkie-learning-inline");
      // Gaps between cards must not show the empty-chat welcome behind the panel: paint the
      // panel with the card's own (opaque, day/night) surface.
      if (card) {
        panel.style.background = getComputedStyle(card).backgroundColor;
      }
      // The function plot is the last card; scroll it fully into the panel's viewport so
      // the chart bottom is not cut off.
      const plotCard = panel.querySelector(".pinkie-il-plot")?.closest(".pinkie-learning-inline");
      if (plotCard) {
        panel.scrollTop +=
          plotCard.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom + 14;
      }
      const svg = panel.querySelector(".pinkie-il-plot svg");
      const composer = document.querySelector(".agent-chat__composer-shell");
      const panelBox = panel.getBoundingClientRect();
      return {
        cards: panel.querySelectorAll(".pinkie-learning-inline").length,
        options: panel.querySelectorAll(".pinkie-il-choice").length,
        flowSteps: panel.querySelectorAll(".pinkie-il-flow button").length,
        plots: panel.querySelectorAll(".pinkie-il-plot svg").length,
        legacy: Object.hasOwn(window, "__pinkieLearningInline"),
        surface: card ? getComputedStyle(card).getPropertyValue("--il-surface").trim() : "",
        panelBackground: getComputedStyle(panel).backgroundColor,
        formula: panel.querySelector(".pinkie-il-formula")?.textContent ?? null,
        plotCut: svg ? Math.round(svg.getBoundingClientRect().bottom - panelBox.bottom) : null,
        overlap: composer
          ? Math.round(panelBox.bottom - composer.getBoundingClientRect().top)
          : null,
      };
    });
    console.log(`k6-learning-inline: ${JSON.stringify(report)}`);
    if (report.legacy) {
      throw new Error("legacy __pinkieLearningInline still installed");
    }
    if (
      report.cards !== 3 ||
      report.options !== 3 ||
      report.flowSteps !== 4 ||
      report.plots !== 1
    ) {
      throw new Error(`native inline cards did not render as expected (${JSON.stringify(report)})`);
    }
    if (!report.surface) {
      throw new Error("learning-inline.css not applied (--il-surface missing)");
    }
    // run 47986704493: panel covered the composer, rail showed through, formula unsimplified.
    if (report.formula !== "f(x) = x² − x − 2") {
      throw new Error(`quadratic formula not simplified (${report.formula})`);
    }
    if (/rgba\(.*,\s*0(?:\.\d+)?\)$|transparent/.test(report.panelBackground)) {
      throw new Error(`panel surface is not opaque (${report.panelBackground})`);
    }
    if (report.overlap !== null && report.overlap > 0) {
      throw new Error(`inline panel overlaps the composer by ${report.overlap}px`);
    }
    if (report.plotCut === null || report.plotCut > 0) {
      throw new Error(`function plot is cut off by ${report.plotCut}px`);
    }
    if (blocked.size === 0) {
      console.warn("k6-learning-inline: legacy inline injection was never requested");
    } else {
      console.log(`k6-learning-inline: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
