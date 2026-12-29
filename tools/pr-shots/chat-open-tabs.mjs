import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { captureShots } from "./lib.mjs";

const out = process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]
  : "pr-shots";
const now = 1767000000000;

for (const activeMode of (process.env.TAB_MODES || "chat,project,metre").split(",")) {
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
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#f3f5eb;color:#284830;font:18px system-ui}main{margin:6% auto;max-width:680px;padding:0 24px}h1{font:600 3em serif}article{padding:24px;background:#fff;border-radius:16px;margin:18px 0}small{letter-spacing:4px;color:#597254}</style><main><small>四季手记　 /　 03</small><h1>春日花园</h1><p>三月，把阳台留给第一批花。</p><article>01　香豌豆　 ·　 沿着木架向上长</article><article>02　金盏花　 ·　 每天晒六小时太阳</article><article>03　矢车菊　 ·　 花盆之间留一掌宽</article></main>`;
  const extra = [
    "窗台布局",
    "种子清单",
    "浇水日历",
    "光照记录",
    "阳台园艺种植记录与春夏两季养护计划（含浇水、施肥和病虫害防治）",
    "四月计划",
    "春季回顾",
  ].map((title, i) =>
    Object.assign({}, item, {
      title,
      id: "work" + i,
      path: "/mock/workspace/work" + i + ".html",
    }),
  );
  const missing = { ...item, id: "missing", title: "上周的花园", exists: false };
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
      "pinkie.artifacts.get": {
        cases: [item, ...extra, missing].map((work) => ({
          match: { id: work.id },
          response: { ok: true, item: work },
        })),
      },
      "pinkie.artifacts.read": { ok: true, data: html, encoding: "utf8", mime: "text/html" },
    },
  };

  await captureShots({
    name: "chat-tabs-" + activeMode,
    route: "chat",
    scenario,
    widths: (process.env.TAB_WIDTHS || "1440,390").split(",").map(Number),
    themes: (process.env.TAB_THEMES || "light,dark").split(","),
    prepare: async ({ page, pinkie }) => {
      page.setDefaultNavigationTimeout(150000);
      if (!pinkie && process.env.PINKIE_SHOT_ASSETS) {
        await page.route(/\.(png|jpg|webp)(\?|$)/, (route) => {
          const file = path.join(
            process.env.PINKIE_SHOT_ASSETS,
            path.basename(new URL(route.request().url()).pathname),
          );
          return existsSync(file) ? route.fulfill({ path: file }) : route.fallback();
        });
      }
      page.on("pageerror", (e) => {
        if (!e.message.includes("serviceWorker")) {
          console.log(e.message.slice(0, 160));
        }
      });
    },
    setup: async ({ page, width, theme, gateway }) => {
      const shot = async (state) => {
        await page.waitForTimeout(150);
        await page.screenshot({
          path: path.join(out, [activeMode, theme, width, state].join("-") + ".png"),
          animations: "disabled",
        });
      };
      page.setDefaultTimeout(30000);
      const chat = page.locator(".pinkie-tabs [role=tab]").first();
      const frame = page.frameLocator(".pinkie-art-inline iframe");
      const open = async (id) => {
        await page.evaluate((workId) => window.PinkieArtifacts.openViewer(workId), id);
        await frame.locator("h1").waitFor();
      };
      await page.locator(".chat-main .chat-thread").first().waitFor({ timeout: 50000 });
      await page.locator("#laolao-splash").waitFor({ state: "hidden" });
      if (process.env.TAB_SAMPLES) {
        await chat.waitFor();
        return (await import("./chat-file-previews.mjs")).filePreviews(page, sessionKey, out);
      }
      await page.locator(".pinkie-file-card__name").first().waitFor();
      await chat.waitFor();
      const buddy = page.locator(".pinkie-buddy__figure").first();
      if (activeMode === "chat") {
        await buddy.waitFor();
        await page.waitForFunction(
          () => document.querySelector(".pinkie-buddy__img.is-front")?.naturalWidth > 0,
        );
      }
      await shot("chat");

      await page.locator(".markdown-file-link").first().click();
      await frame.locator("h1").waitFor();
      await chat.click();
      await page.locator(".pinkie-file-card__name").first().click();
      await frame.locator("h1").waitFor();
      assert.equal(await page.locator(".pinkie-tab").count(), 2);
      assert.equal(await page.locator(".pinkie-art-inline .pinkie-art-view__head").count(), 0);
      assert.equal(
        await page.locator(".pinkie-art-inline iframe").getAttribute("sandbox"),
        "allow-scripts",
      );

      const layout = await page.evaluate(() => {
        const panel = document.querySelector(".pinkie-tab-panel")?.getBoundingClientRect();
        const content = document.querySelector("main.content")?.getBoundingClientRect();
        const actions = document.querySelector(".pinkie-tab-work-actions")?.getBoundingClientRect();
        return {
          fillsContent:
            panel &&
            content &&
            Math.abs(panel.left - content.left) <= 1 &&
            Math.abs(panel.top - content.top) <= 1 &&
            Math.abs(panel.right - content.right) <= 1 &&
            Math.abs(panel.bottom - content.bottom) <= 1,
          hasActions: Boolean(actions && actions.width > 40),
        };
      });
      assert.ok(layout.fillsContent && layout.hasActions, JSON.stringify(layout));
      await shot("web");

      await gateway.emitGatewayEvent("chat", {
        state: "delta",
        sessionKey,
        runId: "garden-run",
        message: { role: "assistant", content: [{ type: "text", text: "正在修改花园标题" }] },
      });
      await page.locator(".pinkie-tab.has-reply").waitFor();
      await shot("reply");

      for (const entry of extra.slice(0, 4)) {
        await open(entry.id);
      }
      await shot("five");

      await chat.click();
      if (activeMode === "chat") {
        await buddy.waitFor();
      }
      await shot("conversation");

      await page.locator(".pinkie-tab-track .pinkie-tab").first().hover();
      await page.locator(".pinkie-tab-close").first().click();
      console.log(activeMode, width, theme, "OK");
    },
  });
}
