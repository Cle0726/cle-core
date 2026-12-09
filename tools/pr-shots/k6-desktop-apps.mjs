import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-desktop-apps] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const sessionKey = "agent:project:da-shot";
const now = Date.now();
const assistantText = "设置里可以直接查看已安装的桌面应用，支持更新、打开或卸载。";

const desktopAppsScriptTag =
  /<script\b[^>]*\bsrc=["'][^"']*\/laolao-desktop-apps\.js[^"']*["'][^>]*>\s*<\/script>/gi;

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "设置里能管理我装的桌面应用吗？" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantText }],
      timestamp: now - 30_000,
    },
  ],
  methodResponses: {
    "sessions.list": {
      sessions: [
        {
          key: sessionKey,
          label: "桌面应用管理",
          updatedAt: now - 30_000,
          lastMessagePreview: assistantText,
        },
      ],
    },
    "skills.status": { skills: [] },
    "pinkie.session.lineage": { ok: true, lineage: [] },
    "pinkie.session.title.metadata": { ok: true, title: "桌面应用管理", source: "auto" },
    "pinkie.apps.list": {
      ok: true,
      apps: [
        {
          id: "app-weather",
          name: "晨间天气面板",
          version: 1,
          latest: 2,
          network: ["https://api.weather.example"],
          files: false,
        },
        {
          id: "app-notes",
          name: "灵感速记本",
          version: 2,
          latest: 2,
          network: [],
          files: true,
        },
      ],
    },
  },
};

async function prepare({ page }) {
  await page.route(/\/laolao-desktop-apps\.js(?:\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  await page.route(/\/laolao-desktop-apps\.css(?:\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const body = (await response.text()).replace(desktopAppsScriptTag, "");
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    window.webkit = { messageHandlers: { pinkieNative: { postMessage() {} } } };
    window.pinkieNative = async () => ({ ok: true });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { state: "attached" });
  await page.waitForSelector("#laolao-splash", { state: "hidden" });

  const hasScriptTag = await page.evaluate(
    () => document.querySelector('script[src*="/laolao-desktop-apps.js"]') !== null,
  );
  if (hasScriptTag) {
    throw new Error("[k6-desktop-apps] laolao-desktop-apps.js <script> tag was not stripped");
  }

  await page.waitForFunction(() => typeof window.Pinkie?.desktopApps?.mount === "function");

  const api = await page.evaluate(() => ({
    frozen: Object.isFrozen(window.Pinkie.desktopApps),
    native: window.Pinkie.desktopApps.hasNative(),
  }));
  if (api.frozen !== true) {
    throw new Error("[k6-desktop-apps] window.Pinkie.desktopApps is not frozen");
  }
  if (api.native !== true) {
    throw new Error("[k6-desktop-apps] window.Pinkie.desktopApps.hasNative() is not true");
  }

  // At 820px the sidebar slides off-canvas (still "visible" to Playwright), so only click the
  // settings icon when it is really inside the viewport; otherwise click it via the DOM.
  const settingsLink = page.locator('a.sidebar-footer-icon[aria-label="设置"]').first();
  const viewportWidth =
    page.viewportSize()?.width ?? (await page.evaluate(() => window.innerWidth));
  const box = await settingsLink.boundingBox().catch(() => null);
  const inViewport =
    box !== null &&
    box.width > 0 &&
    box.height > 0 &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= viewportWidth;
  if (inViewport) {
    await settingsLink.click();
  } else {
    await page.evaluate(() => {
      document.querySelector('a.sidebar-footer-icon[aria-label="设置"]')?.click();
    });
  }

  await page.waitForSelector("#laolao-user-settings:not([hidden])", { state: "visible" });
  await page.waitForSelector("#laolao-user-settings .pk-apps-card", { state: "visible" });
  await page.waitForFunction(() => {
    const text = document.querySelector("#laolao-user-settings .pk-apps-card")?.textContent || "";
    return text.includes("晨间天气面板") && text.includes("灵感速记本");
  });
  await page.evaluate(() => {
    document
      .querySelector("#laolao-user-settings .pk-apps-card")
      ?.scrollIntoView({ block: "center" });
  });

  const update = page.locator("#laolao-user-settings .pk-apps-row .pk-apps-update").first();
  await update.waitFor({ state: "visible" });
  const button = await update.evaluate((btn) => ({
    text: btn.textContent?.trim() ?? "",
    height: getComputedStyle(btn).height,
  }));
  if (!button.text.includes("更新成新版本")) {
    throw new Error(`[k6-desktop-apps] unexpected update button text: ${button.text}`);
  }
  if (button.height !== "28px") {
    throw new Error(
      `[k6-desktop-apps] update button not styled by desktop-apps.css (height ${button.height})`,
    );
  }
}

await captureShots({
  name: "k6-desktop-apps",
  route: "chat",
  scenario,
  widths: [1440, 820],
  prepare,
  setup,
});
