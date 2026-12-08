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

async function assertClassicChrome(page) {
  // Single-pane chat renders the breadcrumb in the dashboard header; the split-view
  // .chat-pane__header elements do not exist on this route.
  await page.evaluate(() => {
    const header = document.querySelector(".dashboard-header__breadcrumb, .dashboard-header");
    if (!header || !(header.textContent ?? "").includes("项目模式")) {
      window.Pinkie?.classicShell?.render?.();
    }
  });
  const breadcrumb = page
    .locator(".dashboard-header__breadcrumb, .dashboard-header")
    .filter({ hasText: "项目模式" })
    .first();
  await breadcrumb.waitFor({ state: "visible", timeout: 15_000 });
  const box = await breadcrumb.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, "header breadcrumb should have a visible box");
  const text = (await breadcrumb.textContent()) ?? "";
  assert.ok(text.includes("项目模式"), `header breadcrumb should mention 项目模式, got: ${text}`);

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

  if ((await collapseToggle.count()) > 0) {
    await collapseToggle.click();
    await page
      .locator(".chat-workspace-rail:not(.chat-workspace-rail--collapsed), .chat-workspace-panel")
      .first()
      .waitFor({ state: "visible", timeout: 5_000 })
      .catch(() => {});
  }

  const box = await rail.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, "workspace rail should be visible");
}

async function openFooterMenu(page) {
  const footerMoreInViewport = () =>
    page.evaluate(() => {
      const el = document.querySelector(".laolao-footer-more");
      if (!el) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right > 0 && rect.width > 0 && rect.height > 0;
    });

  if (!(await footerMoreInViewport())) {
    await page
      .locator('.topbar-nav-toggle, button[aria-label="展开侧边栏"], [data-pinkie-sidebar-toggle]')
      .first()
      .click();
    await page.waitForFunction(
      () => {
        const el = document.querySelector(".laolao-footer-more");
        if (!el) {
          return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.width > 0;
      },
      undefined,
      { timeout: 15_000 },
    );
  }

  await page.locator(".laolao-footer-more").first().click();
  const overflow = page.locator(".laolao-footer-overflow:not([hidden])").first();
  await overflow.waitFor({ state: "visible", timeout: 15_000 });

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
