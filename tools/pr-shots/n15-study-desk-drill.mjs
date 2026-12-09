// Run with: SHOTS_MODE=pinkie node --import tsx tools/pr-shots/n15-study-desk-drill.mjs --out shots
// (SHOTS_MODE=bare also works for local runs.)
// N15 drill: the App's own native host (installStudyDesk() in ui/src/main.ts) mounts the
// registered "drill" view. No second controller is created and no Vite source path is imported:
// the desk restores its last pane from localStorage (pinkie-desk-pages:<sessionKey>), so seeding
// {view:"drill"} makes the real host mount the drill view. The mock gateway answers unknown
// methods with {} (not an error), so the scenario answers pinkie.learning.drill.settings.get
// and pinkie.learning.drill.session itself with the player's own DRILL_FIXTURES.choice.
// Before navigation the WHOLE legacy host injection is blanked (laolao-study-desk*.js / .css).
// Styles come only from what the App itself loads: no addStyleTag, so a missing @import of the
// drill stylesheet shows up in the shot and in the style assertion below.
// Shots: 1440 / 820, day / night.
import assert from "node:assert/strict";
import { DRILL_FIXTURES } from "../../ui/src/lib/study-desk-views/drill.ts";
import { captureShots } from "./lib.mjs";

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
    "pinkie.learning.drill.settings.get": {},
    "pinkie.learning.drill.session": {
      sessionId: "n15-shot",
      items: [structuredClone(DRILL_FIXTURES.choice)],
      pending: 0,
      dueLeft: 1,
    },
  },
};

// Local stand-in for #573's stripLegacyStudyDeskScripts(page): drop the legacy
// <script src*="laolao-study-desk"> tag from the HTML so the native host is not inert.
async function stripLegacyStudyDeskScripts(page) {
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|woff2?)$/.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const html = (await response.text()).replace(
        /<script\b[^>]*\bsrc=["'][^"']*\/laolao-study-desk[^"']*["'][^>]*>\s*<\/script>/gi,
        "",
      );
      await route.fulfill({ response, body: html });
    },
  );
}

async function prepareHost({ page }) {
  await stripLegacyStudyDeskScripts(page);
  // Retire the whole legacy host injection (js + css), not only the drill files.
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
    // Seed the desk's own saved workspace so the App's host restores the drill view.
    // Clean only on the first load; the reload below must keep the seeded drill pane.
    if (!sessionStorage.getItem("n15-clean-done")) {
      sessionStorage.setItem("n15-clean-done", "1");
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith("pinkie-de")) {
          localStorage.removeItem(k);
        }
      }
    }
    // inLearning() trusts dataset.laolaoMode; the bare harness has no host to set it.
    const setMode = () => {
      if (document.documentElement) {
        document.documentElement.dataset.laolaoMode = "learning";
      }
    };
    setMode();
    document.addEventListener("readystatechange", setMode);
    document.addEventListener("DOMContentLoaded", setMode);
  });
}

