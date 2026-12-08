import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-classic-shell] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const userMessage = "帮我整理一下本周设计评审要过的主要接口改动。";
const assistantReply =
  "已整理 3 项核心接口变更：权限档位对齐、会话标题持久化、以及窄屏抽屉收起动效。右侧工作轨可随时展开核对附件与历史。";
const sessionLabel = "本周设计评审";

// Native classic-shell-boot yields while script[src*="/laolao-classic-shell.js"] is in the
// document, so the tag is stripped from the HTML itself; counting strips proves it was there.
const LEGACY_SCRIPT_TAG = /<script\b[^>]*laolao-classic-shell\.js[^>]*>\s*<\/script>/gi;
let legacyStripped = 0;

const scenario = {
  sessionKey: "agent:project:cs-shot",
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: userMessage }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantReply }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: now - 30_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      sessions: [
        {
          key: "agent:project:cs-shot",
          agentId: "project",
          kind: "direct",
          label: sessionLabel,
          displayName: sessionLabel,
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
          lastMessagePreview: "已整理 3 项核心接口变更",
        },
      ],
    },
  },
};

// classic-shell-boot (like the legacy laolao-classic-shell.js) renders .laolao-classic-breadcrumb
// only into split-view hosts: .chat-pane__header-leading, .topbar-breadcrumbs, or a
// .chat-pane__header without a leading slot. Single-pane chat has none of those; there the mode
// switcher stamps data-laolao-mode-label on .dashboard-header__breadcrumb-link and skin-theme.css
// paints it through ::after (the link's own text is the brand at font-size 0). Pseudo-element
// content is not in textContent, so the single-pane header is matched by that attribute.
const MODE_LABEL = "项目模式";
const CLASSIC_MODE_SELECTOR = ".laolao-classic-breadcrumb__mode";
const HEADER_MODE_SELECTOR = `.dashboard-header__breadcrumb-link[data-laolao-mode-label="${MODE_LABEL}"]`;
const SPLIT_HEADER_SELECTOR = ".chat-pane__header-leading, .chat-pane__header, .topbar-breadcrumbs";
// Mirrors CLASSIC_SHELL_MODES[].composerHint and DEFAULT_COMPOSER_HINT in ui/src/lib/classic-shell.
const COMPOSER_HINTS = {
  chat: "和碧琪聊点什么吧～",
  project: "这次要碧琪做什么？",
  thinking: "有什么想法，说给碧琪听听",
  learning: "今天想学点什么？",
  unrestricted: "想说什么都可以～",
  metre: "要做什么？",
};
const DEFAULT_COMPOSER_HINT = "给碧琪发消息";
const COMPOSER_SELECTOR = ".agent-chat__composer-shell textarea, .agent-chat__input textarea";
// getBoundingClientRect can put an edge a fraction of a pixel outside the viewport.
const VIEWPORT_TOLERANCE = 1;

async function inViewport(page, locator) {
  const box = await locator.boundingBox({ timeout: 1_000 }).catch(() => null);
  if (!box || box.width <= 0 || box.height <= 0) {
    return false;
  }
  const viewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  return (
    box.x >= -VIEWPORT_TOLERANCE &&
    box.y >= -VIEWPORT_TOLERANCE &&
    box.x + box.width <= viewport.width + VIEWPORT_TOLERANCE &&
    box.y + box.height <= viewport.height + VIEWPORT_TOLERANCE
  );
}

async function settlesInViewport(page, locator, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (!(await inViewport(page, locator))) {
    if (Date.now() >= deadline) {
      return false;
    }
    await page.waitForTimeout(100);
  }
  return true;
}

async function assertSettlesInViewport(page, locator, label, timeout = 15_000) {
  if (!(await settlesInViewport(page, locator, timeout))) {
    const box = await locator.boundingBox({ timeout: 1_000 }).catch(() => null);
    assert.fail(`${label} should sit inside the viewport, last box: ${JSON.stringify(box)}`);
  }
}

async function clickInViewport(page, locator, label) {
  await locator.waitFor({ state: "visible", timeout: 15_000 });
  await assertSettlesInViewport(page, locator, label);
  await locator.click();
}

