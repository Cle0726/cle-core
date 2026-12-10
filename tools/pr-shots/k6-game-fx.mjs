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

// A real mode change must release this desk's hitstop before the desk disappears.
// Enter through the installed learning desk and exit using its normal mode menu.
// The three small Web Animations are probes on real elements, not synthetic UI.
await captureShots({
  name: "k6-game-fx-exit",
  route: "chat",
  scenario: {
    ...scenario,
    activeMode: "learning",
    sessionKey: "agent:learning:main",
    methodResponses: {
      ...scenario.methodResponses,
      "sessions.list": { sessions: [{ key: "agent:project:main", agentId: "project" }] },
    },
  },
  widths: [820],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const desk = page.locator("#pinkie-study-desk");
    await desk.waitFor({ state: "attached", timeout: 30_000 });
    const deskBridge = "__pinkieStudyDesk";
    await page.waitForFunction((name) => typeof window[name]?.go === "function", deskBridge);
    await page.evaluate((name) => window[name].go("today"), deskBridge);
    await desk.getByRole("button", { name: "切换模式", exact: true }).click();
    const project = page.locator('.laolao-mode-menu__option[data-mode="project"]');
    await project.waitFor();
    const proof = await desk.evaluateHandle((element, bridgeName) => {
      const bridge = window[bridgeName];
      if (
        typeof Object.getOwnPropertyDescriptor(window, bridgeName)?.get !== "function" ||
        !bridge.settings().hitstop
      ) {
        throw new Error("native game FX with hitstop required");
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
      const result = {};
      window.addEventListener(
        "pinkie:study-desk-unmount",
        () => {
          result.before = sample();
          // Start on the actual exit event so even a slow mode transition overlaps
          // the 160ms hitstop. The engine's normal (non-capture) listener runs next.
          void bridge.hitstop(160);
          result.during = sample();
        },
        { capture: true, once: true },
      );
      window.addEventListener(
        "pinkie:study-desk-unmount",
        () => {
          result.after = sample();
          for (const animation of [local, prePaused, outside]) {
            animation.cancel();
          }
        },
        { once: true },
      );
      return result;
    }, BRIDGE);
    try {
      await project.click();
      await desk.waitFor({ state: "detached", timeout: 30_000 });
      await page.locator('html[data-laolao-mode="project"]').waitFor();
      assert.deepEqual(await proof.jsonValue(), {
        before: [false, "running", "paused", "running"],
        during: [true, "paused", "paused", "running"],
        after: [false, "running", "paused", "running"],
      });
    } finally {
      await proof.dispose();
    }
  },
});
