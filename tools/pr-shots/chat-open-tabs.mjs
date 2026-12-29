import { existsSync } from "node:fs";
import path from "node:path";
import { captureShots } from "./lib.mjs";
const out = process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]
  : "pr-shots";
const now = Date.now();
for (const activeMode of ["chat"]) {
  const agentId = activeMode === "chat" ? "main" : activeMode;
  const sessionKey = "agent:" + agentId + ":main";
  const item = {
    id: "garden",
    kind: "html",
    title: "春日花园",
    path: "/mock/workspace/garden.html",
    exists: true,
    sessionKey,
    agentId,
    versions: [{ v: 1, ts: now - 1500, snapshot: true, size: 320 }],
  };
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#f3f5eb;color:#284830;font:18px system-ui}main{margin:8%;max-width:650px}h1{font:600 3em serif}article{padding:24px;background:#fff;border-radius:16px;margin:18px 0}small{letter-spacing:4px;color:#597254}</style><main><small>四季手记　 /　 03</small><h1>春日花园</h1><p>三月，把阳台留给第一批花。</p><article>01　香豌豆　 ·　 沿着木架向上长</article><article>02　金盏花　 ·　 每天晒六小时太阳</article><article>03　矢车菊　 ·　 花盆之间留一掌宽</article></main>`;
  const scenario = {
    sessionKey,
    activeMode,
    assistantName: "碧琪",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "帮我做一个春天的阳台种植手记网页。" }],
        timestamp: now - 5000,
      },
      {
        role: "assistant",
        content: [
          { type: "text", text: "做好了，点这里看 [春日花园](/mock/workspace/garden.html)。" },
        ],
        timestamp: now - 2000,
      },
    ],
    methodResponses: {
      "skills.status": {
        workspaceDir: "/mock/workspace",
        managedSkillsDir: "/mock/skills",
        skills: [],
      },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
      "sessions.list": {
        sessions: [
          {
            key: sessionKey,
            agentId,
            kind: "direct",
            label: "阳台种植手记",
            displayName: "阳台种植手记",
            updatedAt: now,
          },
        ],
      },
      "pinkie.artifacts.list": { ok: true, items: [item] },
      "pinkie.artifacts.get": { ok: true, item },
      "pinkie.artifacts.read": { ok: true, data: html, encoding: "utf8", mime: "text/html" },
    },
  };
  await captureShots({
    name: "chat-tabs-" + activeMode,
    route: "chat",
    scenario,
    widths: [1440, 820, 390],
    themes: ["light"],
    prepare: async ({ page, theme, pinkie }) => {
      if (!pinkie && process.env.PINKIE_SHOT_ASSETS)
        await page.route(/\.(png|jpg|webp)(\?|$)/, (route) => {
          const file = path.join(
            process.env.PINKIE_SHOT_ASSETS,
            path.basename(new URL(route.request().url()).pathname),
          );
          return existsSync(file) ? route.fulfill({ path: file }) : route.fallback();
        });
      page.on("pageerror", (e) => console.log(e.message.slice(0, 160)));
      if (!pinkie)
        await page.addInitScript(
          ({ theme, sessionKey, activeMode }) => {
            if (window.top !== window) return;
            localStorage.setItem("openclaw.i18n.locale", "zh-CN");
            localStorage.setItem("laolao:active-mode", activeMode);
            localStorage.setItem("laolao.workspaceMode.v1", activeMode);
            sessionStorage.setItem("laolao:startup-home-seen", "1");
            const gatewayUrl = location.origin.replace(/^http/, "ws");
            const settings = JSON.stringify({
              gatewayUrl,
              token: "mock",
              sessionKey,
              lastActiveSessionKey: sessionKey,
              themeMode: theme,
              navCollapsed: false,
            });
            localStorage.setItem("openclaw.control.settings.v1", settings);
            localStorage.setItem("openclaw.control.settings.v1:" + gatewayUrl, settings);
          },
          { theme, sessionKey, activeMode },
        );
    },
    setup: async ({ page, width, theme }) => {
      await page.locator(".chat-thread").first().waitFor({ timeout: 45000 });
      await page.locator("#laolao-splash").waitFor({ state: "hidden" });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(out, "empty-" + width + ".png") });
      await page.locator(".markdown-file-link").first().click({ timeout: 5000 });
      await page.locator(".pinkie-art-inline iframe").waitFor({ timeout: 5000 });
      await page.frameLocator(".pinkie-art-inline iframe").locator("h1").waitFor();
      await page.locator(".pinkie-tabs [role=tab]").first().click();
      await page.locator(".pinkie-file-card__name").first().click();
      await page.frameLocator(".pinkie-art-inline iframe").locator("h1").waitFor();
      if ((await page.locator(".pinkie-tab").count()) !== 2) throw Error("duplicate artifact");
      console.log(
        await page.evaluate(() =>
          [
            ...document.querySelectorAll(".pinkie-tabs,.pinkie-tab-panel,.pinkie-art-view__head"),
          ].map((e) => [
            e.className,
            e.parentElement.className,
            e.offsetLeft,
            e.offsetTop,
            e.offsetWidth,
            e.offsetHeight,
            e.innerText.slice(0, 45),
          ]),
        ),
      );
    },
  });
}
