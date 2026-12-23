// Run with node --import tsx so the shared TypeScript harness can resolve its .js imports.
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
      const origin = new URL(server.baseUrl).origin;
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.fallback() : route.abort(),
      );
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      const gateway = await installMockGateway(page, {
        methodResponses: {
          "communityPlugins.status": { enabled: true },
          "communityPlugins.cancel": { cancelled: true },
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
          const widths = await page
            .locator(".community-market")
            .evaluate((market) =>
              [
                document.documentElement,
                market,
                ...market.querySelectorAll(
                  ".community-market__detail, .community-market__grid, .community-market__item",
                ),
              ].map((el) => ({ actual: el.scrollWidth, available: el.clientWidth })),
            );
          const overflow = Math.max(
            0,
            ...widths.map(({ actual, available }) => actual - available),
          );
          if (overflow || pageErrors.length) {
            throw new Error(
              `${name} ${width} ${theme}: overflow=${overflow}, pageErrors=${pageErrors.join(";")}`,
            );
          }
          const file = `k7-3-${name}-${width}-${theme}.png`;
          await page.screenshot({
            path: resolve(out, file),
            fullPage: true,
            animations: "disabled",
          });
          shots.push({ file, name, width, theme, overflow, pageErrors: pageErrors.length });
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
        const cancelled = await gateway.waitForRequest("communityPlugins.cancel");
        if (cancelled.params?.token !== previewResult.token) {
          throw new Error("Installed tab did not cancel the active market preview.");
        }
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
