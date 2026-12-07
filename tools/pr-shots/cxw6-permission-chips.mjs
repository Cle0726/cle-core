import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const index = process.argv.indexOf("--out");
const output = path.resolve(index < 0 ? "shots" : process.argv[index + 1]);
await mkdir(output, { recursive: true });
const server = await createServer({
  root: "apps/metre-web",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 }, locale: "zh-CN" });
  await page.goto(server.resolvedUrls.local[0]);
  await page.evaluate(async () => {
    await import("/metre/src/components/permissions/metre-perm-chips.ts");
    document.body.replaceChildren();
    const chips = document.createElement("metre-perm-chips");
    const snapshot = {
      hash: "sample",
      file: {
        version: 1,
        agents: {
          metre: {
            security: "allowlist",
            ask: "on-miss",
            allowlist: [{ pattern: "/usr/bin/git" }],
          },
        },
      },
    };
    chips.gateway = { get: async () => snapshot, set: async () => snapshot };
    document.body.append(chips);
    await chips.updateComplete;
  });
  await page.getByRole("button", { name: "允许清单" }).click();
  await page.screenshot({ path: path.join(output, "cxw6-permission-chips.png") });
} finally {
  await browser.close();
  await server.close();
}
