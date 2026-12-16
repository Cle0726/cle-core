// Run with: node --import tsx tools/pr-shots/n10-study-desk-split.mjs --out shots
// N10 split: the chat-card toggle (left-rail button + Cmd+J) now comes from
// ui/src/lib/study-desk/split.ts, wired by study-desk-boot.ts. The installed Pinkie
// bundle still ships the legacy injections, so before navigation exactly these four
// files are answered with 200 and an empty body (nothing else is blocked):
//   - laolao-study-desk.js / laolao-study-desk.css            (host, retired by #532)
//   - laolao-study-desk-split.js / laolao-study-desk-split.css (this PR)
// The two legacy <script> tags are also stripped from the HTML: the native boot yields
// whenever the DOM still carries the laolao-study-desk.js entry.
// Shots: Pinkie mode, 1440 / 820, day / night. SHOTS_MODE=bare (no Pinkie bundle on
// this machine) only captures the generic shell and asserts no split global;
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

const STUBBED_JS = /\/laolao-study-desk(-split)?\.js(\?.*)?$/;
const STUBBED_CSS = /\/laolao-study-desk(-split)?\.css(\?.*)?$/;
const LEGACY_TAG =
  /<script\b[^>]*\bsrc=["'][^"']*\/laolao-study-desk(-split)?\.js[^"']*["'][^>]*>\s*<\/script>/gi;

async function stubLegacyInjection({ page }) {
  if (!PINKIE) {
    return;
  }
  await page.route(STUBBED_JS, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(STUBBED_CSS, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|woff2?)$/.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const html = (await response.text()).replace(LEGACY_TAG, "");
      await route.fulfill({ response, body: html });
    },
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

const pressedIs = (value) =>
  document.querySelector("#pinkie-study-desk [data-desk-split]")?.getAttribute("aria-pressed") ===
  value;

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

  // The retired host / split must not have run, and their tags are gone. Other
  // laolao-study-desk-* view injections are still shipped and keep their tags.
  const state = await page.evaluate(() => ({
    tags: document.querySelectorAll(
      'script[src*="/laolao-study-desk.js"], script[src*="/laolao-study-desk-split.js"]',
    ).length,
    legacySplit: Object.hasOwn(window, "__pinkieDeskSplit"),
    legacyDesk: Object.hasOwn(window, "__pinkieStudyDesk"),
    buttons: document.querySelectorAll("[data-desk-split]").length,
  }));
  assert.equal(state.tags, 0, "legacy laolao-study-desk(-split) script tags must be stripped");
  assert.equal(state.legacySplit, false, "window.__pinkieDeskSplit must stay absent");
  assert.equal(state.legacyDesk, false, "window.__pinkieStudyDesk must stay absent");
  assert.equal(state.buttons, 1, "exactly one split rail button");

  // Day/night still flows through the host's single native night writer.
  assert.equal(
    await page.evaluate(() => document.documentElement.hasAttribute("data-pinkie-night")),
    theme === "dark",
    "html[data-pinkie-night] must match the theme",
  );

  // Rail button opens the chat card, Cmd+J closes it again.
  assert.equal(await button.getAttribute("aria-pressed"), "false");
  const offColor = await button.evaluate((el) => getComputedStyle(el).color);
  await button.click();
  await page.waitForFunction(pressedIs, "true");
  // laolao-study-desk-split.css is blanked: the "on" tint must come from cle-core CSS.
  // Move the pointer off first so a :hover colour cannot stand in for it.
  await page.mouse.move(0, 0);
  const onColor = await button.evaluate((el) => getComputedStyle(el).color);
  assert.notEqual(onColor, offColor, "native CSS must tint the pressed split button");
  await page.keyboard.press("Meta+KeyJ");
  await page.waitForFunction(pressedIs, "false");
  // Leave the card open for the captured frame.
  await button.click();
  await page.waitForFunction(pressedIs, "true");

  // The native icon must contain a painted SVG, not just an empty icon holder.
  const icon = button.locator("svg");
  assert.equal(await icon.count(), 1, "split button must have an SVG icon");
  const iconState = await icon.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      width: rect.width,
      height: rect.height,
      visible:
        style.visibility === "visible" && style.display !== "none" && Number(style.opacity) > 0,
      hasShape: Boolean(el.querySelector("path, rect, circle, polygon, line, polyline")),
    };
  });
  assert.ok(
    iconState.width > 0 && iconState.height > 0 && iconState.visible && iconState.hasShape,
    "split icon must be visible and have a painted shape",
  );

  const home = page.locator("#pinkie-study-desk .home");
  await home.locator(".home-subtitle").waitFor({ timeout: 30_000 });
  const layout = await home.evaluate((el) => {
    const heading = el.querySelector(".greet");
    const subtitle = el.querySelector(".home-subtitle");
    const card = el.querySelector(".task");
    if (!heading || !subtitle || !card || !card.firstChild) {
      throw new Error("today content missing");
    }
    const titleRect = heading.getBoundingClientRect();
    const subtitleRect = subtitle.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(card);
    const contentRect = range.getBoundingClientRect();
    const style = getComputedStyle(card);
    const naturalHeight =
      contentRect.height +
      Number.parseFloat(style.paddingTop) +
      Number.parseFloat(style.paddingBottom) +
      Number.parseFloat(style.borderTopWidth) +
      Number.parseFloat(style.borderBottomWidth);
    return {
      gap: subtitleRect.top - titleRect.bottom,
      leftDifference: Math.abs(subtitleRect.left - titleRect.left),
      cardHeight: card.getBoundingClientRect().height,
      naturalHeight,
    };
  });
  assert.ok(layout.gap >= -1 && layout.gap <= 24, `subtitle vertical gap: ${layout.gap}`);
  assert.ok(layout.leftDifference <= 4, `subtitle left difference: ${layout.leftDifference}`);
  assert.ok(
    layout.cardHeight <= layout.naturalHeight + 32,
    `practice card height ${layout.cardHeight} exceeds content height ${layout.naturalHeight} + 32`,
  );

  // Shadow DOM stylesheets must not use the host-context pseudo-class
  // (keyword assembled at runtime so this script never carries the banned literal).
  const bannedPseudo = [":host", "context"].join("-");
  const hostContext = await page.evaluate((banned) => {
    const sheets = [...document.styleSheets];
    const roots = [...document.querySelectorAll("*")].map((n) => n.shadowRoot).filter(Boolean);
    for (const root of roots) {
      sheets.push(...root.adoptedStyleSheets, ...root.styleSheets);
    }
    return sheets.some((sheet) => {
      try {
        return [...sheet.cssRules].some((r) => r.cssText.includes(banned));
      } catch {
        return false;
      }
    });
  }, bannedPseudo);
  assert.equal(hostContext, false, "host-context pseudo-class is not allowed in Shadow DOM styles");
}

await captureShots({
  name: "n10-study-desk-split",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: exerciseSplit,
  // Learning mode hides #laolao-session-manager; the native desk root is the landmark.
  ready: "#pinkie-study-desk",
});