async function assertClassicChrome(page) {
  await page.evaluate(
    ({ selector, label }) => {
      const mode = document.querySelector(selector);
      if (!(mode?.textContent ?? "").includes(label)) {
        window.Pinkie?.classicShell?.render?.();
      }
    },
    { selector: CLASSIC_MODE_SELECTOR, label: MODE_LABEL },
  );
  const modeHeader = page
    .locator(CLASSIC_MODE_SELECTOR)
    .filter({ hasText: MODE_LABEL })
    .or(page.locator(HEADER_MODE_SELECTOR))
    .filter({ visible: true })
    .first();
  await modeHeader.waitFor({ state: "visible", timeout: 15_000 });
  await assertSettlesInViewport(page, modeHeader, "mode header");
  // The single-pane link paints the mode via ::after, so read what is actually rendered.
  const shownLabel = await modeHeader.evaluate(
    (node, classic) =>
      node.matches(classic)
        ? (node.textContent ?? "").trim()
        : getComputedStyle(node, "::after").content.replace(/^"|"$/g, ""),
    CLASSIC_MODE_SELECTOR,
  );
  assert.equal(shownLabel, MODE_LABEL, `mode header should show ${MODE_LABEL}, got: ${shownLabel}`);

  // Split view mounts the classic breadcrumb into its own header; there it must name the mode.
  if ((await page.locator(SPLIT_HEADER_SELECTOR).count()) > 0) {
    const mode = page.locator(CLASSIC_MODE_SELECTOR).first();
    await mode.waitFor({ state: "attached", timeout: 15_000 });
    const text = ((await mode.textContent()) ?? "").trim();
    assert.equal(text, MODE_LABEL, `classic breadcrumb should show ${MODE_LABEL}, got: ${text}`);
  }

  const footerMore = page.locator(".laolao-footer-more").first();
  await footerMore.waitFor({ state: "attached", timeout: 15_000 });
  assert.ok(
    (await page.locator(".laolao-footer-more").count()) > 0,
    ".laolao-footer-more should be attached",
  );

  // ensureComposerBrand keys the hint off html[data-laolao-mode], not activeMode().
  const composer = await page
    .waitForFunction(
      ({ selector, hints, fallback }) => {
        const attr = document.documentElement.getAttribute("data-laolao-mode");
        const expected = Object.hasOwn(hints, attr ?? "") ? hints[attr] : fallback;
        const inputs = [...document.querySelectorAll(selector)];
        const placeholders = inputs.map((input) => input.getAttribute("placeholder"));
        if (inputs.length > 0 && placeholders.every((value) => value === expected)) {
          return { attr, expected, placeholders };
        }
        window.Pinkie?.classicShell?.render?.();
        return false;
      },
      { selector: COMPOSER_SELECTOR, hints: COMPOSER_HINTS, fallback: DEFAULT_COMPOSER_HINT },
      { timeout: 15_000, polling: 250 },
    )
    .then((handle) => handle.jsonValue())
    .catch(() => null);
  if (!composer) {
    const actual = await page.evaluate(
      (selector) => ({
        attr: document.documentElement.getAttribute("data-laolao-mode"),
        placeholders: [...document.querySelectorAll(selector)].map((input) =>
          input.getAttribute("placeholder"),
        ),
      }),
      COMPOSER_SELECTOR,
    );
    assert.fail(
      `composer placeholder should carry the classic hint, got: ${JSON.stringify(actual)}`,
    );
  }
  if (composer.attr === "project") {
    assert.equal(composer.expected, COMPOSER_HINTS.project);
  }

  // The sidebar 新会话 label needs .sidebar-session-toolbar, which not every sidebar mode renders;
  // the footer identity card is the other native mount, so require at least one of the two.
  const brandMounted = await page
    .waitForFunction(
      () => {
        const label = document.querySelector(".sidebar-new-session .laolao-classic-new-label");
        const card = document.querySelector(".sidebar-shell__footer .sidebar-identity-card");
        return (
          label?.textContent?.trim() === "新会话" || card?.getAttribute("aria-label") === "碧琪设置"
        );
      },
      undefined,
      { timeout: 15_000, polling: 250 },
    )
    .then(() => true)
    .catch(() => false);
  assert.ok(
    brandMounted,
    "classic shell should mount the 新会话 label or the 碧琪设置 footer identity card",
  );
}

