// K6: Metre「后台任务」page and its workbench tab button
// (ported from laolao-metre-tasks.js, now installed from main.ts via metre-tasks-boot.ts).
//
// Pinkie mode only: the page lives in the skin's workbench (window.__pinkieWorkbench),
// which bare mode does not have yet.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-metre-tasks.js
//   laolao-metre-tasks.css
// both answered with an empty 200, so the shot shows only what the native code
// draws (with the legacy script present the native boot stands down and the
// page would be the old injection's). captureShots runs `setup` after the first
// navigation, so the route is installed there and the page reloaded.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-tasks\.(?:js|css)(?:\?|$)/;

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";

const workStatus = {
  sessionKey,
  background: [
    { id: 7, state: "running", command: "pnpm test -- ui/src/lib", startedAt: now - 125_000 },
    {
      id: 6,
      state: "exited",
      command: "git fetch gh",
      woke: true,
      startedAt: now - 600_000,
      endedAt: now - 590_000,
    },
  ],
  reasoning: {
    jobs: [
      {
        id: "j1",
        state: "done",
        label: "独立解答",
        model: "openai/gpt-5.5",
        summary: "重连退避的上限要不要随抖动放宽",
        startedAt: now - 420_000,
        endedAt: now - 300_000,
        hasOutput: true,
      },
    ],
  },
  tier: {
    children: [
      {
        id: "c1",
        state: "failed",
        roleLabel: "审查",
        model: "openai/gpt-5.5",
        summary: "检查登录页的暗色对比度",
        startedAt: now - 900_000,
        endedAt: now - 840_000,
        hasOutput: true,
      },
    ],
  },
};
// rows() draws one .pk-mtask__row per background command, reasoning job and tier child.
const EXPECTED_ROWS =
  workStatus.background.length + workStatus.reasoning.jobs.length + workStatus.tier.children.length;

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把测试放到后台跑。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "测试已经在后台跑了。" }],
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
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.work.status": workStatus,
    "pinkie.work.detail": { found: true, output: "上限保持 30 秒，抖动只加在下限上。" },
    // The workbench's switchSession reads these when it opens. The mock gateway
    // answers unknown methods with {}, which leaves state.root undefined and the
    // tree without entries; give it an unbound, empty workspace instead.
    "pinkie.fs.status": { root: "/mock/workspace", agentId: "metre", bound: false },
    "pinkie.fs.list": { entries: [] },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "后台测试",
          displayName: "后台测试",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "测试已经在后台跑了。",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-tasks",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    // Page errors go into the failure message below, so a red run says why.
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error?.message ?? error)));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        pageErrors.push(msg.text());
      }
    });
    await page.route(BLOCKED, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the tab button shows in).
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
      .getByText("测试已经在后台跑了。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });
    const reopen = page.locator(".pk-wb-reopen");
    await reopen.waitFor({ timeout: 30_000 });
    await reopen.click();
    const entry = page.locator(".pk-mtask__entry");
    await entry.waitFor({ timeout: 30_000 });
    // Opening the workbench starts its async switchSession; when that settles it
    // can close every tab (closeAllTabs) or redraw the welcome screen, wiping a
    // page opened a moment earlier. Click again until the page stays up.
    // Wait for every mocked row (EXPECTED_ROWS), not a fixed index.
    const rowCount = () =>
      page
        .locator(".pk-mtask__row")
        .evaluateAll((list) => list.filter((n) => n.getClientRects().length > 0).length);
    for (let attempt = 1; ; attempt++) {
      await entry.click();
      const shown = await page
        .waitForFunction(
          (n) => document.querySelectorAll(".pk-mtask__row").length >= n,
          EXPECTED_ROWS,
          { timeout: 5_000 },
        )
        .then(() => page.waitForTimeout(500))
        .then(async () => (await rowCount()) >= EXPECTED_ROWS)
        .catch(() => false);
      if (shown) {
        break;
      }
      if (attempt >= 6) {
        const snapshot = await page.evaluate(() => {
          const wb = window["__pinkieWorkbench"]?.state;
          const tasks = window.Pinkie?.metreTasks?.state;
          return {
            mode: document.documentElement.getAttribute("data-laolao-mode"),
            entries: document.querySelectorAll(".pk-mtask__entry").length,
            pages: document.querySelectorAll(".pk-mtask").length,
            workbench: wb
              ? {
                  key: wb.key,
                  root: wb.root,
                  active: wb.active,
                  visible: wb.visible,
                  tabs: (wb.tabs || []).map((t) => t.path),
                }
              : null,
            tasks: tasks
              ? {
                  busy: tasks.busy,
                  error: tasks.error,
                  dataKey: tasks.data?.sessionKey ?? null,
                }
              : null,
          };
        });
        throw new Error(
          `后台任务 page did not stay open with ${EXPECTED_ROWS} rows after 6 clicks (saw ${await rowCount()}); ` +
            `state ${JSON.stringify(snapshot)}; page errors ${JSON.stringify(pageErrors.slice(-8))}`,
        );
      }
    }
    // The running count on the tab button comes from the same status.
    await page.locator(".pk-mtask__entry .pk-mtask__count").waitFor({ timeout: 30_000 });
    await page.locator('.pk-mtask__row[data-kind="job"] .pk-mtask__more').click();
    await page
      .locator(".pk-mtask__detail")
      .filter({ hasText: "上限保持 30 秒" })
      .waitFor({ timeout: 30_000 });
    await page.waitForTimeout(300);
  },
});