async function openDrill({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });
  // Exactly one host: the App's own, no extra controller.
  assert.equal(await desk.count(), 1, "exactly one #pinkie-study-desk (App's own host)");

  // Drive the App's own host through its UI: the saved-workspace restore is done at boot, so
  // reload once with the drill pane persisted by the host itself.
  await page.evaluate((key) => {
    // The host restores its saved pages from `pinkie-desk-pages:<session key>`
    // (study-desk.ts workspace()); the key may come from ?session=, which can be shorter.
    const urlKey = new URL(location.href).searchParams.get("session") || key;
    const value = JSON.stringify({ focus: 0, panes: [{ view: "drill", z: 1 }] });
    for (const k of new Set([urlKey, key])) {
      localStorage.setItem(`pinkie-desk-pages:${k}`, value);
    }
  }, SESSION_KEY);
  await page.reload();
  await page.locator("#pinkie-study-desk").waitFor({ timeout: 30_000 });
  assert.equal(
    await page.locator("#pinkie-study-desk").count(),
    1,
    "exactly one #pinkie-study-desk after reload",
  );

  // The host opens on its chat view. The rail's 对话 button opens the chat card next to the
  // restored page; pressing it again closes the card, leaving the restored drill page alone.
  const chatButton = page.locator('#pinkie-study-desk .rail [data-go="deskchat"]');
  await chatButton.click();
  await page.waitForFunction(() =>
    document.querySelector("#pinkie-study-desk")?.hasAttribute("data-chat-card"),
  );
  await chatButton.click();
  await page.waitForFunction(
    () => !document.querySelector("#pinkie-study-desk")?.hasAttribute("data-chat-card"),
  );

  // The chat-card toggle goes through the host's go("deskchat") path. The native deskchat
  // view is not registered on this build, so the host leaves its 3.6s transient notice in
  // .desk-status (pre-existing, same as #576). Wait for it to clear and assert the captured
  // drill screen carries no toast at all.
  await page.waitForFunction(
    () => !document.querySelector("#pinkie-study-desk .desk-status")?.classList.contains("show"),
    undefined,
    { timeout: 10_000 },
  );
  assert.equal(
    await page.locator("#pinkie-study-desk .desk-status.show").count(),
    0,
    "no transient toast when the drill screen is captured",
  );

  // Real hover: the rail tooltip must be fully on screen and not covered (it used to pop
  // out to the left of the rail and lose half of 对话 at x=0). Then park the pointer so the
  // captured drill frame carries no hover state.
  await chatButton.hover();
  const tip = chatButton.locator(".nav-tip");
  await page.waitForFunction(
    (el) => getComputedStyle(el).opacity === "1",
    await tip.elementHandle(),
  );
  const box = await tip.evaluate((el) => {
    const r = el.getBoundingClientRect();
    // .nav-tip is pointer-events: none, which hit-testing skips; lift it for the probe.
    el.style.pointerEvents = "auto";
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    el.style.pointerEvents = "";
    return {
      text: el.textContent,
      left: r.left,
      right: r.right,
      vw: window.innerWidth,
      onTop: Boolean(hit && el.contains(hit)),
    };
  });
  assert.ok(
    box.left >= 0 && box.right <= box.vw,
    `rail tooltip is clipped: ${JSON.stringify(box)}`,
  );
  assert.ok(box.onTop, `rail tooltip is covered: ${JSON.stringify(box)}`);
  await page.mouse.move(box.vw - 4, 896);

  const stem = page.locator("#pinkie-study-desk .pk-drill .pk-drill-stem");
  await stem.waitFor({ timeout: 30_000 });
  assert.ok(((await stem.textContent()) || "").trim().length > 0, "drill stem must render");

  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );

  const state = await page.evaluate(() => ({
    legacy: Object.hasOwn(window, "__pinkieDrill"),
    legacyDesk: Object.hasOwn(window, "__pinkieStudyDesk"),
    // Only the names this feature could publish. A whole-`__*` snapshot is useless here:
    // the bundle installs dozens of unrelated legacy injections, each with its own globals.
    leaked: Object.keys(window).filter((k) =>
      /^__pinkieStudy|^__pinkieDesk|^__pinkieDrill/.test(k),
    ),
  }));
  assert.equal(state.legacy, false, "legacy window.__pinkieDrill must stay absent");
  assert.equal(state.legacyDesk, false, "legacy window.__pinkieStudyDesk must stay absent");
  // prepareHost blanks every laolao-study-desk*.js, so the retired host publishes nothing.
  // The injections that stay installed still publish these six; cle-core (ui/src) references
  // none of them. Anything outside this set would come from the new code.
  const LEGACY_OWNED = new Set([
    "__pinkieDeskChat", // laolao-desk-chat.js
    "__pinkieDeskIcons", // vendor/lucide/icons.js
    "__pinkieDeskKit", // laolao-desk-kit.js
    "__pinkieDeskReward", // laolao-desk-reward.js
    "__pinkieDeskVendors", // vendor/study-desk-after.js
    "__pinkieDeskPreviousVendors", // vendor/study-desk-before.js
  ]);
  assert.deepEqual(
    state.leaked.filter((k) => !LEGACY_OWNED.has(k)),
    [],
    "new code must not publish forbidden window.__pinkie* globals",
  );

  // Production styles only: the drill rules must come from a stylesheet the App loaded itself.
  // Banned keywords are assembled at runtime so this script never carries the literals.
  const banned = { pseudo: [":host", "context"].join("-"), bang: ["!", "important"].join("") };
  const loaded = await page.evaluate(({ pseudo, bang }) => {
    let found = false;
    const bad = [];
    const walk = (rules) => {
      for (const r of rules) {
        if (r.selectorText && /\.pk-drill-top/.test(r.selectorText)) {
          found = true;
        }
        // Only drill-specific classes. `.pk-done` is shared with the reward layer, whose
        // still-installed laolao-desk-reward.css carries its own `!important` rules; those
        // must not fail this drill-only check.
        if (r.selectorText && /\.pk-(?:drill|sheet|rate|blank|pair|combo)/.test(r.selectorText)) {
          if (r.cssText.includes(pseudo) || r.cssText.includes(bang)) {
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
        /* cross-origin */
      }
    }
    return { found, bad };
  }, banned);
  assert.equal(
    loaded.found,
    true,
    "drill styles (.pk-drill-top) must be loaded by the App itself; via styles.css @import of study-desk-views.css",
  );
  assert.deepEqual(
    loaded.bad,
    [],
    "host-context pseudo-class / priority bang flag are not allowed in drill styles",
  );

  assert.equal(
    await page.locator("#pinkie-study-desk [data-explain], #pinkie-study-desk .metre-hint").count(),
    0,
    "Metre surface must carry no explanatory text",
  );
  assert.equal(
    await page.evaluate(() => document.querySelector('script[src*="laolao-study-desk"]') === null),
    true,
    "legacy laolao-study-desk script tag must be stripped",
  );
}

await captureShots({
  name: "n15-study-desk-drill",
  route: "chat",
  scenario,
  prepare: prepareHost,
  setup: openDrill,
  // Learning mode hides #laolao-session-manager; the native desk root is the landmark.
  ready: "#pinkie-study-desk",
});
