import { readFileSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canRunPlaywrightChromium,
  resolvePlaywrightChromiumExecutablePath,
} from "../../test-helpers/control-ui-e2e.ts";

const executablePath = resolvePlaywrightChromiumExecutablePath(chromium.executablePath());
const describeBrowser = canRunPlaywrightChromium(executablePath) ? describe : describe.skip;
const html = readFileSync("index.html", "utf8");
const names = [
  "companion",
  "study-desk",
  "learning-library",
  "mode-transition-fx",
  "sidebar",
  "night",
];

describeBrowser("Metre decorative links before deferred entry", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath });
  });
  afterAll(async () => {
    await browser?.close();
  });

  it.each([
    ["metre", true, false, null, true],
    ["main", true, false, null, false],
    ["metre", false, false, null, false],
    ["metre", true, true, null, false],
    ["metre", true, false, "metre", true],
    ["metre", true, false, "chat", false],
  ] as const)(
    "cold %s Product=%s retainedOwner=%s authoritativeMode=%s",
    async (agent, product, retained, mode, disable) => {
      const page = await browser.newPage();
      try {
        const links = names
          .map(
            (name) =>
              `<link id="${name}" rel="stylesheet" href="/laolao-${name}.css?v=1"${name === "mode-transition-fx" ? ' data-metre-keep="1"' : ""}>`,
          )
          .join("");
        // A retained synchronous owner has first refusal. Seed an independent
        // disabled link as well; neither may have its ownership relabelled.
        const prelude = `<script>
        document.getElementById("night").disabled = true;
        ${retained ? "window.__pinkieMetreSkin = {legacy:true};" : ""}
        ${mode ? 'document.documentElement.setAttribute("data-laolao-mode",' + JSON.stringify(mode) + ");" : ""}
      </script>`;
        const snapshot = `<script>requestAnimationFrame(() => {
        document.documentElement.dataset.decorSnapshot = JSON.stringify(
          Array.from(document.querySelectorAll("link[id]"), (el) =>
            [el.id, {disabled:el.disabled, off:el.getAttribute("data-metre-off")}]));
      });</script>`;
        const source = (
          product
            ? html.replace('<html lang="en"', '<html lang="zh-CN" data-pinkie-native-glass="1"')
            : html
        )
          .replace("</head>", links + prelude + "</head>")
          .replace(
            '<script type="module" src="/src/main.ts"></script>',
            '<script type="module" src="/src/main.ts"></script>' + snapshot,
          );
        let blockedEntry = false;
        await page.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === "/chat") {
            await route.fulfill({ contentType: "text/html", body: source });
          } else if (url.pathname === "/src/main.ts") {
            blockedEntry = true;
            await route.abort();
          } else if (url.pathname.endsWith(".css")) {
            await route.fulfill({ contentType: "text/css", body: "html{--decor-fixture:1}" });
          } else {
            await route.fulfill({ status: 204, body: "" });
          }
        });
        await page.goto(`http://127.0.0.1:32187/chat?session=agent:${agent}:synthetic`);
        await page.waitForFunction(() => document.documentElement.dataset.decorSnapshot);
        expect(blockedEntry).toBe(true);
        const state = await page.evaluate(() => ({
          marker: document.documentElement.hasAttribute("data-laolao-splash-metre"),
          mode: document.documentElement.getAttribute("data-laolao-mode"),
          links: Object.fromEntries(JSON.parse(document.documentElement.dataset.decorSnapshot!)),
        }));
        expect(state.marker).toBe(agent === "metre" && product);
        // A guess never claims or overrides the actual mode.
        expect(state.mode).toBe(mode);
        for (const name of names.slice(0, 3)) {
          expect(state.links[name], name).toEqual({
            disabled: disable,
            off: disable ? "1" : null,
          });
        }
        expect(state.links["mode-transition-fx"]).toEqual({ disabled: false, off: null });
        expect(state.links.sidebar).toEqual({ disabled: false, off: null });
        expect(state.links.night).toEqual({ disabled: true, off: null });
      } finally {
        await page.close();
      }
    },
    20_000,
  );
});
