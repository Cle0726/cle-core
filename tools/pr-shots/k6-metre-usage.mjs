// K6: the Metre sidebar「用量」entry and the native usage page it opens --
// ported from laolao-metre-usage.js(+.css) as lib/metre-usage/usage-nav.ts
// over the already-migrated metre-usage.ts, installed by boot/815-metre-usage.ts
// (Pinkie.metreUsage); styles in styles/boot/815-metre-usage.css;
// the injection's guardUsagePage prototype patch is now native in
// pages/usage/usage-page.ts (normalizeUsageResult).
//
// Metre mode, 1440 and 820, day / night, two sets:
//   k6-metre-usage-entry-*  the sidebar row with the「用量」key
//   k6-metre-usage-page-*   after clicking it: /usage, key underlined
//                           (aria-current), sessions.usage answered {} (no
//                           `sessions`) and the page settled on its empty
//                           state instead of hanging on loading
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-usage.js, laolao-metre-usage.css
// is answered with an empty 200. The script fails unless both were requested
// and blocked, Pinkie.metreUsage is the cle-core bridge (it has dispose()),
// the sidebar shows exactly one key, and (page set) the usage page settled.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-usage.js", "laolao-metre-usage.css"];
const BLOCKED_RE = /\/laolao-metre-usage\.(?:js|css)(?:\?|$)/;
const KEY = "aside.sidebar .laolao-session-controls .pk-metre-nav--usage";

// Runs in the page: is the first match fully inside the window?
function keyOnScreen(selector) {
  const el = document.querySelector(selector);
  if (!el) {
    return false;
  }
  const r = el.getBoundingClientRect();
  return (
    r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  );
}

const scenario = {
  activeMode: "metre",
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "周五的会议定在几点？" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "下午三点。" }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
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
    // An older / isolated gateway: sessions.usage without `sessions`. Before
    // the guard this threw in render and left the page on loading.
    "sessions.usage": {},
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
          label: "看用量",
          displayName: "看用量",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "点侧栏顶上的「用量」。",
          updatedAt: now,
        },
      ],
    },
  },
};

function shoot(name, openPage) {
  const blockedByPage = new WeakMap();
  return captureShots({
    name,
    route: "chat",
    scenario,
    async prepare({ page }) {
      const blocked = new Set();
      blockedByPage.set(page, blocked);
      await page.route(BLOCKED_RE, (route) => {
        const file = new URL(route.request().url()).pathname.split("/").pop();
        blocked.add(file);
        return route.fulfill({
          status: 200,
          contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
          body: "",
        });
      });
      // The scenario seeds Metre, the only mode in which this key is shown.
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
    },
    async setup({ page }) {
      const blocked = blockedByPage.get(page);
      await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
      await page.getByText("下午三点。", { exact: true }).first().waitFor({ timeout: 30_000 });

      const missing = BLOCKED.filter((file) => !blocked.has(file));
      if (missing.length) {
        throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
      }
      const native = await page.evaluate(
        () => typeof globalThis.Pinkie?.metreUsage?.dispose === "function",
      );
      if (!native) {
        throw new Error("Pinkie.metreUsage is not the cle-core bridge");
      }

      // Narrow layouts start with the sidebar folded away. At 820 the closed
      // drawer keeps the key laid out but translated off-screen, so Playwright
      // still calls it visible (run 47987102649: "element is outside of the
      // viewport"). Test its box against the window, as #540 does for the gear.
      const key = page.locator(KEY);
      await key.first().waitFor({ state: "attached", timeout: 30_000 });
      if (!(await page.evaluate(keyOnScreen, KEY))) {
        const toggle = page.locator(".topbar-nav-toggle").first();
        const expand = page.locator('button[aria-label="展开侧边栏"]').first();
        if (await toggle.isVisible()) {
          await toggle.click();
        } else if (await expand.isVisible()) {
          await expand.click();
        }
        await page.waitForFunction(keyOnScreen, KEY, { timeout: 30_000 });
      }
      const count = await key.count();
      if (count !== 1) {
        throw new Error(`expected one 用量 key, got ${count}`);
      }
      if (openPage) {
        await key.first().click();
        await page.waitForFunction(() => location.pathname === "/usage", null, { timeout: 10_000 });
        await page.locator("openclaw-usage-page").waitFor({ timeout: 15_000 });
        await page.waitForFunction(
          () => {
            const el = document.querySelector("openclaw-usage-page");
            return Boolean(el && !el.usageLoading && Array.isArray(el.usageResult?.sessions));
          },
          null,
          { timeout: 15_000 },
        );
        await page.locator(`${KEY}[aria-current="page"]`).waitFor({ timeout: 10_000 });
        const metre = await page.evaluate(
          () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
        );
        if (!metre) {
          throw new Error("left Metre after opening the usage page");
        }
      }
      await page.waitForTimeout(400);
    },
  });
}

await shoot("k6-metre-usage-entry", false);
await shoot("k6-metre-usage-page", true);
