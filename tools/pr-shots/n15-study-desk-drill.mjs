// Run with: SHOTS_MODE=bare node --import tsx tools/pr-shots/n15-study-desk-drill.mjs --out shots
// N15 study-desk-drill: the native host registers the "drill" view and mounts the pure
// player (ui/src/lib/study-desk-views/drill.ts) through ui/src/lib/study-desk/drill-view.ts.
//
// Mode: bare (Vite serves cle-core sources). No installed Pinkie bundle is available on the
// worker box, so the legacy laolao-study-desk-drill.* injection is not loaded at all and the
// shots are NOT Pinkie-mode evidence. In pinkie mode the old injection is intercepted
// (laolao-study-desk-drill*.js / .css answered 200 empty) before navigation.
// Shots: 1440 / 820, day / night. The player is driven via the module API, never via window.__*.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureShots } from "./lib.mjs";

const stylesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../ui/src/styles");
// bare mode serves sources only, so cle-core's own desk styles are injected by content match.
const deskCss = readdirSync(stylesDir)
  .filter((f) => f.endsWith(".css"))
  .map((f) => readFileSync(path.join(stylesDir, f), "utf8"))
  .filter((text) => text.includes("#pinkie-study-desk") || text.includes(".pk-drill-top"))
  .join("\n");

const pinkieMode = (process.env.SHOTS_MODE || "pinkie") === "pinkie";

const SESSION_KEY = "agent:learning:main";
const scenario = {
  assistantName: pinkieMode ? "Pinkie" : "OpenClaw",
  sessionKey: SESSION_KEY,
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

async function stubLegacyDrill({ page }) {
  // Retire the old injection: only the drill files this PR replaces are blanked.
  await page.route(/\/laolao-study-desk-drill[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk-drill[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

async function openDrill({ page, theme }) {
  await page.waitForLoadState("domcontentloaded");
  if (!pinkieMode) {
    await page.addStyleTag({ content: deskCss });
  }
  const globalsBefore = await page.evaluate(() =>
    Object.keys(window).filter((k) => k.startsWith("__")),
  );
  // Drive a real controller instance through the module API (no window.__* is published).
  await page.evaluate(async (night) => {
    const doc = document;
    doc.documentElement.dataset.laolaoMode = "learning";
    doc.documentElement.dataset.themeMode = night ? "dark" : "light";
    if (night) {
      doc.documentElement.setAttribute("data-pinkie-night", "");
    }
    const mod = await import("/src/lib/study-desk/index.ts");
    const drill = await import("/src/lib/study-desk-views/drill.ts");
    const desk = mod.createStudyDeskController({
      gwRequest: async () => ({}),
      getSessionKey: () => "agent:learning:main",
      deskKit: () => mod.createDeskKit(),
      motion: { reduced: true },
    });
    desk.reconcile();
    desk.go("drill", {
      demo: true,
      auto: false,
      items: [structuredClone(drill.DRILL_FIXTURES.choice)],
    });
  }, theme === "dark");

  const stem = page.locator("#pinkie-study-desk .pk-drill .pk-drill-stem");
  await stem.waitFor({ timeout: 30_000 });
  assert.match((await stem.textContent()) || "", /do-while/);

  const state = await page.evaluate(
    (before) => ({
      legacy: Object.hasOwn(window, "__pinkieDrill"),
      added: Object.keys(window)
        .filter((k) => k.startsWith("__"))
        .filter((k) => !before.includes(k)),
    }),
    globalsBefore,
  );
  assert.equal(state.legacy, false, "legacy window.__pinkieDrill must stay absent");
  assert.deepEqual(state.added, [], "new code must not publish window.__* globals");

  // Only the drill player's own rules are checked; the page's chat/table styles are not ours.
  const forbidden = await page.evaluate(() => {
    const own = /\.pk-(?:drill|sheet|done|rate|blank|pair|combo)/;
    const bad = [];
    const walk = (rules) => {
      for (const r of rules) {
        if (r.selectorText && own.test(r.selectorText)) {
          if (r.cssText.includes(":host-context") || /!important/.test(r.cssText)) {
            bad.push(r.selectorText);
          }
        } else if (r.cssRules && !r.selectorText) {
          walk([...r.cssRules]);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        walk([...sheet.cssRules]);
      } catch {
        // cross-origin sheet
      }
    }
    return bad;
  });
  assert.deepEqual(forbidden, [], ":host-context() / !important are not allowed in drill styles");

  assert.equal(
    await page.locator("#pinkie-study-desk [data-explain], #pinkie-study-desk .metre-hint").count(),
    0,
    "Metre surface must carry no explanatory text",
  );
}

await captureShots({
  name: "n15-study-desk-drill",
  route: "chat",
  scenario,
  prepare: stubLegacyDrill,
  setup: openDrill,
});
