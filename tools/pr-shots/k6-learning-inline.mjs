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
      const panel = document.createElement("div");
      panel.id = "k6-learning-inline-shot";
      panel.style.cssText =
        "position:fixed;inset:16px 16px 16px auto;z-index:9999;width:min(720px,calc(100vw - 32px));" +
        "overflow:auto;display:grid;gap:14px;padding:14px;border-radius:14px;" +
        "background:var(--bg, #fff);box-shadow:0 8px 32px rgba(0,0,0,.18)";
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
      return {
        cards: panel.querySelectorAll(".pinkie-learning-inline").length,
        options: panel.querySelectorAll(".pinkie-il-choice").length,
        flowSteps: panel.querySelectorAll(".pinkie-il-flow button").length,
        plots: panel.querySelectorAll(".pinkie-il-plot svg").length,
        legacy: Object.hasOwn(window, "__pinkieLearningInline"),
        surface: card ? getComputedStyle(card).getPropertyValue("--il-surface").trim() : "",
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
    if (blocked.size === 0) {
      console.warn("k6-learning-inline: legacy inline injection was never requested");
    } else {
      console.log(`k6-learning-inline: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
