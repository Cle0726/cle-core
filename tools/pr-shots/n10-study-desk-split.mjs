// Run with: node --import tsx tools/pr-shots/n10-study-desk-split.mjs --out shots
// N10 split: the chat-card toggle (left-rail button + Cmd+J) now comes from
// ui/src/lib/study-desk/split.ts, wired by study-desk-boot.ts. The installed Pinkie
// bundle still ships the legacy injections, so before navigation the files this PR
// retires are answered with 200 and an empty body:
//   - laolao-study-desk.js / .css
//   - laolao-study-desk-split.js / .css
// Shots: Pinkie mode, 1440 / 820, day / night. SHOTS_MODE=bare (no Pinkie bundle on
// this machine) only captures the generic shell and asserts no window.__* globals;
// the split button / Cmd+J checks need the Pinkie desk host and are skipped there.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const PINKIE = (process.env.SHOTS_MODE || "pinkie") === "pinkie";

const SESSION_KEY = "agent:learning:main";
const scenario = {
  assistantName: "Pinkie",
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

async function stubLegacyInjection({ page }) {
  if (!PINKIE) {
    return;
  }
  await page.route(/\/laolao-study-desk(-split)?[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk(-split)?[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  // study-desk-boot.ts stays inert while a legacy <script src*="/laolao-study-desk.js"> tag
  // is in the document (blanking the file does not remove the tag), so #pinkie-study-desk
  // never mounts; strip the legacy study-desk tags from the HTML.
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
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
    window.n10GlobalsBefore = Object.keys(window).filter((k) => k.startsWith("__"));
  });
}

async function exerciseSplit({ page, theme }) {
  if (!PINKIE) {
    const globals = await page.evaluate(() =>
      Object.keys(window).filter((k) => k.startsWith("__pinkieDeskSplit")),
    );
    assert.deepEqual(globals, [], "split must not publish window.__*");
    return;
  }
  await page.locator("#pinkie-study-desk").waitFor({ timeout: 30_000 });
  const button = page.locator("#pinkie-study-desk [data-desk-split]");
  await button.waitFor({ timeout: 30_000 });

  const state = await page.evaluate(() => ({
    legacySplit: Object.hasOwn(window, "__pinkieDeskSplit"),
    legacyDesk: Object.hasOwn(window, "__pinkieStudyDesk"),
    added: Object.keys(window)
      .filter((k) => /^__pinkieStudy|^__pinkieDesk|^__pinkieLearningInline/.test(k))
      .filter((k) => !(window.n10GlobalsBefore || []).includes(k)),
  }));
  assert.equal(state.legacySplit, false, "legacy window.__pinkieDeskSplit must stay absent");
  assert.equal(state.legacyDesk, false, "legacy window.__pinkieStudyDesk must stay absent");
  // The installed bundle still ships every other legacy injection, and each publishes its
  // own window.__* global (__pinkieNight, __laolaoToast, ...), so only the study-desk
  // namespace is checked, minus the globals of desk injections this PR does not retire
  // (cle-core ui/src references none of these names).
  const LEGACY_OWNED = new Set([
    "__pinkieLearningInline", // laolao-learning-inline.js
    "__pinkieDeskIcons", // vendor/lucide/icons.js
    "__pinkieDeskVendors", // vendor/study-desk-after.js
    "__pinkieDeskKit", // laolao-desk-kit.js
    "__pinkieDeskChat", // laolao-desk-chat.js
    "__pinkieDeskReward", // laolao-desk-reward.js
  ]);
  assert.deepEqual(
    state.added.filter((k) => !LEGACY_OWNED.has(k)),
    [],
    "new code must not publish window.__* globals",
  );

  // Day/night still flows through the host's single native night writer.
  assert.equal(
    await page.evaluate(() => document.documentElement.hasAttribute("data-pinkie-night")),
    theme === "dark",
    "html[data-pinkie-night] must match the theme",
  );

  // Rail button opens the chat card, Cmd+J closes it again.
  assert.equal(await button.getAttribute("aria-pressed"), "false");
  await button.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector("#pinkie-study-desk [data-desk-split]")
        ?.getAttribute("aria-pressed") === "true",
  );
  await page.keyboard.press("Meta+KeyJ");
  await page.waitForFunction(
    () =>
      document
        .querySelector("#pinkie-study-desk [data-desk-split]")
        ?.getAttribute("aria-pressed") === "false",
  );
  // Leave the card open for the captured frame.
  await button.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector("#pinkie-study-desk [data-desk-split]")
        ?.getAttribute("aria-pressed") === "true",
  );

  // Shadow DOM stylesheets must not use :host-context().
  const hostContext = await page.evaluate(() => {
    const sheets = [...document.styleSheets];
    const roots = [...document.querySelectorAll("*")].map((n) => n.shadowRoot).filter(Boolean);
    for (const root of roots) {
      sheets.push(...root.adoptedStyleSheets, ...root.styleSheets);
    }
    return sheets.some((sheet) => {
      try {
        return [...sheet.cssRules].some((r) => r.cssText.includes(":host-context"));
      } catch {
        return false;
      }
    });
  });
  assert.equal(hostContext, false, ":host-context() is not allowed in Shadow DOM styles");

  // Metre surface: no explanatory copy.
  assert.equal(
    await page.locator("#pinkie-study-desk [data-explain], #pinkie-study-desk .metre-hint").count(),
    0,
    "Metre surface must carry no explanatory text",
  );
}

await captureShots({
  name: "n10-study-desk-split",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: exerciseSplit,
  // With the chat card open the desk leaves its chat view and covers the app shell
  // (.shell is visibility: hidden), so the session manager is not visible in this frame.
  shellReady: false,
});
