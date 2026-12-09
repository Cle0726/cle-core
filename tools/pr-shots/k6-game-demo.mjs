// Run with: node --import tsx tools/pr-shots/k6-game-demo.mjs --out shots
// K6: the ?game-demo FX showcase migrated from laolao-game-demo.js into cle-core
// (ui/src/pages/chat/game-demo-boot.ts). The installed Pinkie bundle still ships
// the legacy injection, so laolao-game-demo.js is stubbed (200, empty body) before
// navigation. The FX engine it drives is whatever owns window.__pinkieGameFx (the
// bundle's laolao-game-fx.js until cle-core#544 lands). Every shot asserts the
// native accessor owns window.__pinkieGameDemo and exactly one panel is built.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-demo.mjs needs SHOTS_MODE=pinkie");
}

const BRIDGE = "__pinkieGameDemo";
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
  await page.route("**/laolao-game-demo.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-game-demo",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    // lib.mjs routes take no query string: reopen the page with ?game-demo added.
    const url = new URL(page.url());
    url.searchParams.set("game-demo", "");
    await page.goto(url.href);
    const panel = page.locator("aside.pk-gamefx-demo");
    await panel.waitFor({ timeout: 30_000 });
    const bridge = await page.evaluate((name) => {
      const slot = Object.getOwnPropertyDescriptor(window, name);
      const api = window[name];
      return {
        accessor: typeof slot?.get === "function",
        playAll: typeof api?.playAll === "function",
        form: api?.form?.id ?? "",
      };
    }, BRIDGE);
    assert.equal(bridge.accessor, true, "native accessor must own __pinkieGameDemo");
    assert.equal(bridge.playAll, true, JSON.stringify(bridge));
    assert.equal(bridge.form, "daily");
    assert.equal(await page.locator("aside.pk-gamefx-demo").count(), 1);
    assert.equal(await page.locator(".pk-gamefx-demo-stage").count(), 1);
    assert.ok((await panel.locator(".grid button").count()) > 10, "demo buttons expected");
    await page.waitForFunction(
      () =>
        /tier .+\nWebGL/.test(
          document.querySelector("aside.pk-gamefx-demo output")?.textContent ?? "",
        ),
      undefined,
      { timeout: 30_000 },
    );
  },
});
