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

let legacyBlocked = 0;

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

// classic-shell-boot renders .laolao-classic-breadcrumb into .chat-pane__header-leading and
// .topbar-breadcrumbs, or straight into a .chat-pane__header without a leading slot. The chat
// page renders .chat-pane__header in single-pane layout too; dashboard-header never shows the mode.
const BREADCRUMB_SELECTOR =
  ".laolao-classic-breadcrumb, .topbar-breadcrumbs, .chat-pane__header-leading";
const MODE_LABEL = "项目模式";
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
  await page.evaluate((label) => {
    const mode = document.querySelector(".laolao-classic-breadcrumb__mode");
    if (!(mode?.textContent ?? "").includes(label)) {
      window.Pinkie?.classicShell?.render?.();
    }
  }, MODE_LABEL);
  const breadcrumb = page
    .locator(BREADCRUMB_SELECTOR)
    .filter({ hasText: MODE_LABEL, visible: true })
    .first();
  await breadcrumb.waitFor({ state: "visible", timeout: 15_000 });
  const mode = breadcrumb.locator(".laolao-classic-breadcrumb__mode").first();
  await mode.waitFor({ state: "visible", timeout: 15_000 });
  await assertSettlesInViewport(page, mode, "classic breadcrumb mode label");
  const text = ((await mode.textContent()) ?? "").trim();
  assert.equal(text, MODE_LABEL, `classic breadcrumb should show ${MODE_LABEL}, got: ${text}`);

  const footerMore = page.locator(".laolao-footer-more").first();
  await footerMore.waitFor({ state: "attached", timeout: 15_000 });
  assert.ok(
    (await page.locator(".laolao-footer-more").count()) > 0,
    ".laolao-footer-more should be attached",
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
    // Reset per run so every viewport/theme verifies fresh interception.
    legacyBlocked = 0;
    // Block the legacy injected shell before the first load so only the native boot runs.
    await page.route(/\/laolao-classic-shell\.js(?:\?|$)/, (route) => {
      legacyBlocked += 1;
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
  },
  async setup({ page }) {
    await page.getByText(assistantReply).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 30_000 })
      .catch(() => {});

    assert.ok(legacyBlocked >= 1, "legacy laolao-classic-shell.js must be intercepted");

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
