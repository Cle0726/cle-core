import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const arg = process.argv.indexOf("--out");
const out = resolve(arg < 0 ? "pr-shots" : process.argv[arg + 1]);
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
    throw new Error("No fixture server address");
  }
  browser = await chromium.launch();
  for (const width of [1440, 820]) {
    for (const theme of ["day", "night"]) {
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      // Use the real shell, composer chip and live wiring. Only the session row
      // and gateway reply are fixtures; no production gateway or account is used.
      await page.goto(
        `http://127.0.0.1:${address.port}/metre/?scenario=mw-engine-menu-esc&theme=${theme}`,
      );
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
      await page.evaluate(async () => {
        const { ComposerLiveWiring } =
          await import("/metre/src/controllers/composer-live-wiring.ts");
        const app = document.querySelector("metre-app");
        const base = app.model;
        // The scenario safely boots without a network login, but its dedicated
        // fixture renderer has no live composer. Switch to the real renderLive()
        // path before binding the deterministic gateway and take no CSS shortcuts.
        const url = new URL(location.href);
        url.searchParams.delete("scenario");
        history.replaceState(null, "", url);
        app.scenarioSnapshot = null;
        const key = base.selectedKey ?? base.sessions[0]?.key ?? "demo";
        const row = {
          key,
          effectiveThinkingLevel: "low",
          thinkingLevels: [{ id: "off" }, { id: "low" }, { id: "high" }],
        };
        const sync = () =>
          wiring.syncSessionState({
            sessionKey: key,
            sessionTempoRow: row,
            connected: true,
            streaming: false,
            locked: false,
            sendKey: "modifier-enter",
          });
        const paint = () => {
          app.model = {
            ...base,
            connection: "connected",
            selectedKey: key,
            composerLive: wiring.getState(),
          };
        };
        const wiring = new ComposerLiveWiring({
          storage: sessionStorage,
          rpc: {
            request: async (method, params) => {
              if (
                method !== "sessions.patch" ||
                params.key !== key ||
                params.thinkingLevel !== "high"
              ) {
                throw new Error("Unexpected fixture request");
              }
              row.thinkingLevel = params.thinkingLevel;
              return {};
            },
          },
          refreshSessions: sync,
          onChange: paint,
        });
        sync();
        wiring.bind(app);
        paint();
        await app.updateComplete;
      });
      await page.locator("metre-live-layout metre-composer-bar").waitFor();
      const trigger = page.locator("metre-tempo-chip button.trigger");
      await trigger.filter({ hasText: "默认" }).click();
      const slider = page.locator("metre-tempo-chip [role=slider]");
      if ((await slider.getAttribute("aria-valuemax")) !== "2") {
        throw new Error("Unsupported levels appeared in the menu");
      }
      await slider.press("End");
      await slider.press("Enter");
      await trigger.filter({ hasText: "Andante · 高" }).waitFor();
      const box = await trigger.boundingBox();
      if (
        !box ||
        box.width <= 0 ||
        box.x < 0 ||
        box.x + box.width > width ||
        box.y < 0 ||
        box.y + box.height > 900
      ) {
        throw new Error("Selected tempo is outside the viewport");
      }
      await page.screenshot({
        path: resolve(out, `569-composer-tempo-${width}-${theme}.png`),
        animations: "disabled",
      });
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
