// Run with: node --import tsx tools/pr-shots/n10-study-desk-chat.mjs --out shots
// N10 desk-chat: the split chat card (#pinkie-desk-chat) and the desk-chat layer now come
// from ui/src/lib/study-desk/conversation.ts + desk-chat.ts, wired by study-desk-boot.ts
// on top of the split (#565). The installed Pinkie bundle still ships the legacy
// injections, so before navigation exactly these files are answered with 200 and an
// empty body, and their <script> tags are stripped from the HTML (the native boot yields
// while the DOM still carries the laolao-study-desk.js entry):
//   - laolao-study-desk.js / .css           (host, retired by #532)
//   - laolao-study-desk-split.js / .css     (split, retired by #565)
//   - laolao-study-desk-conversation.js     (this PR)
//   - laolao-desk-chat.js / .css            (this PR)
//   - laolao-desk-kit.js / .css             (this PR)
// Shots: Pinkie mode, 1440 / 820, day / night, chat card open.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n10-study-desk-chat.mjs needs SHOTS_MODE=pinkie");
}

const SESSION_KEY = "agent:learning:main";
const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  // lib.mjs seeds laolao:active-mode after prepare(); the chat card only shows in learning.
  activeMode: "learning",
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

const LEGACY = "laolao-(?:study-desk(?:-split|-conversation)?|desk-chat|desk-kit)";
const STUBBED_JS = new RegExp(`/${LEGACY}\\.js(\\?.*)?$`);
const STUBBED_CSS = new RegExp(`/${LEGACY}\\.css(\\?.*)?$`);
const LEGACY_TAG = new RegExp(
  `<script\\b[^>]*\\bsrc=["'][^"']*/${LEGACY}\\.js[^"']*["'][^>]*>\\s*</script>`,
  "gi",
);
const LEGACY_GLOBALS = [
  "__pinkieStudyDesk",
  "__pinkieDeskSplit",
  "__pinkieDeskChat",
  "__pinkieDeskKit",
  "__pinkieStudyConversation",
];

async function stubLegacyInjection({ page }) {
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
}

const cardShown = () => {
  const card = document.getElementById("pinkie-desk-chat");
  return Boolean(card && !card.hidden && card.getClientRects().length > 0);
};
const cardHidden = () => {
  const card = document.getElementById("pinkie-desk-chat");
  return !card || card.hidden || card.getClientRects().length === 0;
};

