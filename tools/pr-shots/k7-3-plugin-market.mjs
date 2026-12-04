import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import {
  installedResult,
  marketResults,
  previewResult,
} from "../../ui/src/pages/community-plugins/fixtures.ts";
import {
  installMockGateway,
  startControlUiE2eServer,
} from "../../ui/src/test-helpers/control-ui-e2e.ts";
const index = process.argv.indexOf("--out");
const out = resolve(index < 0 ? "shots" : process.argv[index + 1]);
await mkdir(out, { recursive: true });
const server = await startControlUiE2eServer();
const browser = await chromium.launch({ headless: true });
const shots = [];
try {
  for (const width of [1440, 820]) {
    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme,
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      await installMockGateway(page, {
        methodResponses: {
          "communityPlugins.market.search": { results: marketResults },
          "communityPlugins.preview": previewResult,
          "communityPlugins.list": { plugins: [installedResult] },
        },
      });
      try {
        await page.goto(`${server.baseUrl}skills`);
        await page.getByRole("button", { name: "插件", exact: true }).click();
        await page.getByText("界面插件不支持").waitFor();
        if ((await page.locator("html").getAttribute("data-theme-mode")) !== theme) {
          throw new Error(`Unexpected theme: ${theme}`);
        }
        const capture = async (name) => {
          const file = `k7-3-${name}-${width}-${theme}.png`;
          await page.screenshot({
            path: resolve(out, file),
            fullPage: true,
            animations: "disabled",
          });
          shots.push({ file, name, width, theme });
        };
        await capture("market");
        await page
          .locator("article", { hasText: "Sample Tool" })
          .getByRole("button", { name: "详情" })
          .click();
        await page.getByText("index.js").waitFor();
        await capture("preview");
        await page.getByRole("button", { name: "已安装", exact: true }).click();
        await page.getByText("sample.search").waitFor();
        await capture("installed");
      } finally {
        await context.close();
      }
    }
  }
  await writeFile(
    resolve(out, "shots.jsonl"),
    shots.map((shot) => JSON.stringify(shot)).join("\n") + "\n",
  );
} finally {
  await browser.close();
  await server.close();
}
