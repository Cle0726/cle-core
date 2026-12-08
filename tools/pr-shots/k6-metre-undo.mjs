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

async function setup({ page }) {
  await page.route(BLOCKED_CSS, (route) => route.fulfill(BLOCKED_CSS_RESPONSE));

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

  const targetRow = page.locator(`.session-row-host[data-session-key="${TARGET_KEY}"]`).first();
  await targetRow.waitFor({ state: "attached", timeout: 15_000 });

  const archiveButton = targetRow
    .locator('button[aria-label="归档"], button[title="归档"]')
    .first();
  await archiveButton.waitFor({ state: "attached", timeout: 15_000 });
  await archiveButton.dispatchEvent("click");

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
  setup,
});
