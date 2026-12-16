// K6: Metre sidebar session-list decoration (status dot / unread / relative
// time / hover actions, one flat date group) -- the already-migrated
// lib/metre-list/metre-list.ts (#223), now installed through the N21 registry via
// metre-list-boot.ts under the legacy window.PinkieMetreList bridge that
// laolao-session-list.js calls after every Metre redraw.
//
// Metre mode, 1440 and 820, day / night. Four Metre sessions: running,
// waiting, error, and an unread idle one, with updatedAt spread over
// 刚刚 / N 分钟前 / HH:MM / 昨天. At 820 the shell starts with the sidebar
// collapsed, so setup opens the drawer and fails unless all four rows are
// visible (run 47990210721 shot 820 with no list at all).
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-list.js
// is answered with an empty 200 (the injection has no stylesheet of its own;
// its pk-ml-* rules live in laolao-metre-skin.css, which stays). The script
// fails unless the file was requested and blocked, and unless
// window.PinkieMetreList is the cle-core bridge (installed non-configurable
// by defineProperty; the legacy injection assigns a plain property).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const min = 60_000;
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-list.js"];
const BLOCKED_RE = /\/laolao-metre-list\.js(?:\?|$)/;
// Every row must be on screen in every shot (at 820 via the sidebar drawer).
const ROW_TITLES = ["重连退避加抖动", "审 #479 会话导出", "macOS CI 排查", "补 UPSTREAM.md"];

const base = {
  agentId: "metre",
  kind: "direct",
  model: "gpt-5.5",
  modelProvider: "openai",
};
const sessions = [
  {
    ...base,
    key: sessionKey,
    label: "重连退避加抖动",
    displayName: "重连退避加抖动",
    lastMessagePreview: "正在跑单测…",
    hasActiveRun: true,
    status: "running",
    updatedAt: now - 20_000,
  },
  {
    ...base,
    key: "agent:metre:dashboard:review-479",
    label: "审 #479 会话导出",
    displayName: "审 #479 会话导出",
    lastMessagePreview: "要不要把导出格式改成 JSONL？",
    hasActiveRun: false,
    updatedAt: now - 3 * min,
  },
  {
    ...base,
    key: "agent:metre:dashboard:ci-macos",
    label: "macOS CI 排查",
    displayName: "macOS CI 排查",
    lastMessagePreview: "签名步骤超时。",
    hasActiveRun: false,
    status: "error",
    phase: "error",
    updatedAt: now - 47 * min,
  },
  {
    ...base,
    key: "agent:metre:dashboard:docs",
    label: "补 UPSTREAM.md",
    displayName: "补 UPSTREAM.md",
    lastMessagePreview: "已经补完三条上游修复。",
    hasActiveRun: false,
    unread: true,
    updatedAt: now - 26 * 60 * min,
  },
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "重连退避加上抖动，顺手补单测。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "抖动已经加在上限之前，正在跑单测。" }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    // laolao-session-list.js sets every row's phase from lineage.states on each
    // load (a phase on the row itself is overwritten), so waiting / error live here.
    "pinkie.session.lineage": {
      children: {},
      states: {
        "agent:metre:dashboard:review-479": { phase: "waiting" },
        "agent:metre:dashboard:ci-macos": { phase: "error" },
      },
      away: {},
    },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.fs.status": {
      root: "/mock/cle-core",
      workspaceRoot: "/mock/workspace",
      name: "cle-core",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    "sessions.list": {
      count: sessions.length,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions,
    },
  },
};

// "Visible" in Playwright still includes a drawer translated outside the viewport.
async function onscreenIndex(rows) {
  return rows.evaluateAll((nodes) =>
    nodes.findIndex((node) => {
      const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
      return (
        node.checkVisibility() &&
        width > 0 &&
        height > 0 &&
        left >= 0 &&
        right <= innerWidth &&
        top >= 0 &&
        bottom <= innerHeight
      );
    }),
  );
}

