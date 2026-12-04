import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import {
  installMockGateway,
  startControlUiE2eServer,
} from "../../ui/src/test-helpers/control-ui-e2e.ts";

// setup runs independently for each viewport/theme, after the mock is installed.
export async function captureShots({
  name,
  route,
  scenario = {},
  setup,
  widths = [1440, 820],
  themes = ["light", "dark"],
}) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name) || !/^\/?[a-zA-Z0-9/_-]*$/.test(route)) {
    throw new Error("Invalid screenshot name or route");
  }
  const outIndex = process.argv.indexOf("--out");
  if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error("Missing --out directory");
  const output = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
  await mkdir(output, { recursive: true });
  const server = await startControlUiE2eServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of widths)
      for (const theme of themes) {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme: theme,
          serviceWorkers: "block",
        });
        try {
          const page = await context.newPage();
          const gateway = await installMockGateway(page, scenario);
          await page.goto(new URL(route.replace(/^\//, ""), server.baseUrl).href);
          await setup?.({ page, gateway, width, theme });
          await page.locator(`html[data-theme-mode="${theme}"]`).waitFor();
          await page.screenshot({
            path: path.join(output, `${name}-${width}-${theme}.png`),
            animations: "disabled",
          });
        } finally {
          await context.close();
        }
      }
  } finally {
    await browser?.close();
    await server.close();
  }
}