async function openChatCard({ page, theme }) {
  await page.locator("#pinkie-study-desk").waitFor({ timeout: 30_000 });
  const button = page.locator("#pinkie-study-desk [data-desk-split]");
  await button.waitFor({ state: "visible", timeout: 30_000 });

  // The retired injections must not have run, and their tags are gone.
  const state = await page.evaluate(
    ({ source, globals }) => ({
      tags: [...document.querySelectorAll("script[src]")].filter((s) =>
        new RegExp(`/${source}\\.js`).test(s.getAttribute("src") || ""),
      ).length,
      leaked: globals.filter((k) => Object.hasOwn(window, k)),
      buttons: document.querySelectorAll("[data-desk-split]").length,
      desks: document.querySelectorAll("#pinkie-study-desk").length,
    }),
    { source: LEGACY, globals: LEGACY_GLOBALS },
  );
  assert.equal(state.tags, 0, "legacy study-desk / desk-chat / desk-kit script tags stripped");
  assert.deepEqual(state.leaked, [], "no legacy desk globals on window");
  assert.equal(state.desks, 1, "exactly one #pinkie-study-desk");
  assert.equal(state.buttons, 1, "exactly one split rail button");

  assert.equal(
    await page.evaluate(() => document.documentElement.hasAttribute("data-pinkie-night")),
    theme === "dark",
    "html[data-pinkie-night] must match the theme",
  );

  // Rail button opens the native chat card as a desk pane and focuses its composer.
  await button.click();
  await page.waitForFunction(cardShown, undefined, { timeout: 15_000 });
  await page.mouse.move(0, 0);
  const card = await page.evaluate(() => {
    const el = document.getElementById("pinkie-desk-chat");
    const rect = el.getBoundingClientRect();
    // The deskchat pane host is the section.view the conversation mounts into.
    const host = el.closest(".pk-chat-page");
    const hostRect = host?.getBoundingClientRect();
    // The card fills the pane's content box; the pane's padding (deskchat adds padding-top) is not
    // part of it, so compare against the content box rather than the border box.
    const hostStyle = host ? getComputedStyle(host) : null;
    const px = (v) => Number.parseFloat(v || "0") || 0;
    const hostWidth = hostRect
      ? hostRect.width -
        px(hostStyle.borderLeftWidth) -
        px(hostStyle.borderRightWidth) -
        px(hostStyle.paddingLeft) -
        px(hostStyle.paddingRight)
      : 0;
    const hostHeight = hostRect
      ? hostRect.height -
        px(hostStyle.borderTopWidth) -
        px(hostStyle.borderBottomWidth) -
        px(hostStyle.paddingTop) -
        px(hostStyle.paddingBottom)
      : 0;
    return {
      count: document.querySelectorAll("#pinkie-desk-chat").length,
      side: el.classList.contains("is-side"),
      page: Boolean(host?.closest("#pinkie-study-desk")),
      deskMode: document.documentElement.dataset.pinkieStudyDesk,
      active: document.documentElement.hasAttribute("data-pinkie-desk-chat-active"),
      focused: Boolean(document.activeElement?.closest("#pinkie-desk-chat")),
      width: rect.width,
      height: rect.height,
      hostWidth,
      hostHeight,
      // The pane must be laid out on screen, not scrolled away or clipped off the right edge.
      onScreen: rect.left >= 0 && rect.right <= window.innerWidth + 0.5,
      background: getComputedStyle(el).backgroundColor,
      composer: Boolean(el.querySelector("form.pk-chat-compose textarea")),
    };
  });
  assert.equal(card.count, 1, "exactly one #pinkie-desk-chat");
  // The rail button adds a deskchat card: the conversation mounts its full view in that pane.
  assert.equal(card.deskMode, "desk", "html[data-pinkie-study-desk] switches to desk");
  assert.equal(card.page, true, "chat card lives in the desk's deskchat pane");
  assert.equal(card.side, false, "pane-mounted chat card is not the floating side card");
  assert.equal(card.active, true, "html[data-pinkie-desk-chat-active] while the card is open");
  assert.equal(card.composer, true, "chat card has its composer");
  assert.equal(card.focused, true, "opening the card focuses its composer");
  // The card is a real, laid-out pane: it covers the deskchat pane and that pane has a box.
  // Absolute sizes shrink with the viewport (at 820 the desk splits in two, so each page is
  // only ~194px wide), so assert the card covers its pane rather than a magic pixel floor.
  assert.equal(card.onScreen, true, "deskchat card is fully inside the viewport");
  assert.ok(
    card.hostWidth > 120 && card.hostHeight > 200,
    `deskchat pane has a real box (${card.hostWidth}x${card.hostHeight})`,
  );
  assert.ok(
    card.width >= card.hostWidth * 0.95 && card.height >= card.hostHeight * 0.95,
    `chat card covers its pane (card ${card.width}x${card.height} vs pane ${card.hostWidth}x${card.hostHeight})`,
  );
  // laolao-desk-chat.css is blanked: the card's surface must come from cle-core CSS.
  assert.notEqual(card.background, "rgba(0, 0, 0, 0)", "native CSS paints the chat card");

  // Cmd+J closes it, the rail button reopens it for the captured frame.
  await page.keyboard.press("Meta+KeyJ");
  await page.waitForFunction(cardHidden, undefined, { timeout: 15_000 });
  assert.equal(
    await page.evaluate(() =>
      document.documentElement.hasAttribute("data-pinkie-desk-chat-active"),
    ),
    false,
  );
  await button.click();
  await page.waitForFunction(cardShown, undefined, { timeout: 15_000 });
  await page.mouse.move(0, 0);

  // Shadow DOM stylesheets must not use host-context selectors (keyword built at runtime).
  const banned = [":host", "context"].join("-");
  const hostContext = await page.evaluate((needle) => {
    const sheets = [...document.styleSheets];
    const roots = [...document.querySelectorAll("*")].map((n) => n.shadowRoot).filter(Boolean);
    for (const root of roots) {
      sheets.push(...root.adoptedStyleSheets, ...root.styleSheets);
    }
    return sheets.some((sheet) => {
      try {
        return [...sheet.cssRules].some((r) => r.cssText.includes(needle));
      } catch {
        return false;
      }
    });
  }, banned);
  assert.equal(hostContext, false, "no host-context selectors in Shadow DOM styles");
}

await captureShots({
  name: "n10-study-desk-chat",
  route: "chat",
  scenario,
  // The default sidebar session list is hidden in learning mode; the desk is the landmark.
  ready: "#pinkie-study-desk",
  widths: [1440, 820],
  prepare: stubLegacyInjection,
  setup: openChatCard,
});
