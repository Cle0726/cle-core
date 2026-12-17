import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

// Deterministic Metre fixture only; no gateway, accounts, or credentials.
// Subagent timeline cards, 1440 / 820 x day / night:
//  - running with a stop button;
//  - completed, no stop button;
//  - running, stop clicked and the reply said the engine cannot stop it on its
//    own: the button is enabled again and the reason shows under the card.
const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });

const UNSUPPORTED = "这个引擎不能单独停子任务";

const mk = (id, sequence, status, title, summary) => ({
  type: "event",
  id,
  sequence,
  threadId: "t1",
  kind: "subagent.updated",
  envelope: {
    sequence,
    threadId: "t1",
    kind: "subagent.updated",
    payload: {
      childThreadId: `agent:metre:main:subagent:${id}`,
      title,
      status,
      ...(summary ? { summary } : {}),
    },
  },
});
const items = [
  mk("w1", 1, "running", "跑单元测试"),
  mk("w2", 2, "completed", "整理变更说明", "已完成，共 3 处改动"),
  mk("w3", 3, "running", "查接口文档"),
];

const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("No server address");
  }
  browser = await chromium.launch({ headless: true });
  for (const width of [1440, 820]) {
    for (const theme of ["day", "night"]) {
      const page = await browser.newPage({
        viewport: { width, height: 480 },
        locale: "zh-CN",
        colorScheme: theme === "night" ? "dark" : "light",
      });
      await page.goto(`http://127.0.0.1:${address.port}/metre/?scenario=mw-engine-menu-esc`);
      await page.waitForFunction(() => customElements.get("metre-turn-item") !== undefined);
      await page.evaluate(
        async ({ items: shotItems, theme: shotTheme, notice }) => {
          document.documentElement.setAttribute(
            "data-theme",
            shotTheme === "night" ? "dark" : "light",
          );
          document.body.innerHTML = "";
          const wrap = document.createElement("div");
          wrap.id = "shot";
          wrap.style.cssText =
            "padding:16px;display:flex;flex-direction:column;gap:12px;background:var(--metre-bg,transparent)";
          document.body.append(wrap);
          // Stand-in for main.ts: answer every stop as an engine that cannot stop a child.
          document.addEventListener("metre-subagent-stop", (event) => {
            event.detail?.settle?.(notice);
          });
          for (const item of shotItems) {
            const el = document.createElement("metre-turn-item");
            el.item = item;
            wrap.append(el);
            await el.updateComplete;
          }
        },
        { items, theme, notice: UNSUPPORTED },
      );
      const cards = page.locator("metre-turn-item");
      await cards.nth(0).locator('[data-testid="turn-subagent-stop"]').waitFor();
      assert.equal(await cards.nth(1).locator('[data-testid="turn-subagent-stop"]').count(), 0);
      const stop = cards.nth(2).locator('[data-testid="turn-subagent-stop"]');
      await stop.click();
      const shown = cards.nth(2).locator('[data-testid="turn-subagent-stop-notice"]');
      await shown.waitFor();
      assert.equal((await shown.textContent())?.trim(), UNSUPPORTED);
      assert.equal(await stop.isDisabled(), false, "stop is enabled again after the reply");
      await page
        .locator("#shot")
        .screenshot({ path: resolve(out, `466-subagent-stop-${width}-${theme}.png`) });
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
