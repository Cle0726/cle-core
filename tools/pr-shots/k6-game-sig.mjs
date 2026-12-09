// Run with: node --import tsx tools/pr-shots/k6-game-sig.mjs --out shots
// K6: study-game signature motifs migrated from laolao-game-sig.js into cle-core
// (ui/src/pages/chat/game-sig-boot.ts). The installed Pinkie bundle still ships
// the legacy injection, so laolao-game-sig.js is stubbed (200, empty body) before
// navigation. The shot drives the native engine directly: one ultimate motif for
// the daily form is started on a full-screen layer and one frame is drawn; every
// shot asserts the native lazy accessor owns window.__pinkieGameSig.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-sig.mjs needs SHOTS_MODE=pinkie");
}

const BRIDGE = "__pinkieGameSig";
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
  await page.route("**/laolao-game-sig.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-game-sig",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, theme }) => {
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const result = await page.evaluate(
      ({ name, dark }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const sig = window[name];
        const layer = document.createElement("div");
        layer.id = "k6-game-sig-layer";
        layer.style.cssText = "position:fixed;inset:0;z-index:2147482000;pointer-events:none";
        document.body.append(layer);
        const inst = sig.start({
          kind: "ult",
          id: "daily",
          dark,
          time: 0,
          layer,
          x: innerWidth / 2,
          y: innerHeight / 2,
          palette: ["#F7A8C8", "#DB1F74", "#FFD36E"],
        });
        const geo = { c: [0, 0] };
        const alive = sig.frame(0.9, { t: 0.55, dur: 1, geo });
        const canvas = layer.querySelector("canvas.pk-gamefx-sig");
        let painted = 0;
        if (canvas) {
          const ctx = canvas.getContext("2d");
          const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          for (let i = 3; i < data.length; i += 4 * 97) {
            if (data[i] > 0) {
              painted += 1;
            }
          }
        }
        return {
          accessor: typeof slot?.get === "function",
          started: Boolean(inst),
          alive,
          ids: sig.ids.length,
          daily: sig.of("daily"),
          canvas: Boolean(canvas),
          live: canvas?.dataset.live ?? "",
          painted,
        };
      },
      { name: BRIDGE, dark: theme === "dark" },
    );
    assert.equal(result.accessor, true, "native lazy accessor must own __pinkieGameSig");
    assert.equal(result.ids, 24, JSON.stringify(result));
    assert.equal(result.daily, "party");
    assert.equal(result.started, true, JSON.stringify(result));
    assert.equal(result.canvas, true, JSON.stringify(result));
    assert.equal(result.live, "1", JSON.stringify(result));
    assert.ok(result.painted > 0, `motif must draw pixels: ${JSON.stringify(result)}`);
  },
});