async function expandWorkspaceRail(page) {
  const rail = page.locator(".chat-workspace-rail").first();
  await rail.waitFor({ state: "visible", timeout: 15_000 });

  // Only ever click the workspace rail's own collapse toggle. The fallback rail
  // ([data-laolao-fallback-rail="1"]) has .laolao-classic-rail__toggle, which toggles
  // the left sidebar instead, so it must never be clicked; without a collapse toggle
  // the fallback rail is simply left visible as-is.
  const collapseToggle = page
    .locator(
      'button.chat-workspace-rail__collapse-toggle[aria-expanded="false"], .chat-workspace-rail--collapsed button.chat-workspace-rail__collapse-toggle',
    )
    .first();

  // At narrow widths the toggle can sit outside the viewport; clicking it there would make
  // Playwright scroll the page, so only click once it has settled on screen.
  if (
    (await collapseToggle.count()) > 0 &&
    (await settlesInViewport(page, collapseToggle, 5_000))
  ) {
    await collapseToggle.click();
    await page
      .locator(".chat-workspace-rail:not(.chat-workspace-rail--collapsed), .chat-workspace-panel")
      .first()
      .waitFor({ state: "visible", timeout: 5_000 })
      .catch(() => {});
  }

  const box = await rail.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, "workspace rail should be visible");
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  assert.ok(
    box.x < viewportWidth && box.x + box.width > 0,
    `workspace rail should be on screen, got: ${JSON.stringify(box)}`,
  );
}

async function openFooterMenu(page) {
  const footerMore = page.locator(".laolao-footer-more").first();

  // At 820px the sidebar is an off-canvas drawer, so the footer button starts off screen.
  if (!(await inViewport(page, footerMore))) {
    const drawerToggle = page
      .locator('.topbar-nav-toggle, button[aria-label="展开侧边栏"], [data-pinkie-sidebar-toggle]')
      .filter({ visible: true })
      .first();
    await clickInViewport(page, drawerToggle, "sidebar drawer toggle");
  }

  await clickInViewport(page, footerMore, ".laolao-footer-more");
  const overflow = page.locator(".laolao-footer-overflow:not([hidden])").first();
  await overflow.waitFor({ state: "visible", timeout: 15_000 });
  await assertSettlesInViewport(page, overflow, "footer overflow menu");

  const itemCount = await overflow.locator(".laolao-footer-overflow__item").count();
  assert.ok(itemCount >= 2, `footer overflow menu should list >= 2 items, got ${itemCount}`);
  const box = await overflow.boundingBox();
  assert.ok(
    box && box.width > 80 && box.height > 40,
    "footer overflow menu should be open with a visible box",
  );
}

await captureShots({
  name: "k6-classic-shell",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    // Reset per run so every viewport/theme verifies a fresh strip.
    legacyStripped = 0;
    // Strip the legacy <script> tag from the HTML document so the native boot does not yield.
    // Registered after the mock gateway, so non-document requests fall back to its routes.
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const html = await response.text();
      const stripped = html.replace(LEGACY_SCRIPT_TAG, () => {
        legacyStripped += 1;
        return "";
      });
      return route.fulfill({ response, body: stripped });
    });
    // Belt and braces: should anything still request the legacy file, serve it empty.
    await page.route(/\/laolao-classic-shell\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
  },
  async setup({ page }) {
    await page.getByText(assistantReply).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 30_000 })
      .catch(() => {});

    assert.ok(
      legacyStripped >= 1,
      "legacy laolao-classic-shell.js <script> must be stripped from the HTML document",
    );
    const legacyTags = await page.locator('script[src*="/laolao-classic-shell.js"]').count();
    assert.equal(legacyTags, 0, "no legacy laolao-classic-shell.js <script> may remain");

    const info = await page.evaluate(() => {
      const shell = window.Pinkie?.classicShell;
      return {
        exists: Boolean(shell),
        frozen: shell ? Object.isFrozen(shell) : false,
        hasRender: typeof shell?.render === "function",
        hasActiveMode: typeof shell?.activeMode === "function",
        hasCloseFooterMenu: typeof shell?.closeFooterMenu === "function",
        flag: document.documentElement.dataset.laolaoClassicShell ?? null,
        mode: typeof shell?.activeMode === "function" ? shell.activeMode() : null,
      };
    });

    assert.equal(info.exists, true, "window.Pinkie.classicShell should exist");
    assert.equal(info.frozen, true, "window.Pinkie.classicShell should be frozen");
    assert.equal(info.hasRender, true, "classicShell.render should be a function");
    assert.equal(info.hasActiveMode, true, "classicShell.activeMode should be a function");
    assert.equal(
      info.hasCloseFooterMenu,
      true,
      "classicShell.closeFooterMenu should be a function",
    );
    assert.equal(info.flag, "1", "documentElement data-laolao-classic-shell should be 1");
    assert.equal(typeof info.mode, "string", "classicShell.activeMode() should return a string");
    assert.ok(info.mode.length > 0, "classicShell.activeMode() should be non-empty");

    await assertClassicChrome(page);
    await expandWorkspaceRail(page);
    // Open the footer menu last so no later click dismisses it before the screenshot.
    await openFooterMenu(page);
  },
});