async function waitForOnscreenRow(rows, title) {
  const deadline = Date.now() + 10_000;
  do {
    const index = await onscreenIndex(rows);
    if (index >= 0) {
      return rows.nth(index);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 75);
    });
  } while (Date.now() < deadline);
  throw new Error(
    `sidebar row "${title}" outside viewport (${await rows.count()} matching copies)`,
  );
}

await captureShots({
  name: "k6-metre-list",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      blocked.add(new URL(route.request().url()).pathname.split("/").pop());
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode decorate() is called in).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.reload();
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page
      .getByText("抖动已经加在上限之前，正在跑单测。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    // attached, not visible: at 820 the sidebar may be collapsed, which is the
    // shell's own behaviour; the decoration is still on the rows.
    for (const state of ["running", "waiting", "error"]) {
      await page
        .locator(`.session-row-host > .pk-ml-dot[data-state="${state}"]`)
        .first()
        .waitFor({ state: "attached", timeout: 30_000 });
    }
    await page
      .locator(".session-row-host.pk-ml-unread")
      .first()
      .waitFor({ state: "attached", timeout: 30_000 });
    await page
      .locator(".session-row-aside > .pinkie-session-time")
      .filter({ hasText: "3 分钟前" })
      .first()
      .waitFor({ state: "attached", timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(() => {
      const desc = Object.getOwnPropertyDescriptor(globalThis, "PinkieMetreList");
      return Boolean(desc && desc.configurable === false && desc.writable === false);
    });
    if (!native) {
      throw new Error("window.PinkieMetreList is not the cle-core bridge");
    }

    // The reload brings the splash back and captureShots only waits for it
    // after setup; until it leaves it covers the page and eats clicks / hover.
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });

    // At 820 the shell starts with the sidebar collapsed, which would shoot an
    // empty sidebar for a PR about that list (run 47990210721). Open the
    // drawer with the topbar toggle, as a user would, and require every row.
    const activeRows = page.locator(
      `aside.sidebar .session-row-host[data-session-key="${sessionKey}"]`,
    );
    const drawer = page.locator(".shell.shell--nav-drawer-open");
    if (
      page.viewportSize().width <= 1100 &&
      (await onscreenIndex(activeRows)) < 0 &&
      !(await drawer.count())
    ) {
      await page.locator(".topbar-nav-toggle:visible").first().click();
      await drawer.waitFor({ state: "attached", timeout: 10_000 });
    }
    for (const title of ROW_TITLES) {
      await waitForOnscreenRow(
        page.locator("aside.sidebar .session-row-host").filter({ hasText: title }),
        title,
      );
    }
    // Hover the actual, on-screen copy rather than a translated duplicate.
    const row = await waitForOnscreenRow(activeRows, sessionKey);
    await row.hover();
    // The center is the truncated session link; its tooltip covers the next
    // row on desktop. Rest the real pointer on the row's noninteractive inset
    // instead so the hover actions remain visible alongside all four titles.
    const inset = await row.evaluate((host) => {
      const r = host.getBoundingClientRect();
      for (const y of [r.top + 2, r.bottom - 2, r.top + r.height / 2]) {
        for (let x = r.left + 2; x < r.right - 1; x += 2) {
          const el = document.elementFromPoint(x, y);
          if (el && host.contains(el) && !el.closest("[data-pinkie-tooltip], [title]")) {
            return { x, y };
          }
        }
      }
      return null;
    });
    if (!inset) {
      throw new Error("No non-tooltip hover target in the on-screen session row");
    }
    await page.mouse.move(inset.x, inset.y);
    await page.locator(".pinkie-sidebar-tooltip").waitFor({ state: "hidden", timeout: 3000 });
    if (!(await row.evaluate((host) => host.matches(":hover")))) {
      throw new Error("Sidebar row lost its hover state");
    }
    await row.locator("button.pk-ml-act:visible").first().waitFor({ state: "visible" });
  },
});
