// Run with: node --import tsx tools/pr-shots/n15-handbook-actions.mjs --out shots
// N15: handbook actions (revealOrigin/startDrill/openLessonPoint/openMaterials/
// retryWrongAttempt/openLibraryPage) + today "背一组" wired in the native host boot.
// Same legacy-injection stubs as n10-study-desk.mjs. Shots: Pinkie mode, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n15-handbook-actions.mjs needs SHOTS_MODE=pinkie");
}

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
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Blank the legacy stylesheet too, so the shots show cle-core's own copy.
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  // The legacy <script src*="/laolao-study-desk.js"> tag in <head> would make the
  // native boot see the old injection and bail out; strip it from the HTML.
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|woff2?)$/.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.resourceType() !== "document") {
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
  });
}

async function openDesk({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });

  // Legacy tag must be gone from the document so the native host takes over.
  const legacyTag = await page.evaluate(
    () => document.querySelector('script[src*="laolao-study-desk"]') === null,
  );
  assert.equal(legacyTag, true, "legacy laolao-study-desk script tag must be stripped");

  // Native host owns the desk; the retired injection must not have run.
  const legacy = await page.evaluate(() => Object.hasOwn(window, "__pinkieStudyDesk"));
  assert.equal(legacy, false, "legacy window.__pinkieStudyDesk must stay absent");
  const leaked = await page.evaluate(() =>
    Object.keys(window).filter((k) =>
      /^__pinkieStudy|^__pinkieDesk|^__pinkieLearningInline/.test(k),
    ),
  );
  assert.deepEqual(leaked, [], "new code must not publish forbidden window.__pinkie* globals");

  // Day/night: root theme follows the single native night writer.
  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.hasAttribute("data-pinkie-night")),
    theme === "dark",
    "html[data-pinkie-night] must match the theme",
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

  // N15: today page carries the wired "背一组" button (kit comes from the native boot).
  // Open the today page. With the installed Pinkie bundle the legacy sidebar gateway
  // answers and the page carries the wired "背一组" button; a bare Vite build has no
  // `__laolaoSidebar`, so the page shows "网关未连接" and no button.
  await page.locator('#pinkie-study-desk button[data-go="today"]').click();
  const drill = page.locator("#pinkie-study-desk .pk-drill-go");
  const gateway = page.locator("#pinkie-study-desk").getByText("网关未连接");
  await Promise.race([
    drill.first().waitFor({ timeout: 15_000 }),
    gateway.first().waitFor({ timeout: 15_000 }),
  ]);
  if ((await drill.count()) > 0) {
    assert.equal((await drill.first().textContent())?.includes("背一组"), true);
    assert.equal(await drill.first().getAttribute("aria-label"), "背一组");
  } else {
    console.warn("n15-handbook-actions: no 背一组 (gateway not connected in this bundle)");
  }
}

await captureShots({
  name: "n15-handbook-actions",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: openDesk,
});
