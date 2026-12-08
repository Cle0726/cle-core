// Metre has no explanatory copy (coordinator 08:10 / 11:4x). Two surfaces, 1440 / 820, day / night:
//
//   metre-no-guide-stage-*         metre-web empty stage (no session selected). The model is the
//                                  real HOME_STAGE_DEFAULT_MODEL imported from metre-app.ts, so the
//                                  shot shows what the product passes: only the status pills
//                                  「闲着」/「静息中」, no 「选择左侧的会话开始阅读…」 line.
//   metre-no-guide-usage-pinkie-*  the Control UI usage page in Metre mode, settled on its empty
//                                  state: no 「从日期范围开始」 card title and the filter box has no
//                                  「例如 key:… minTokens:2000」 placeholder. Outside Metre both stay
//                                  (ui/src/pages/usage/view.test.ts).
//
// Not a K6 migration: no legacy injection is involved, so nothing is blocked.
import assert from "node:assert/strict";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { captureShots } from "./lib.mjs";

const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });

// ---------------------------------------------------------------------------
// (B) Control UI usage page in Metre mode
// ---------------------------------------------------------------------------
const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys; an unlocked guard keeps it there.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.fs.status": {
      root: "/mock/cle-core",
      workspaceRoot: "/mock/workspace",
      name: "cle-core",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    // No sessions and no totals: the page settles on its empty state.
    "sessions.usage": { sessions: [], totals: null, aggregates: null },
    "usage.cost": {},
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "本周记录",
          displayName: "本周记录",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "metre-no-guide-usage",
  route: "usage",
  scenario,
  async setup({ page }) {
    // captureShots seeds project mode; this init script runs after it, so the reload boots
    // straight into Metre.
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.reload();
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.locator("openclaw-usage-page").waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector("openclaw-usage-page");
        return Boolean(el && !el.usageLoading && Array.isArray(el.usageResult?.sessions));
      },
      null,
      { timeout: 30_000 },
    );
    await page.locator(".usage-empty-state").first().waitFor({ timeout: 15_000 });
    const report = await page.evaluate(() => {
      const pageEl = document.querySelector("openclaw-usage-page");
      const input = document.querySelector(".usage-query-input");
      return {
        path: location.pathname,
        metre: document.documentElement.getAttribute("data-laolao-mode") === "metre",
        emptyTitles: document.querySelectorAll(".usage-empty-state__title").length,
        text: pageEl?.textContent ?? "",
        placeholder: input ? input.getAttribute("placeholder") : null,
      };
    });
    console.log(`metre-no-guide-usage: ${JSON.stringify({ ...report, text: report.text.length })}`);
    assert.equal(report.path, "/usage", "left the usage page");
    assert.equal(report.metre, true, "not in Metre mode");
    assert.equal(report.emptyTitles, 0, "empty-state title still rendered");
    assert.ok(!report.text.includes("从日期范围开始"), "「从日期范围开始」 still shown");
    assert.equal(report.placeholder, "", `filter placeholder still set: ${report.placeholder}`);
    await page.waitForTimeout(300);
  },
});

// ---------------------------------------------------------------------------
// (A) metre-web empty stage
// ---------------------------------------------------------------------------
// Same assembly as 426-sidebar-wire.mjs: serve the real metre-web index.html, drop its live
// <metre-app> mount (it would dial a gateway) and lay out the product components renderLive()
// uses around <metre-home-stage>.
const litEntries = new Set(["lit"]);
for (const file of await readdir(resolve("apps/metre-web/src/components"), { recursive: true })) {
  if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
    continue;
  }
  const text = await readFile(resolve("apps/metre-web/src/components", file), "utf8");
  for (const match of text.matchAll(/from "(lit(?:\/[\w./-]+)?)"/g)) {
    litEntries.add(match[1]);
  }
}
const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
  optimizeDeps: { include: [...litEntries] },
});

