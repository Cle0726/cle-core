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
    // run 48036765414: the panel box was measured while the entry splash was still up, before
    // the header pills and the Pinkie sprite existed, so it ran under both. Wait for the splash
    // here, same as k6-learning-devices (#545) and lib.mjs before capture.
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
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
              // run 48036765414: inline-view keeps one y scale for the whole slider envelope
              // (by design, so dragging does not rescale). With a∈[-3,3], b/c∈[-5,5] on [-5,5]
              // that is ±121.8 and the parabola looked flat; ranges sized for a readable curve.
              domain: [-3, 3],
              parameters: [
                { key: "a", label: "a", min: 0.5, max: 2, step: 0.1 },
                { key: "b", label: "b", min: -2, max: 2, step: 0.5 },
                { key: "c", label: "c", min: -3, max: 3, step: 1 },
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
      const shellEl = document.querySelector(".agent-chat__composer-shell");
      const shell = shellEl?.getBoundingClientRect();
      const box = {
        left: Math.max(16, innerWidth - 16 - 720),
        right: innerWidth - 16,
        top: 16,
        bottom: innerHeight - 16,
      };
      if (shell && shell.width > 0 && shell.top > 200) {
        Object.assign(box, { left: shell.left, right: shell.right, bottom: shell.top - 12 });
      }
      const area = innerWidth * innerHeight;
      const shown = (el, r) => {
        const cs = getComputedStyle(el);
        return (
          r.width > 0 &&
          r.height > 0 &&
          cs.display !== "none" &&
          cs.visibility !== "hidden" &&
          Number(cs.opacity) > 0
        );
      };
      const crosses = (r) =>
        r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
      const name = (el) =>
        `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}` +
        `.${String(el.className?.baseVal ?? el.className).split(" ")[0]}`;
      const trims = [];
      const candidates = [...document.body.querySelectorAll("*")].filter(
        (el) => !(shellEl && (shellEl.contains(el) || el.contains(shellEl))),
      );
      // run 48010649526 / 48013615048 / 48036765414: the header pills left of 累计估算 still
      // sat over the panel top. The header strip is not always fixed/sticky (layout.css drops
      // .topbar to static), so clear every visible painted thing in the top band of the
      // column, whatever its position.
      for (const el of candidates) {
        const r = el.getBoundingClientRect();
        const painted =
          /^(IMG|SVG|CANVAS|BUTTON|INPUT|svg)$/.test(el.tagName) ||
          [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (
          painted &&
          r.top < 160 &&
          r.bottom < 240 &&
          r.width * r.height < area * 0.4 &&
          crosses(r) &&
          shown(el, r) &&
          r.bottom + 12 > box.top
        ) {
          box.top = r.bottom + 12;
          trims.push(`top<-${name(el)}`);
        }
      }
      // Positioned decorations inside the box (the Pinkie sprite above the composer, the rail):
      // trim the edge that keeps the biggest remainder, same rule as k6-learning-devices (#545).
      for (const el of candidates) {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const decor =
          el.id === "pk-sprite" ||
          /^(IMG|CANVAS|svg)$/.test(el.tagName) ||
          (cs.backgroundImage !== "none" && !cs.backgroundImage.startsWith("linear-gradient"));
        if (
          !/^(fixed|absolute|sticky)$/.test(cs.position) ||
          !decor ||
          r.width * r.height > area * 0.25 ||
          !crosses(r) ||
          !shown(el, r)
        ) {
          continue;
        }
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
        trims.push(`${cut}<-${name(el)}`);
      }
      panel.dataset.trims = JSON.stringify(trims);
      panel.style.cssText =
        `position:fixed;left:${Math.round(box.left)}px;top:${Math.round(box.top)}px;` +
        `width:${Math.round(box.right - box.left)}px;height:${Math.round(box.bottom - box.top)}px;` +
        "box-sizing:border-box;z-index:9999;overflow:auto;display:grid;gap:14px;" +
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
    // run 48155134145: a card that leaves the panel viewport unloads (inline-view.ts setVisible ->
    // unload), so with the panel scrolled to the plot the quiz at the top had no options. Count
    // the quiz options while the quiz is in view, before scrolling down to the plot.
    await page.waitForFunction(
      () => {
        const panel = document.getElementById("k6-learning-inline-shot");
        if (!panel) {
          return false;
        }
        panel.scrollTop = 0;
        const count = panel.querySelectorAll(".pinkie-il-choice").length;
        panel.dataset.options = String(count);
        return count === 3;
      },
      null,
      { polling: 200, timeout: 15_000 },
    );
    // run 48044813553: cards load only once they intersect (IntersectionObserver, clipped by
    // the panel's overflow). After the top trims the plot card sat below the panel fold and
    // never drew its svg. Keep the panel scrolled to its end while the cards load; the scroll
    // is set again before measuring.
    await page.waitForFunction(
      () => {
        const panel = document.getElementById("k6-learning-inline-shot");
        if (!panel) {
          return false;
        }
        panel.scrollTop = panel.scrollHeight;
        return Boolean(panel.querySelector(".pinkie-il-plot svg"));
      },
      null,
      { polling: 200, timeout: 15_000 },
    );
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
        // run 48036765414: that left the quiz card sliced at the panel top (buttons without
        // their question). Snap down to the next card boundary so the first visible card is
        // whole; the plot stays fully in view as long as its own top is not passed.
        const need = panel.scrollTop;
        const next = [...panel.children]
          .map((slot) => slot.offsetTop - 14)
          .filter((y) => y >= need - 1)
          .toSorted((x, y) => x - y)[0];
        const plotSlot = [...panel.children].find((slot) => slot.contains(plotCard));
        if (next !== undefined && plotSlot && next <= plotSlot.offsetTop - 14) {
          const room = panel.scrollHeight - panel.clientHeight;
          if (room < next) {
            // Like the empty stream space under the newest message.
            const spacer = document.createElement("div");
            spacer.style.height = `${Math.ceil(next - room)}px`;
            panel.append(spacer);
          }
          panel.scrollTop = next;
        }
      }
      const svg = panel.querySelector(".pinkie-il-plot svg");
      // Pinkie night: only [data-pinkie-night], data-theme-mode removed for the probe.
      const root = document.documentElement;
      const savedMode = root.getAttribute("data-theme-mode");
      const savedNight = root.getAttribute("data-pinkie-night");
      root.removeAttribute("data-theme-mode");
      root.setAttribute("data-pinkie-night", "");
      const errorProbe = document.createElement("p");
      errorProbe.className = "pinkie-il-error";
      errorProbe.textContent = "probe";
      card?.append(errorProbe);
      const night = {
        surface: card ? getComputedStyle(card).getPropertyValue("--il-surface").trim() : null,
        error: card ? getComputedStyle(errorProbe).color : null,
      };
      errorProbe.remove();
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
      const composer = document.querySelector(".agent-chat__composer-shell");
      const panelBox = panel.getBoundingClientRect();
      const firstShown = [...panel.children].find(
        (slot) => slot.getBoundingClientRect().bottom > panelBox.top + 14,
      );
      return {
        night,
        box: [panelBox.left, panelBox.top, panelBox.right, panelBox.bottom].map(Math.round),
        trims: JSON.parse(panel.dataset.trims || "[]"),
        firstCut: firstShown
          ? Math.round(panelBox.top + 14 - firstShown.getBoundingClientRect().top)
          : null,
        plotTopCut: plotCard
          ? Math.round(panelBox.top - plotCard.getBoundingClientRect().top)
          : null,
        cards: panel.querySelectorAll(".pinkie-learning-inline").length,
        // Counted while the quiz was in view (see above); it may have unloaded since.
        options: Number(panel.dataset.options ?? 0),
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
    // kreview @a34a0050 / mac-review @42487429: Pinkie night with only [data-pinkie-night].
    if (report.night.surface !== "#211b2b" || report.night.error !== "rgb(243, 168, 195)") {
      throw new Error(
        `Pinkie night ([data-pinkie-night] only) not applied ${JSON.stringify(report.night)}`,
      );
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
    // run 48036765414: panel under the header pills and the sprite, quiz card sliced at the top.
    const [left, top, right, bottom] = report.box;
    if (right - left < 340 || bottom - top < 320) {
      throw new Error(`inline panel box too small after trims ${JSON.stringify(report)}`);
    }
    if (report.firstCut === null || report.firstCut > 1) {
      throw new Error(`first visible card is cut off by ${report.firstCut}px`);
    }
    if (report.plotTopCut === null || report.plotTopCut > 0) {
      throw new Error(`function plot top is cut off by ${report.plotTopCut}px`);
    }
    if (blocked.size === 0) {
      console.warn("k6-learning-inline: legacy inline injection was never requested");
    } else {
      console.log(`k6-learning-inline: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
