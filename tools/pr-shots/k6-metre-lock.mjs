// K6: release-build Metre developer-password gate (window.__pinkieMetreLock),
// ported from laolao-metre-lock.js and now installed by the 857 boot module.
//
// Pinkie mode. The gateway reports Metre as locked; the script stays in chat,
// waits for the sidebar gateway, then calls
// window.__pinkieMetreLock.ensureUnlocked() (what the mode switcher calls
// before entering Metre) and shoots the unlock dialog.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-lock.js
//   laolao-metre-lock.css
// is answered with an empty 200, so the dialog in the shot is drawn by the
// cle-core module. The script fails unless both files were requested and
// blocked, and unless __pinkieMetreLock is the native non-configurable frozen
// object (the legacy injection assigns a plain configurable property).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:dashboard:current";
const BLOCKED = ["laolao-metre-lock.js", "laolao-metre-lock.css"];
const BLOCKED_RE = /\/laolao-metre-lock\.(js|css)(?:\?|$)/;
const LOCKED = { locked: true, required: true, unlocked: false, configured: true };
const LOCK_KEY = "__pinkieMetreLock";
const SIDEBAR_KEY = "__laolaoSidebar";
const BRIDGE_KEYS = "cachedStatus,enforcePageLock,ensureUnlocked,isKnownLocked,lock,status";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我打开 Metre。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "Metre 需要先输入开发者密码。" }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": LOCKED,
    "pinkie.guard.metreUnlock": {
      ...LOCKED,
      ok: false,
      error: "开发者密码不正确。",
      remainingAttempts: 3,
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "打开 Metre",
          displayName: "打开 Metre",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "Metre 需要先输入开发者密码。",
          updatedAt: now,
        },
      ],
    },
  },
};

for (const rejected of [false, true]) {
  await captureShots({
    name: rejected ? "k6-metre-lock-error" : "k6-metre-lock",
    route: "chat",
    scenario,
    async setup({ page }) {
      const blocked = new Set();
      await page.route(BLOCKED_RE, (route) => {
        const file = new URL(route.request().url()).pathname.split("/").pop();
        blocked.add(file);
        return route.fulfill({
          status: 200,
          contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
          body: "",
        });
      });
      await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
      await page
        .getByText("Metre 需要先输入开发者密码。", { exact: true })
        .first()
        .waitFor({ timeout: 30_000 });

      const missing = BLOCKED.filter((file) => !blocked.has(file));
      if (missing.length) {
        throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
      }
      await page.waitForFunction(
        (key) => {
          const bridge = globalThis[key];
          const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
          return (
            typeof bridge?.ensureUnlocked === "function" &&
            descriptor?.configurable === false &&
            Object.isFrozen(bridge)
          );
        },
        LOCK_KEY,
        { timeout: 30_000 },
      );
      const keys = await page.evaluate(
        (key) => Object.keys(globalThis[key]).toSorted().join(","),
        LOCK_KEY,
      );
      if (keys !== BRIDGE_KEYS) {
        throw new Error(`bridge shape differs from the injection: ${keys}`);
      }
      await page.waitForFunction(
        (key) => typeof globalThis[key]?.gwRequest === "function",
        SIDEBAR_KEY,
        { timeout: 30_000 },
      );

      await page.evaluate((key) => void globalThis[key].ensureUnlocked(), LOCK_KEY);
      const dialog = page.locator(".laolao-metre-lock-backdrop .laolao-metre-lock-dialog");
      await dialog.waitFor({ state: "visible", timeout: 30_000 });
      const input = dialog.locator(".laolao-metre-lock-dialog__input");
      const error = dialog.locator(".laolao-metre-lock-dialog__error");
      const actions = dialog.locator(".laolao-metre-lock-dialog__actions");
      const submit = actions.locator("button[type=submit]");
      await input.waitFor({ state: "visible" });
      if (rejected) {
        await input.fill("not-the-test-password");
        await submit.click();
        await error.filter({ hasText: "开发者密码不正确。" }).waitFor({ state: "visible" });
        await submit.click({ trial: true });
      } else {
        await error.waitFor({ state: "hidden" });
      }
      const a = await input.boundingBox();
      const b = await actions.boundingBox();
      const e = await error.boundingBox();
      if (!a || !b || (rejected && !e)) {
        throw new Error("Expected the input, action row and any validation error to be visible");
      }
      const aligned = (lower, upper) => Math.abs(lower.y - upper.y - upper.height - 12) <= 1;
      if (e ? !aligned(e, a) || !aligned(b, e) : !aligned(b, a)) {
        throw new Error("Expected exactly one form gap between each visible row");
      }
    },
  });
}
