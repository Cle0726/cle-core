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

// 窄屏下侧栏是 .shell-nav 抽屉，真正的开关是顶栏的 .topbar-nav-toggle，按顺序优先尝试。
// （.first() 按 DOM 顺序取，合在一个选择器里可能先拿到隐藏的旧开关。）
const SIDEBAR_TOGGLES = [
  "button.topbar-nav-toggle",
  'button.sidebar-toggle, button[aria-label*="侧栏"], button[aria-label*="侧边栏"], .laolao-classic-rail__toggle, .chat-workspace-rail__collapse-toggle',
];

// 输入框外壳在 chat-composer.ts 里渲染为 .agent-chat__composer-shell，后面几个是兜底。
const COMPOSER_SELECTORS = [
  ".agent-chat__composer-shell",
  ".chat-composer",
  ".chat-compose",
  ".composer",
  "textarea",
];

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

function isBoxInViewport(box, viewport) {
  return Boolean(
    box &&
    viewport &&
    box.width > 0 &&
    box.height > 0 &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= viewport.width &&
    box.y + box.height <= viewport.height,
  );
}

async function isSidebarOpen(page) {
  const sidebar = page.locator("aside.sidebar").first();
  if (!(await sidebar.isVisible().catch(() => false))) {
    return false;
  }
  // 窄屏抽屉收起时只是 translateX(-100%) 移出画面，宽度仍在，必须同时看横坐标。
  const box = await sidebar.boundingBox().catch(() => null);
  return Boolean(box && box.width > 80 && box.x >= 0 && box.x + box.width > 80);
}

async function findVisibleToggle(page) {
  for (const selector of SIDEBAR_TOGGLES) {
    const toggle = page.locator(selector).first();
    if (await toggle.isVisible().catch(() => false)) {
      return toggle;
    }
  }
  return null;
}

// 返回 true 表示本函数打开了窄屏抽屉，调用方负责收起。
async function ensureSidebarOpen(page) {
  const viewport = page.viewportSize();
  if (!viewport || viewport.width > 820) {
    return false;
  }
  if (await isSidebarOpen(page)) {
    return false;
  }
  const toggle = await findVisibleToggle(page);
  if (!toggle) {
    return false;
  }
  await toggle.click();
  await page
    .waitForFunction(
      () => document.querySelector(".shell-nav")?.getBoundingClientRect().left === 0,
      null,
      { timeout: 3_000 },
    )
    .catch(() => {});
  await page.waitForTimeout(300);
  return isSidebarOpen(page);
}

async function closeSidebarDrawer(page) {
  if (!(await isSidebarOpen(page))) {
    return;
  }
  // 派发到遮罩上，不按 Escape、不按坐标点击，避免误触撤销提示。
  await page
    .locator(".shell-nav-backdrop")
    .first()
    .dispatchEvent("click")
    .catch(() => {});
  const closed = await page
    .waitForFunction(
      () => {
        const nav = document.querySelector(".shell-nav");
        return !nav || nav.getBoundingClientRect().right <= 0;
      },
      null,
      { timeout: 3_000 },
    )
    .then(() => true)
    .catch(() => false);
  if (!closed) {
    const toggle = await findVisibleToggle(page);
    if (toggle) {
      await toggle.click();
    }
  }
  await page.waitForTimeout(300);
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

  const openedDrawer = await ensureSidebarOpen(page);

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
  const archiveBox = revealed ? await archiveButton.boundingBox().catch(() => null) : null;
  if (isBoxInViewport(archiveBox, page.viewportSize())) {
    await archiveButton.click();
  } else {
    // 悬停没展开操作区，或按钮仍在画面外（窄屏抽屉）时，退回到直接派发点击。
    await archiveButton.dispatchEvent("click");
  }

  const undoToast = page.locator(".pinkie-archive-undo").first();
  await undoToast.waitFor({ state: "visible", timeout: 10_000 });

  // 窄屏抽屉和遮罩会压住底部居中的撤销提示，归档完成后收起，截图只留提示本身。
  if (openedDrawer) {
    await closeSidebarDrawer(page);
    await undoToast.waitFor({ state: "visible", timeout: 5_000 });
  }

  const toastBox = await undoToast.boundingBox();
  assert.ok(
    isBoxInViewport(toastBox, page.viewportSize()),
    `undo toast should be fully inside the viewport, got ${JSON.stringify(toastBox)}`,
  );
  const obstruction = await undoToast.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    for (const x of [rect.left + 2, rect.left + rect.width / 2, rect.right - 2]) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !element.contains(hit)) {
        return hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : "nothing";
      }
    }
    return null;
  });
  assert.equal(obstruction, null, "undo toast should not be covered by another element");

  // win-coord #7517941287：撤销提示不能压住输入框和底部 Metre/模型行。
  const geometry = await undoToast.evaluate((element, selectors) => {
    const toast = element.getBoundingClientRect();
    for (const selector of selectors) {
      for (const candidate of document.querySelectorAll(selector)) {
        const rect = candidate.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && rect.top < window.innerHeight) {
          return { toastBottom: toast.bottom, composerTop: rect.top, selector };
        }
      }
    }
    return { toastBottom: toast.bottom, viewportHeight: window.innerHeight, selector: null };
  }, COMPOSER_SELECTORS);
  if (geometry.selector) {
    assert.ok(
      geometry.toastBottom <= geometry.composerTop,
      `undo toast should sit above the composer (${geometry.selector}), got ${JSON.stringify(geometry)}`,
    );
  } else {
    assert.ok(
      geometry.viewportHeight - geometry.toastBottom >= 120,
      `undo toast should leave >=120px for the composer and footer, got ${JSON.stringify(geometry)}`,
    );
  }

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
