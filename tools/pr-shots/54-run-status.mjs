// Run with: node --import tsx tools/pr-shots/54-run-status.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import {
  installMockGateway,
  resolvePlaywrightChromiumExecutablePath,
  startControlUiE2eServer,
} from "../../ui/src/test-helpers/control-ui-e2e.ts";

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const output = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
mkdirSync(output, { recursive: true });
const server = await startControlUiE2eServer();
const windowsChrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const executablePath = existsSync(windowsChrome)
  ? windowsChrome
  : resolvePlaywrightChromiumExecutablePath(chromium.executablePath());
const browser = await chromium.launch({ executablePath, headless: true });
async function readPinkieFile(file) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return Buffer.from(
        execFileSync(
          "gh",
          ["api", `repos/Cle0726/super-pinkie/contents/${file}?ref=main`, "--jq", ".content"],
          { encoding: "utf8" },
        ),
        "base64",
      );
    } catch (error) {
      if (attempt === 2) {
        throw error;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 2000);
      });
    }
  }
}
// The real control UI can switch the status sticker to any of these (see
// STICKERS in run-status-bar.ts); only mocking "working" left every other
// state as an unmocked request, which the browser renders as a broken-image
// box once the mode switch drives the bar to e.g. "thinking". Reuse the one
// sticker file's bytes for all of them — pr-shots only needs a loadable PNG,
// not pixel-accurate art per state.
const STICKER_NAMES = ["asking", "done", "oops", "thinking", "working", "writing"];

async function assertStickersLoaded(page) {
  await page.waitForFunction(() => {
    const imgs = Array.from(document.querySelectorAll(".pinkie-run-native img"));
    return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
  });
}

try {
  const sticker = await readPinkieFile("ui/assets/laolao-pinkie-status-working.png");
  const engineCss = (await readPinkieFile("ui/injections/laolao-metre-engine.css")).toString(
    "utf8",
  );
  for (const [name, width, height] of [
    ["desktop", 1280, 800],
    ["mobile", 390, 844],
    ["engine", 1280, 800],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      recordVideo: { dir: output },
    });
    const page = await context.newPage();
    for (const stickerName of STICKER_NAMES) {
      await page.route(`**/laolao-pinkie-status-${stickerName}.png`, (route) =>
        route.fulfill({ status: 200, contentType: "image/png", body: sticker }),
      );
    }
    const key = "agent:main:main";
    const gateway = await installMockGateway(page, {
      sessionKey: key,
      assistantName: "助手",
      methodResponses: {
        "pinkie.run.status": { active: true, runId: "run-1" },
        "pinkie.plan.get": {
          plan: {
            items: [
              { text: "准备", status: "completed" },
              { text: "核对", status: "in_progress" },
            ],
          },
        },
      },
    });
    await page.goto(`${server.baseUrl}chat?session=${encodeURIComponent(key)}`);
    await gateway.waitForRequest("pinkie.run.status");
    const status = page.locator(".pinkie-run-native");
    await status.waitFor({ state: "visible" });
    if (name === "engine") {
      await page.addStyleTag({ content: engineCss });
      await page.evaluate(() => {
        document.documentElement.setAttribute("data-laolao-mode", "metre");
        document.documentElement.setAttribute("data-pk-engine", "on");
        const stage = document.createElement("div");
        stage.className = "pk-eng-stage";
        stage.innerHTML =
          '<div></div><div class="pk-eng-dock"><div class="pk-eng-input"><textarea></textarea></div></div>';
        document.querySelector(".chat-main").append(stage);
        window.dispatchEvent(new Event("laolao:modechange"));
      });
      await page.waitForFunction(() => {
        const bar = document.querySelector(".pinkie-run-native");
        const input = document.querySelector(".pk-eng-input");
        if (!bar || !input) {
          return false;
        }
        const a = bar.getBoundingClientRect(),
          b = input.getBoundingClientRect();
        return Math.abs(a.left - b.left) < 2 && Math.abs(a.bottom - (b.top - 6)) < 2;
      });
      assert.equal(await status.isVisible(), true);
    }
    if (name === "mobile") {
      await status.locator(".pk-run__dot").click();
    }
    const text = await status.locator(".pk-run__text").textContent();
    assert.match(text, /第 2 步/);
    await assertStickersLoaded(page);
    await page.screenshot({ path: path.join(output, `54-run-status-${name}.png`) });
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
