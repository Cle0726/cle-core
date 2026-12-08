import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-metre-undo] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const BLOCKED_CSS = /\/laolao-metre-undo\.css(?:\?|$)/;
const BLOCKED_CSS_RESPONSE = { status: 200, contentType: "text/css", body: "" };

const CURRENT_KEY = "agent:metre:undo:current";
const TARGET_KEY = "agent:metre:undo:target";
const USER_TEXT = "请帮我核对本季度的预算差异。";
const ASSISTANT_TEXT = "已整理本季度预算差异表，关键变动项已标注完毕。";

const PINKIE_DAY_BG = "rgb(255, 250, 251)";
const PINKIE_NIGHT_BG = "rgb(43, 32, 41)";

const SIDEBAR_TOGGLE =
  'button.sidebar-toggle, button[aria-label*="侧栏"], button[aria-label*="侧边栏"], .laolao-classic-rail__toggle, .chat-workspace-rail__collapse-toggle';

const now = Date.now();

const currentSession = {
  key: CURRENT_KEY,
  label: "季度财务复盘",
  displayName: "季度财务复盘",
  model: "gpt-5.5",
  modelProvider: "openai",
  agentId: "metre",
  kind: "direct",
  updatedAt: now,
  lastMessagePreview: "已整理本季度预算差异表",
};

const targetSession = {
  key: TARGET_KEY,
  label: "旧版会议纪要",
  displayName: "旧版会议纪要",
  model: "gpt-5.5",
  modelProvider: "openai",
  agentId: "metre",
  kind: "direct",
  updatedAt: now - 120_000,
  lastMessagePreview: "已整理旧版会议纪要与行动项",
};

const historyMessages = [
  {
    role: "user",
    content: [{ type: "text", text: USER_TEXT }],
    timestamp: now - 60_000,
  },
  {
    role: "assistant",
    content: [{ type: "text", text: ASSISTANT_TEXT }],
    model: "gpt-5.5",
    provider: "openai",
    timestamp: now - 30_000,
  },
];

const methodResponses = {
  "skills.status": {
    workspaceDir: "/mock/workspace",
    managedSkillsDir: "/mock/skills",
    skills: [],
  },
  "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
  "pinkie.session.lineage": { children: {}, states: {}, away: {} },
  "pinkie.session.title.metadata": {
    rows: { [CURRENT_KEY]: { hasMessages: true }, [TARGET_KEY]: { hasMessages: true } },
  },
  "sessions.patch": { ok: true },
  "sessions.list": { sessions: [currentSession, targetSession] },
};

async function prepare({ page }) {
  await page.route(BLOCKED_CSS, (route) => route.fulfill(BLOCKED_CSS_RESPONSE));
}

async function isSidebarOpen(page) {
  const sidebar = page.locator("aside.sidebar").first();
  if (!(await sidebar.isVisible().catch(() => false))) {
    return false;
  }
  const box = await sidebar.boundingBox().catch(() => null);
  return Boolean(box && box.width > 80);
}

async function ensureSidebarOpen(page) {
  const viewport = page.viewportSize();
  if (!viewport || viewport.width > 820) {
    return;
  }
  if (await isSidebarOpen(page)) {
    return;
  }
  const toggle = page.locator(SIDEBAR_TOGGLE).first();
  if (await toggle.isVisible().catch(() => false)) {
    await toggle.click();
    await page.waitForTimeout(300);
  }
}

async function setup({ page }) {
  // lib.mjs 自己的 initScript 会先写入 project 模式，这里覆盖后再 reload。
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
    const applyMode = () => {
      document.documentElement?.setAttribute("data-laolao-mode", "metre");
    };
    applyMode();
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        applyMode();
      }
    });
  });

  await page.reload();

  await page
    .locator('html[data-laolao-mode="metre"]')
    .waitFor({ state: "attached", timeout: 30_000 });
  await page.getByText(ASSISTANT_TEXT).first().waitFor({ state: "visible", timeout: 30_000 });
  await page
    .locator("#laolao-splash")
    .waitFor({ state: "hidden", timeout: 15_000 })
    .catch(() => {});

  await ensureSidebarOpen(page);

  // 只命中 laolao-session-list / laolao-metre-list 装饰过、真正带归档按钮的行，
  // 避开 Lit 原生侧栏里隐藏的同 key 行。
  const archiveButton = page
    .locator(
      `.laolao-group__list .session-row-host[data-session-key="${TARGET_KEY}"] button.pk-ml-act[aria-label="归档"], .session-row-host[data-session-key="${TARGET_KEY}"] button.pk-ml-act[aria-label="归档"]`,
    )
    .first();
  await archiveButton.waitFor({ state: "attached", timeout: 15_000 });

  const targetRow = archiveButton.locator(
    "xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' session-row-host ')][1]",
  );
  await targetRow.scrollIntoViewIfNeeded().catch(() => {});
  await targetRow.hover().catch(() => {});

  const revealed = await archiveButton
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (revealed) {
    await archiveButton.click();
  } else {
    // 窄屏下悬停无法展开 .laolao-row-actions 时才退回到直接派发点击。
    await archiveButton.dispatchEvent("click");
  }

  await page.locator(".pinkie-archive-undo").first().waitFor({ state: "visible", timeout: 10_000 });

  const styles = await page.evaluate(() => {
    const toast = document.querySelector(".pinkie-archive-undo");
    const button = toast?.querySelector("button");
    if (!toast || !button) {
      return null;
    }
    const toastStyle = getComputedStyle(toast);
    const buttonStyle = getComputedStyle(button);
    return {
      borderRadius: toastStyle.borderRadius,
      borderTopWidth: toastStyle.borderTopWidth,
      borderTopStyle: toastStyle.borderTopStyle,
      backgroundColor: toastStyle.backgroundColor,
      buttonBorderRadius: buttonStyle.borderRadius,
    };
  });

  assert.ok(styles, "expected .pinkie-archive-undo toast with an undo button");
  assert.equal(styles.borderRadius, "6px", "toast radius should come from native metre-undo.css");
  assert.equal(styles.borderTopWidth, "1px");
  assert.equal(styles.borderTopStyle, "solid");
  assert.equal(styles.buttonBorderRadius, "4px");
  assert.notEqual(
    styles.backgroundColor,
    PINKIE_DAY_BG,
    "toast should not use Pinkie day background",
  );
  assert.notEqual(
    styles.backgroundColor,
    PINKIE_NIGHT_BG,
    "toast should not use Pinkie night background",
  );
}

const scenario = {
  sessionKey: CURRENT_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages,
  methodResponses,
};

await captureShots({
  name: "k6-metre-undo",
  route: "chat",
  scenario,
  widths: [1440, 820],
  prepare,
  setup,
});
