import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const outIndex = process.argv.indexOf("--out");
const output = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
await mkdir(output, { recursive: true });
const css = await readFile(new URL("./58-side-by-side-fixture.css", import.meta.url), "utf8");
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head>
<body><main class="chat-thread-inner"></main><script type="module">
import { render } from 'lit';
import { renderSideBySidePanel } from '/src/pages/chat/components/side-by-side-panel.ts';
render(renderSideBySidePanel({
 sessionKey:'fixture',mode:'default',busy:false,question:'Question',
 view:{phase:'choosing',sides:{left:{model:'model/one',status:'final'},right:{model:'model/two',status:'final'}}},
 texts:{left:'First answer',right:'Second answer'},
 onAbort:()=>{},onAdopt:()=>{},onDiscard:()=>{},onDismiss:()=>{}
}),document.querySelector('main'));
</script></body></html>`;
const server = await createServer({
  root: resolve("ui"),
  server: { host: "127.0.0.1", port: 4173, strictPort: true },
  plugins: [
    {
      name: "sbs-fixture",
      configureServer(vite) {
        vite.middlewares.use("/__sbs-fixture", async (_req, res, next) => {
          try {
            const html = await vite.transformIndexHtml("/__sbs-fixture", fixture);
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(html);
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PINKIE_SHOTS_BROWSER || undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  await page.goto("http://127.0.0.1:4173/__sbs-fixture");
  await page.locator(".pinkie-sbs__col").nth(1).waitFor();
  await page.screenshot({ path: resolve(output, "58-side-by-side-panel.png") });
  await writeFile(
    resolve(output, "shots.jsonl"),
    JSON.stringify({
      file: "58-side-by-side-panel.png",
      note: "isolated panel fixture; not integrated chat",
    }) + "\n",
  );
} finally {
  await browser?.close();
  await server.close();
}
