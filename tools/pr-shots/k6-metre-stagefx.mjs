// Run with: node --import tsx tools/pr-shots/k6-metre-stagefx.mjs --out shots
// K6: Metre's whole-page moments migrated from laolao-metre-stagefx.js into
// cle-core (ui/src/lib/metre-stagefx/metre-stagefx-boot.ts, wired in
// ui/src/main.ts). The installed Pinkie bundle still ships the legacy
// injection, so before navigation this file is answered with 200 and an empty
// body (see stubLegacyInjection):
//   - laolao-metre-stagefx.js   (the injection has no stylesheet)
// No other injection is blocked; laolao-metre-home.js / laolao-metre-backdrop.js
// keep calling window.PinkieMetreStage, which is now the native bridge.
//
// lib.mjs opens every context in project mode with reduced motion on. Each
// shot reloads straight into Metre (as k6-metre-undo.mjs), so the sidebar,
// palette and stage all agree from the first frame. It then asserts turn()
// declines while Pinkie's own data-pinkie-reduce-motion switch is on (the
// injection honoured it; the bridge passes the same test to the module),
// turns reduced motion off, starts turn() over main.content and stops the
// frame clock about halfway through, so the page is caught mid-turn.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-stagefx.mjs needs SHOTS_MODE=pinkie");
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-metre-stagefx.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

// Registered after lib.mjs's own init script, so it wins on the reload.
async function bootIntoMetre(page) {
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
    const applyMode = () => {
      document.documentElement?.setAttribute("data-laolao-mode", "metre");
    };
    applyMode();
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        applyMode();
      }
    });
  });
  await page.reload();
  await page
    .locator('html[data-laolao-mode="metre"]')
    .waitFor({ state: "attached", timeout: 30_000 });
}

await captureShots({
  name: "k6-metre-stagefx-turn",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await bootIntoMetre(page);
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.locator("main.content").waitFor({ timeout: 30_000 });
    const bridge = await page.evaluate(() => {
      const slot = Object.getOwnPropertyDescriptor(window, "PinkieMetreStage");
      return {
        native: slot?.writable === false && Object.isFrozen(slot.value),
        keys: Object.keys(slot?.value ?? {}).toSorted(),
      };
    });
    assert.ok(bridge.native, "native bridge should own window.PinkieMetreStage");
    assert.deepEqual(bridge.keys, ["lights", "lowStaff", "melody", "turn"]);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    const declined = await page.evaluate(async () => {
      const root = document.documentElement;
      root.setAttribute("data-laolao-mode", "metre");
      root.setAttribute("data-pinkie-reduce-motion", "");
      const rect = document.querySelector("main.content").getBoundingClientRect();
      const done = window.PinkieMetreStage.turn(rect);
      const mounted = document.querySelector(".pk-metre-turn") !== null;
      await done;
      return !mounted;
    });
    assert.ok(declined, "turn() should decline while data-pinkie-reduce-motion is set");

    await page.evaluate(() => {
      const root = document.documentElement;
      root.removeAttribute("data-pinkie-reduce-motion");
      root.setAttribute("data-laolao-mode", "metre");
      const realFrame = window.requestAnimationFrame.bind(window);
      const t0 = performance.now();
      // Let the turn run for ~half of its 580ms, then stop handing out frames.
      window.requestAnimationFrame = (callback) =>
        performance.now() - t0 < 290 ? realFrame(callback) : 0;
      const rect = document.querySelector("main.content").getBoundingClientRect();
      void window.PinkieMetreStage.turn(rect);
      return new Promise((resolve) => {
        setTimeout(resolve, 600);
      });
    });
    const turn = page.locator("canvas.pk-metre-turn");
    assert.equal(await turn.count(), 1);
    assert.equal(await turn.getAttribute("aria-hidden"), "true");
  },
});
