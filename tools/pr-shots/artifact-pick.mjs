// Scenario: pick an element inside a web artifact preview and get it into the composer.
// Prints what the page did so the result can be read from the job log.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[artifact-pick] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const sessionKey = "agent:main:art-pick";
const reply = "首页做好了，打开作品就能预览。";
const html = `<!doctype html><html><body style="margin:0;font-family:sans-serif;background:#fff8fb;color:#4a2a3b">
<header style="padding:16px 24px"><h2 id="hero">季度复盘看板</h2></header>
<main style="padding:0 24px"><p class="lead">完成率 94%</p>
<a class="cta" href="https://example.invalid/away" style="display:inline-block;padding:8px 16px;border:1px solid #d6568f">查看详情</a>
<div style="height:1600px"></div></main>
<script>document.body.dataset.ran = "1";</script></body></html>`;

const item = {
  id: "art-1",
  kind: "html",
  title: "季度复盘看板",
  filename: "dashboard.html",
  path: "/mock/workspace/dashboard.html",
  exists: true,
  bytes: 4280,
  updatedAt: now - 120_000,
  sessionKey,
  agentId: "main",
  versions: [{ v: 1, snapshot: true, bytes: 4280, createdAt: now - 120_000 }],
};

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "做一个首页。" }], timestamp: now - 5000 },
    { role: "assistant", content: [{ type: "text", text: reply }], timestamp: now - 2000 },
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
          agentId: "main",
          kind: "direct",
          label: "首页",
          displayName: "首页",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
    "pinkie.artifacts.list": { ok: true, cursor: null, items: [item] },
    "pinkie.artifacts.get": { ok: true, item },
    "pinkie.artifacts.read": { ok: true, data: html, encoding: "utf8", mime: "text/html" },
  },
};

const rect = (node) => {
  const r = node.getBoundingClientRect();
  return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
};

function describeViewer() {
  const box = (selector) => {
    const node = document.querySelector(selector);
    if (!node) {
      return null;
    }
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    const style = getComputedStyle(node);
    return {
      box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      onTop: node.contains(hit),
      colors: [style.color, style.backgroundColor, style.borderTopColor],
    };
  };
  const frame = document.querySelector("iframe.pinkie-art-frame");
  return {
    button: box(".pinkie-art-pick"),
    pressed: document.querySelector(".pinkie-art-pick")?.getAttribute("aria-pressed"),
    actions: [...document.querySelectorAll(".pinkie-art-view__actions > button")].map((node) => {
      const r = node.getBoundingClientRect();
      return [node.textContent, Math.round(r.x), Math.round(r.y), Math.round(r.right)];
    }),
    view: box(".pinkie-art-view"),
    frame: box("iframe.pinkie-art-frame"),
    layer: box(".pinkie-art-pick-layer"),
    sandbox: frame?.getAttribute("sandbox"),
    status: document.querySelector(".pinkie-art-status")?.textContent,
    hint: box(".pinkie-art-pick-hint"),
  };
}

await captureShots({
  name: "artifact-pick",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, width, theme }) {
    const log = (label, value) =>
      console.log(`ART_PICK ${width} ${theme} ${label} ${JSON.stringify(value)}`);
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.route(/\/laolao-artifacts\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-artifacts\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );
    await page.reload();
    await page.getByText(reply).first().waitFor({ state: "visible", timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.evaluate(() => window.PinkieArtifacts?.openViewer?.("art-1"));
    await page.locator("iframe.pinkie-art-frame").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(600);
    log("open", await page.evaluate(describeViewer));

    await page.locator(".pinkie-art-pick").click();
    await page.locator(".pinkie-art-pick-layer").waitFor({ timeout: 10_000 });
    log("picking", await page.evaluate(describeViewer));

    // 鼠标停在链接上：描边应当正好盖住它。
    const frame = page.frameLocator("iframe.pinkie-art-frame");
    const link = await frame.locator("a.cta").boundingBox();
    await page.mouse.move(link.x + link.width / 2, link.y + link.height / 2);
    log("hover", {
      link: [link.x, link.y, link.width, link.height].map(Math.round),
      mark: await page.locator(".pinkie-art-pick-mark").evaluate(rect),
      scriptRan: await page.evaluate(
        () =>
          document.querySelector("iframe.pinkie-art-frame").contentDocument.body.dataset.ran ??
          null,
      ),
    });
    await page.screenshot({ path: `pr-shots/artifact-pick-hover-${width}-${theme}.png` });

    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(300);
    log(
      "scrolled",
      await page.evaluate(
        () =>
          document.querySelector("iframe.pinkie-art-frame").contentDocument.scrollingElement
            .scrollTop,
      ),
    );
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(300);

    // 点链接：只选中，不跳走；留在作品页并弹出快捷对话浮窗写进输入框。
    const url = page.url();
    const again = await frame.locator("a.cta").boundingBox();
    await page.mouse.click(again.x + again.width / 2, again.y + again.height / 2);
    await page.locator('html[data-work-chat-overlay="open"]').waitFor({ timeout: 10_000 });
    assert.equal(await page.locator(".pinkie-art-inline").count(), 1, "点选后应留在作品标签页");
    const composer = await page
      .locator(".chat-main .agent-chat__composer-combobox > textarea")
      .evaluate((node) => ({
        value: node.value,
        focused: document.activeElement === node,
        cursorAtEnd: node.selectionStart === node.value.length,
        height: Math.round(node.getBoundingClientRect().height),
      }));
    log("picked", { sameUrl: page.url() === url, composer, errors });
    assert.ok(composer.value.includes("a.cta"), "输入框里应当有点中的那一处");
    assert.ok(composer.value.endsWith("改成："), "应当停在等用户补一句的位置");

    // 最小化浮窗，再按两下批注按钮：应当回到原来的预览。
    await page.locator(".pinkie-work-chat-head__min").click();
    await page.locator('html:not([data-work-chat-overlay="open"])').waitFor({ timeout: 10_000 });
    await page.locator("iframe.pinkie-art-frame").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(400);
    await page.locator(".pinkie-art-pick").click();
    await page.locator(".pinkie-art-pick-layer").waitFor({ timeout: 10_000 });
    await page.locator(".pinkie-art-pick").click();
    await page.locator(".pinkie-art-pick-layer").waitFor({ state: "detached", timeout: 10_000 });
    await page.locator("iframe.pinkie-art-frame").waitFor({ timeout: 10_000 });
    log("cancelled", await page.evaluate(describeViewer));
    await page.locator(".pinkie-tab-close").last().click();
  },
});
