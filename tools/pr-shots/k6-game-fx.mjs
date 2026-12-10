// Run with: node --import tsx tools/pr-shots/k6-game-fx.mjs --out shots
// K6: study-game FX engine migrated from laolao-game-fx.js (+ .css) into cle-core
// (ui/src/boot/896-study-game-fx.ts + the 896 stylesheet boot). The installed
// Pinkie bundle still ships the legacy injection, so laolao-game-fx.js / .css are
// stubbed (200, empty body) before navigation. The settings page's "游戏特效" card
// is built by the native engine's buildSettings; every shot asserts the native
// lazy accessor owns window.__pinkieGameFx.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BRIDGE = "__pinkieGameFx";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-fx.mjs needs SHOTS_MODE=pinkie");
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-game-fx.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route("**/laolao-game-fx.css*", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

await captureShots({
  name: "k6-game-fx-settings",
  route: "chat",
  scenario,
  widths: [1440, 820],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const gear = page.locator('a.sidebar-footer-icon[aria-label="设置"]').first();
    await gear.waitFor({ state: "attached", timeout: 30_000 });
    const onscreen = (element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth;
    };
    if (!(await gear.evaluate(onscreen))) {
      await page
        .locator('.topbar-nav-toggle:visible, button[aria-label="展开侧边栏"]:visible')
        .first()
        .click();
    }
    await gear.click({ timeout: 30_000 });
    await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
    const card = page.locator(
      "#laolao-user-settings .pinkie-user-settings__gamefx .pk-gamefx-settings",
    );
    await card.waitFor({ timeout: 30_000 });
    const bridge = await page.evaluate((name) => {
      const slot = Object.getOwnPropertyDescriptor(window, name);
      return {
        accessor: typeof slot?.get === "function",
        tier: document.documentElement.dataset.pinkieGamefx ?? "",
        tiers: window[name].tiers.map((tier) => tier.id),
      };
    }, BRIDGE);
    assert.equal(bridge.accessor, true, "native lazy accessor must own __pinkieGameFx");
    assert.deepEqual(bridge.tiers, ["cinematic", "lush", "standard", "quiet"]);
    assert.ok(bridge.tier, "engine must apply its tier to <html>");
    assert.equal(await page.locator(".pk-gamefx-settings").count(), 1);
    assert.ok(
      (await card
        .locator(".pk-gamefx-tier-row button, .pk-gamefx-tier-row [role=button]")
        .count()) >= 4,
      "four tier choices expected",
    );
    // The migrated stylesheet is live: the custom-field block is styled by study-game-fx.css.
    const styled = await page.evaluate(() =>
      [...document.styleSheets].some((sheet) => {
        try {
          return [...sheet.cssRules].some((rule) => rule.cssText.includes(".pk-gamefx-custom"));
        } catch {
          return false;
        }
      }),
    );
    assert.equal(styled, true, "study-game-fx.css must be loaded from cle-core");
    await card.scrollIntoViewIfNeeded();
  },
});

// Selecting a different learning conversation tears down the old desk and mounts
// a new one. Use a real sidebar link, not the cross-mode transition (a separate
// concern), and check the old element's identity, not just matching selectors.
// The three small Web Animations are probes on real elements, not synthetic UI.
const firstLearningSession = "agent:learning:main";
const nextLearningSession = "agent:learning:fx-regression";
const nextLearningLabel = "复习练习";
const learningSessions = [firstLearningSession, nextLearningSession].map((key, index) => ({
  key,
  agentId: "learning",
  displayName: index ? nextLearningLabel : "今日学习",
  label: index ? nextLearningLabel : "今日学习",
  lastMessagePreview: index ? "这三道题留到明天复习。" : "先看今天的练习计划。",
  kind: "direct",
  updatedAt: Date.now() - index * 60_000,
  status: "done",
}));