async function mountStage(page, base, width, theme) {
  await page.goto(base);
  await page.evaluate((themeValue) => {
    document.documentElement.setAttribute("data-theme", themeValue);
    document.querySelector("metre-app")?.remove();
  }, theme);
  await page.addScriptTag({
    type: "module",
    content: [
      "shell/metre-live-layout.ts",
      "shell/metre-home-stage.ts",
      "topbar/metre-topbar.ts",
      "sidebar/metre-sidebar-panel.ts",
      "composer/metre-composer-bar.ts",
    ]
      .map((file) => `import "/metre/src/components/${file}";`)
      .join("\n"),
  });
  await page.waitForFunction(() =>
    [
      "metre-live-layout",
      "metre-home-stage",
      "metre-topbar",
      "metre-sidebar-panel",
      "metre-composer-bar",
    ].every((tag) => customElements.get(tag)),
  );
  await page.evaluate(
    async ({ overlay, themeValue }) => {
      // The product's own empty-stage model, not a copy.
      const { HOME_STAGE_DEFAULT_MODEL } = await import("/metre/src/components/metre-app.ts");
      const t = Date.now();
      const session = (key, label, minutesAgo) => ({
        session: { key, label, updatedAt: t - minutesAgo * 60_000 },
        children: [],
        depth: 0,
      });
      document.documentElement.style.height = "100%";
      document.body.style.cssText = "margin:0;height:100%";
      const layout = document.createElement("metre-live-layout");
      layout.splitMode = overlay ? "overlay" : "dock";
      layout.sidebarOpen = !overlay;
      layout.style.height = "100vh";
      const topbar = document.createElement("metre-topbar");
      topbar.slot = "topbar";
      topbar.theme = themeValue;
      topbar.sidebarExpanded = !overlay;
      const panel = document.createElement("metre-sidebar-panel");
      panel.slot = "sidebar";
      panel.roots = [
        session("agent:a:main", "重构鉴权模块", 3),
        session("agent:b:main", "整理发布说明", 42),
      ];
      panel.selectedKey = null;
      panel.filter = "all";
      const stage = document.createElement("div");
      stage.slot = "stage";
      const home = document.createElement("metre-home-stage");
      home.model = HOME_STAGE_DEFAULT_MODEL;
      stage.append(home);
      const composer = document.createElement("div");
      composer.slot = "composer";
      composer.append(document.createElement("metre-composer-bar"));
      layout.append(topbar, panel, stage, composer);
      document.body.append(layout);
    },
    { overlay: width < 920, themeValue: theme },
  );
  await page.locator("metre-home-stage .status").waitFor();
  await page.evaluate(() => document.fonts.ready);
}

let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("No server address");
  }
  const base = `http://127.0.0.1:${address.port}/metre/`;
  browser = await chromium.launch({ headless: true });
  for (const width of [1440, 820]) {
    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme,
        locale: "zh-CN",
        timezoneId: "Asia/Shanghai",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date("2026-12-08T15:30:00+08:00"));
        await mountStage(page, base, width, theme);
        const stage = await page.evaluate(() => {
          const root = document.querySelector("metre-home-stage").shadowRoot;
          return {
            guide: root.querySelector(".guide")?.textContent.trim() ?? null,
            status: root.querySelector(".status")?.textContent.replace(/\s+/g, "") ?? "",
            rest: root.querySelector(".cat-rest .label")?.textContent.trim() ?? "",
            text: root.textContent,
          };
        });
        console.log(`metre-no-guide-stage ${width}-${theme}: ${JSON.stringify(stage)}`);
        assert.equal(stage.guide, "", "empty stage still has a guide line");
        assert.ok(!stage.text.includes("选择左侧的会话"), "guide sentence still rendered");
        assert.ok(stage.status.includes("闲着"), `status pill missing: ${stage.status}`);
        assert.equal(stage.rest, "静息中");
        await page.mouse.move(width - 5, 895);
        await page.screenshot({
          path: resolve(out, `metre-no-guide-stage-${width}-${theme}.png`),
          animations: "disabled",
        });
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
