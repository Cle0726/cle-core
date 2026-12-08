// K6 metre-brand (laolao-metre-brand.js + .css): the small pixel "M" above the
// Metre new-session prompt and the 关于 Metre LED dot-matrix page it opens, now
// mounted by the native ui/src/lib/metre-brand/metre-brand-boot.ts.
//  - k6-metre-brand-mark: the mark prepended to .pk-metre-prompt.
//  - k6-metre-brand-page: the page after clicking the mark.
// Day / night, 1440. Run with:
//   node --import tsx tools/pr-shots/k6-metre-brand.mjs --out shots
//
// Blocked in Pinkie mode: laolao-metre-brand.js and laolao-metre-brand.css
// (the injection this PR migrates) are answered with an empty 200, so the mark
// and page in the picture are drawn and styled by the native boot +
// styles/metre-brand.css. The prompt itself is still painted by
// laolao-metre-home.js, which is NOT blocked. Every shot asserts
// window.__pinkieMetreBrand is the native accessor (the injection assigns a
// plain object) and that exactly one mark is drawn.
//
// In e2e mode (no Pinkie bundle, so no metre-home injection) the page is put
// into Metre mode and a bare .pk-metre-prompt is added inside .shell, which
// checks the main.ts wiring end to end.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-brand\.(?:js|css)(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:metre:shot-brand";
const MARK = ".pk-metre-prompt .pk-metre-home-mark";

const scenario = {
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.engines.session": {
      sessionKey,
      pref: { engine: "metre" },
      summary: null,
      error: "",
      service: { running: true },
    },
    "pinkie.engines.players": { players: [] },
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
          label: "新会话",
          displayName: "新会话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "",
          updatedAt: now,
        },
      ],
    },
  },
};

async function assertNative(page) {
  const kind = await page.evaluate(() => {
    const d = Object.getOwnPropertyDescriptor(window, "__pinkieMetreBrand");
    return d ? (typeof d.get === "function" ? "native" : "legacy") : "missing";
  });
  assert.equal(kind, "native", "__pinkieMetreBrand must be the native bridge");
  assert.equal(await page.locator(".pk-metre-home-mark").count(), 1, "exactly one home mark");
}

async function openMetreHome(page) {
  // Registered in setup, i.e. after lib.mjs' own init script, so Metre wins over "project".
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
  });
  await page.goto(
    page.url().replace(/\/chat.*$/, `/chat?session=${encodeURIComponent(sessionKey)}`),
  );
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page.locator(MARK).waitFor({ timeout: 30_000 });
}

// e2e fallback: no metre-home injection, so add a bare prompt inside .shell.
async function fakePrompt(page) {
  await page.locator(".shell").first().waitFor({ timeout: 30_000 });
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const prompt = document.createElement("div");
    prompt.className = "pk-metre-prompt";
    prompt.style.cssText =
      "position:fixed;left:50%;top:40%;transform:translateX(-50%);z-index:9999";
    prompt.innerHTML = '<p class="pk-metre-prompt__text">今天先从哪一件小事开始？</p>';
    document.querySelector(".shell").append(prompt);
  });
  await page.locator(MARK).waitFor({ timeout: 10_000 });
}

for (const [name, check] of [
  [
    "k6-metre-brand-mark",
    async (page) => {
      const btn = page.locator(MARK);
      assert.equal(await btn.getAttribute("aria-label"), "关于 Metre");
      assert.equal(await btn.locator("svg.pk-metre-logo").count(), 1);
      // The mark is the prompt's first child, as the injection prepended it.
      assert.equal(
        await page.evaluate(
          (sel) =>
            document.querySelector(sel)?.parentElement?.firstElementChild ===
            document.querySelector(sel),
          MARK,
        ),
        true,
      );
      const box = await btn.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0, "mark is visible (native CSS applied)");
    },
  ],
  [
    "k6-metre-brand-page",
    async (page) => {
      await page.locator(MARK).click();
      const dialog = page.locator("#pk-metre-brand");
      await dialog.waitFor({ state: "visible", timeout: 10_000 });
      assert.equal(await dialog.getAttribute("role"), "dialog");
      assert.equal(await dialog.getAttribute("aria-label"), "关于 Metre");
      assert.equal(await page.evaluate(() => window.__pinkieMetreBrand.isOpen), true);
      // Native styles/metre-brand.css: the page covers the viewport on its dark LED panel.
      const css = await dialog.evaluate((el) => {
        const s = getComputedStyle(el);
        return { position: s.position, bg: s.backgroundColor };
      });
      assert.equal(css.position, "fixed");
      assert.equal(css.bg, "rgb(12, 12, 14)");
      await page.waitForTimeout(600);
    },
  ],
]) {
  await captureShots({
    name,
    route: "chat",
    scenario,
    widths: [1440],
    async prepare({ page, pinkie }) {
      if (pinkie) {
        await page.route(BLOCKED, (route) =>
          route.fulfill({
            status: 200,
            contentType: /\.css/.test(route.request().url()) ? "text/css" : "text/javascript",
            body: "",
          }),
        );
      }
    },
    async setup({ page }) {
      const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
      if (pinkie) {
        await openMetreHome(page);
      } else {
        await fakePrompt(page);
      }
      await assertNative(page);
      await check(page);
    },
  });
}