await captureShots({
  name: "k6-game-fx-session-switch",
  route: "chat",
  scenario: {
    ...scenario,
    activeMode: "learning",
    sessionKey: firstLearningSession,
    defaultAgentId: "learning",
    methodResponses: {
      ...scenario.methodResponses,
      "sessions.list": {
        count: learningSessions.length,
        defaults: { contextTokens: null, model: "gpt-5.5", modelProvider: "openai" },
        sessions: learningSessions,
        ts: Date.now(),
      },
    },
  },
  widths: [820],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const desk = page.locator("#pinkie-study-desk");
    await desk.waitFor({ state: "attached", timeout: 30_000 });
    const nextLink = page
      .locator(
        `#laolao-session-manager .session-row-host[data-session-key="${nextLearningSession}"]`,
      )
      .getByRole("link", { name: nextLearningLabel, exact: true });
    const toggle = page.locator("button.topbar-nav-toggle:visible");
    await toggle.click();
    await page.locator('button.topbar-nav-toggle[aria-expanded="true"]:visible').waitFor();
    await nextLink.waitFor({ state: "visible" });
    const proof = await nextLink.evaluateHandle(
      (link, { bridgeName, firstKey, nextKey, deskBridge }) => {
        const bridge = window[bridgeName];
        const element = document.getElementById("pinkie-study-desk");
        if (
          !element ||
          typeof Object.getOwnPropertyDescriptor(window, bridgeName)?.get !== "function" ||
          !bridge.settings().hitstop ||
          window[deskBridge]?.sessionKey() !== firstKey
        ) {
          throw new Error("native game FX with hitstop on the first learning desk required");
        }
        const root = document.documentElement;
        const play = (node) =>
          node.animate([{ outlineOffset: "0px" }, { outlineOffset: "1px" }], {
            duration: 60_000,
            iterations: Infinity,
          });
        const local = play(element),
          prePaused = play(element),
          outside = play(root);
        prePaused.pause();
        const sample = () => [
          root.hasAttribute("data-pinkie-hitstop"),
          local.playState,
          prePaused.playState,
          outside.playState,
        ];
        const result = { element, nextKey, samples: {} };
        let expired = false;
        link.addEventListener(
          "keydown",
          (event) => {
            if (!event.isTrusted || event.key !== "Enter") {
              return;
            }
            // Enter starts the hitstop before the real zero-detail link click
            // invokes the router, not from inside the teardown event.
            result.samples.before = sample();
            void bridge.hitstop(160).then(() => {
              expired = true;
            });
            result.samples.during = sample();
          },
          { capture: true, once: true },
        );
        window.addEventListener(
          "pinkie:study-desk-unmount",
          (event) => {
            result.samples.unmountedKey = event.detail?.sessionKey;
            result.samples.pendingAtUnmount = !expired;
            result.samples.after = sample();
            for (const animation of [local, prePaused, outside]) {
              animation.cancel();
            }
          },
          { once: true },
        );
        return result;
      },
      {
        bridgeName: BRIDGE,
        firstKey: firstLearningSession,
        nextKey: nextLearningSession,
        deskBridge: "__pinkieStudyDesk",
      },
    );
    try {
      await nextLink.press("Enter");
      await page.waitForFunction(
        ({ element, nextKey }) => {
          const mounted = document.getElementById("pinkie-study-desk");
          return (
            new URL(location.href).searchParams.get("session") === nextKey &&
            !element.isConnected &&
            mounted !== null &&
            mounted !== element &&
            document.documentElement.dataset.laolaoMode === "learning"
          );
        },
        proof,
        { timeout: 30_000 },
      );
      assert.deepEqual(await proof.evaluate(({ samples }) => samples), {
        unmountedKey: firstLearningSession,
        pendingAtUnmount: true,
        before: [false, "running", "paused", "running"],
        during: [true, "paused", "paused", "running"],
        after: [false, "running", "paused", "running"],
      });
    } finally {
      await proof.dispose();
    }
  },
});
