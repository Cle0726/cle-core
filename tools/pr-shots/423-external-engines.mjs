import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

// Deterministic Metre fixture only; no gateway, accounts, or credentials.
const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });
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
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: "zh-CN" });
    await page.goto(`http://127.0.0.1:${address.port}/metre/?scenario=mw-engine-menu-esc`);
    await page.locator("metre-engine-menu").waitFor();
    await page.locator("metre-engine-menu").evaluate((menu) => {
      menu.menuState = {
        selectedEngineId: "builtin",
        selectedModelId: null,
        engines: [
          {
            id: "builtin",
            label: "\u5185\u7f6e\u5f15\u64ce",
            kind: "built-in",
            available: true,
            models: [],
          },
          {
            id: "external",
            label: "\u5916\u90e8\u5f15\u64ce",
            kind: "external-adapter",
            available: false,
            models: [],
            unavailableHint: "\u8bf7\u5148\u767b\u5f55\u5916\u90e8\u5f15\u64ce",
          },
        ],
      };
    });
    await page.locator("metre-engine-menu button").first().click();
    await page.locator("metre-engine-menu [role=menu]").waitFor();
    await page
      .locator("metre-engine-menu [role=menu]")
      .screenshot({ path: resolve(out, `423-engine-menu-${width}.png`) });
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
