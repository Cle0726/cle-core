import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

// Deterministic Metre fixture only; no gateway, accounts, or credentials.
// Subagent timeline cards (running with stop button / completed without), day + night.
const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });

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
  for (const theme of ["day", "night"]) {
    const page = await browser.newPage({
      viewport: { width: 820, height: 420 },
      locale: "zh-CN",
      colorScheme: theme === "night" ? "dark" : "light",
    });
    await page.goto(`http://127.0.0.1:${address.port}/metre/?scenario=mw-engine-menu-esc`);
    await page.waitForFunction(() => customElements.get("metre-turn-item") !== undefined);
    await page.evaluate(
      async ({ items: shotItems, theme: shotTheme }) => {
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
        for (const item of shotItems) {
          const el = document.createElement("metre-turn-item");
          el.item = item;
          wrap.append(el);
          await el.updateComplete;
        }
      },
      { items, theme },
    );
    await page.locator('[data-testid="turn-subagent-stop"]').first().waitFor();
    await page
      .locator("#shot")
      .screenshot({ path: resolve(out, `466-subagent-stop-${theme}.png`) });
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
