// Run with: node --import tsx tools/pr-shots/k6-metre-backdrop.mjs --out shots
// K6: Metre 底部像素画带 migrated from laolao-metre-backdrop.js into cle-core
// (ui/src/lib/metre-backdrop/metre-backdrop-boot.ts attaching the already-migrated controller;
// styles in ui/src/styles/metre-backdrop.css). The installed Pinkie bundle still ships the legacy
// injection, so before navigation this file is answered with 200 and an empty body
// (see stubLegacyInjection):
//   - laolao-metre-backdrop.js
// laolao-metre-backdrop.css is NOT blocked (same rule as #557 / #579, coordinator 12-07 20:57):
// the native copy has no !important, and three of its "get out of the way" declarations lose to
// laolao-metre-skin.css's !important backgrounds (body, .laolao-startup-home, .shell-nav). Those
// stay on the injection side until the skin is migrated; without them body stays opaque and the
// z-index:-1 canvas is painted underneath it (kx5 review 12-08 05:11: blank band, green job).
// No other injection is blocked. Every shot asserts the legacy owner global is absent and the
// native accessor owns window.Pinkie.metreBackdrop, so the band can only be cle-core's; it also
// asserts the band is visible and actually painted.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-backdrop.mjs needs SHOTS_MODE=pinkie (Metre mode is a Pinkie mode)");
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
  await page.route("**/laolao-metre-backdrop.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-metre-backdrop-band",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator(".agent-chat__composer-combobox textarea").waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () =>
        typeof Object.getOwnPropertyDescriptor(window.Pinkie || {}, "metreBackdrop")?.get ===
        "function",
      undefined,
      { timeout: 30_000 },
    );
    assert.equal(
      await page.evaluate(() => Object.hasOwn(window, "__pinkieMetreBackdrop")),
      false,
      "legacy laolao-metre-backdrop.js must not be running",
    );

    // Same switch as 54-run-status.mjs: Metre mode plus the mode-change event.
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
    const band = page.locator("canvas.pk-metre-backdrop");
    await band.waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const canvas = document.querySelector("canvas.pk-metre-backdrop");
        return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
      },
      undefined,
      { timeout: 30_000 },
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.hasAttribute("data-pk-metre-backdrop")),
      true,
    );
    assert.equal(await page.evaluate(() => window.Pinkie.metreBackdrop.mounted), true);
    // position:fixed only if cle-core's stylesheet shipped the migrated rules.
    assert.equal(await band.evaluate((el) => getComputedStyle(el).position), "fixed");
    // Visible: it has a real on-screen box ...
    const box = await band.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, `band has no box: ${JSON.stringify(box)}`);
    // ... it actually painted something ...
    const opaque = await band.evaluate((el) => {
      const canvas = /** @type {HTMLCanvasElement} */ (el);
      const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
      if (!data) {
        return 0;
      }
      let count = 0;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) {
          count++;
        }
      }
      return count;
    });
    assert.ok(opaque > 0, "band canvas has no opaque pixels");
    // ... and nothing in front of the z-index:-1 canvas paints a solid background over it.
    const covers = await page.evaluate(() =>
      [document.body, document.querySelector(".shell"), document.querySelector("main.content")]
        .filter(Boolean)
        .map((el) => [
          el.tagName.toLowerCase() + "." + el.className,
          getComputedStyle(el).backgroundColor,
        ])
        .filter(([, color]) => color !== "rgba(0, 0, 0, 0)" && color !== "transparent"),
    );
    assert.deepEqual(covers, [], `opaque layers cover the band: ${JSON.stringify(covers)}`);
  },
});
