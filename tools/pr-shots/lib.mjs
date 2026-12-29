import { mkdir, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import {
  installMockGateway,
  startControlUiE2eServer,
} from "../../ui/src/test-helpers/control-ui-e2e.ts";

// Serve the installed, patched product bundle, not Vite sources.
async function startPinkieServer(root) {
  if (!root) {
    throw new Error("PINKIE_CONTROL_UI is required in pinkie mode");
  }
  const mime = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      let file = path.resolve(root, rel || "index.html");
      if (!file.startsWith(path.resolve(root) + path.sep)) {
        throw new Error("Invalid path");
      }
      try {
        if (!(await stat(file)).isFile()) {
          throw new Error("not a file");
        }
      } catch {
        if (path.extname(file)) {
          res.writeHead(404).end();
          return;
        }
        file = path.join(root, "index.html");
      }
      res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
      res.end(await readFile(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// The native study-desk host stays inert while the HTML still carries a
// <script src*="/laolao-study-desk.js"> tag, so strip those tags from documents.
export async function stripLegacyStudyDeskScripts(page) {
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.resourceType() !== "document") {
      return route.fallback();
    }
    const response = await route.fetch();
    const body = await response.text();
    const stripped = body.replace(
      /<script\b[^>]*\bsrc=["'][^"']*laolao-study-desk[^"']*["'][^>]*>\s*<\/script>/gi,
      "",
    );
    await route.fulfill({ response, body: stripped });
  });
}

// setup runs independently for each viewport/theme, after the mock is installed.
// prepare (optional) runs before navigation, e.g. to stub one legacy injection.
export async function captureShots({
  name,
  route,
  scenario = {},
  prepare,
  setup,
  // Pinkie-mode readiness: the default sidebar list is hidden in learning mode,
  // so learning-mode scripts pass their own visible landmark.
  ready = "#laolao-session-manager",
  widths = [1440, 820],
  themes = ["light", "dark"],
}) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name) || !/^\/?[a-zA-Z0-9/_-]*$/.test(route)) {
    throw new Error("Invalid screenshot name or route");
  }
  const outIndex = process.argv.indexOf("--out");
  if (outIndex >= 0 && !process.argv[outIndex + 1]) {
    throw new Error("Missing --out directory");
  }
  const output = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
  await mkdir(output, { recursive: true });
  const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
  const server = pinkie
    ? await startPinkieServer(process.env.PINKIE_CONTROL_UI)
    : await startControlUiE2eServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of widths) {
      for (const theme of themes) {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme: theme,
          serviceWorkers: "block",
          locale: "zh-CN",
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const gateway = await installMockGateway(page, scenario);
          await prepare?.({ page, gateway, width, theme, pinkie });
          if (pinkie)
            await page.addInitScript(
              ({ theme, sessionKey, activeMode }) => {
                if (window.top !== window) {
                  return;
                }
                localStorage.setItem("openclaw.i18n.locale", "zh-CN");
                localStorage.setItem("laolao:active-mode", activeMode);
                localStorage.setItem("laolao.workspaceMode.v1", activeMode);
                localStorage.setItem("laolao:motion-preference", "reduce");
                sessionStorage.setItem("laolao:startup-home-seen", "1");
                const gatewayUrl = location.origin.replace(/^http/, "ws");
                const settings = JSON.stringify({
                  gatewayUrl,
                  token: "mock",
                  sessionKey,
                  lastActiveSessionKey: sessionKey,
                  themeMode: theme,
                  navCollapsed: false,
                });
                localStorage.setItem("openclaw.control.settings.v1", settings);
                localStorage.setItem(`openclaw.control.settings.v1:${gatewayUrl}`, settings);
              },
              {
                theme,
                sessionKey: scenario.sessionKey || "main",
                activeMode: scenario.activeMode || "project",
              },
            );
          await page.goto(new URL(route.replace(/^\//, ""), server.baseUrl).href);
          try {
            await setup?.({ page, gateway, width, theme });
            await page.locator(`html[data-theme-mode="${theme}"]`).waitFor();
            if (pinkie) {
              await page.locator(ready).waitFor({ timeout: 30000 });
              await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30000 });
            }
          } catch (error) {
            await page.screenshot({
              path: path.join(output, `debug-${name}-${width}-${theme}.png`),
            });
            throw error;
          }
          await page.screenshot({
            path: path.join(output, `${name}${pinkie ? "-pinkie" : ""}-${width}-${theme}.png`),
            animations: "disabled",
          });
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}

// Metre is entered through its session (scenario.sessionKey "agent:metre:main"), the way the
// product does it. In pinkie mode the legacy mode switcher re-derives data-laolao-mode from the
// session / stored mode on every repaint, so hand-setting the attribute is reverted and the page
// ends up half Metre, half the stored project mode (Pinkie avatar + 项目模式 in the sidebar).
// Bare mode has no switcher, so the attribute is set by hand there.
export async function enterMetreMode(page) {
  const isMetre = () => document.documentElement.getAttribute("data-laolao-mode") === "metre";
  try {
    await page.waitForFunction(isMetre, null, { timeout: 15_000 });
  } catch (error) {
    if (await page.locator(".laolao-mode-switcher").count()) {
      throw new Error(
        "the mode switcher did not enter Metre (scenario.sessionKey must be agent:metre:*)",
        { cause: error },
      );
    }
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
  }
}

// Fails when a Pinkie mode label is still on screen once Metre is up.
export async function assertNoPinkieModeLabel(page) {
  await page.waitForTimeout(500);
  const isMetre = await page.evaluate(
    () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
  );
  if (!isMetre) {
    throw new Error("data-laolao-mode left Metre before the screenshot");
  }
  for (const label of ["唠嗑模式", "项目模式", "想法模式", "学习模式", "无限制模式"]) {
    const found = page.getByText(label, { exact: true });
    for (let i = 0; i < (await found.count()); i += 1) {
      if (await found.nth(i).isVisible()) {
        throw new Error(`Pinkie mode label "${label}" is visible in Metre mode`);
      }
    }
  }
}
