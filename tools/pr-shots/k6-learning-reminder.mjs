// K6: learning-header exam countdown (#pinkie-learning-reminder)
// (ported from laolao-learning-reminder.js: the existing learning-suite/reminder.ts
// controller, now installed from main.ts via learning-reminder-boot.ts).
//
// Pinkie mode, learning mode, 1440 and 820, day / night. The study desk opens
// on its desk view, where the line is hidden by design, so the script switches
// it to the chat view (window.__pinkieStudyDesk.go('chat')) and waits for the
// countdown — fed by a mocked pinkie.learning.desk.today — in the header.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-learning-reminder.js
//   laolao-learning-reminder.css
// is answered with an empty 200, so the line in the shot is drawn by the
// cle-core module. The script fails unless both files were requested and
// blocked, and unless Pinkie.learning.reminder is the cle-core bridge (it has
// dispose(); the legacy injection only had window.__pinkieLearningReminder).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:learning:main";
const BLOCKED = ["laolao-learning-reminder.js", "laolao-learning-reminder.css"];
const BLOCKED_RE = /\/laolao-learning-reminder\.(js|css)(?:\?|$)/;
const DESK_KEY = "__pinkieStudyDesk";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "今天复习哪一章？" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "离英语 B 级还有 30 天，先把阅读第三章过一遍。" }],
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
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.learning.desk.today": {
      exams: [
        { name: "专升本", daysLeft: 120, date: "2027-04-07" },
        { name: "英语 B 级", daysLeft: 30, date: "2027-01-07" },
      ],
    },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "learning",
          kind: "direct",
          label: "今天复习",
          displayName: "今天复习",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "离英语 B 级还有 30 天，先把阅读第三章过一遍。",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-learning-reminder",
  route: "chat",
  scenario,
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into learning mode.
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "learning");
      localStorage.setItem("laolao.workspaceMode.v1", "learning");
      const mark = () => document.documentElement?.setAttribute("data-laolao-mode", "learning");
      mark();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          mark();
        }
      });
    });
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="learning"]').waitFor({ state: "attached" });

    // The study desk opens on its desk view (data-pinkie-study-desk="desk"),
    // where the countdown is hidden on purpose; switch it to the chat view.
    const hasDesk = await page
      .waitForFunction((key) => typeof globalThis[key]?.go === "function", DESK_KEY, {
        timeout: 15_000,
      })
      .then(
        () => true,
        () => false,
      );
    if (hasDesk) {
      await page.evaluate((key) => globalThis[key].go("chat"), DESK_KEY);
      await page.waitForFunction(
        () => document.documentElement.dataset.pinkieStudyDesk !== "desk",
        null,
        { timeout: 15_000 },
      );
    }

    const reminder = page.locator("#pinkie-learning-reminder");
    await reminder
      .locator(".pinkie-learning-reminder__exam")
      .filter({ hasText: "英语 B 级" })
      // attached, not visible: at 820 fit() may drop to the nearest exam or hide
      // the line rather than clip it, which is the intended behaviour.
      .waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForFunction(
      () =>
        document.getElementById("pinkie-learning-reminder")?.getAttribute("aria-label") ===
        "考试倒计时：英语 B 级 30 天，专升本 120 天",
      null,
      { timeout: 30_000 },
    );

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () =>
        typeof globalThis.Pinkie?.learning?.reminder?.dispose === "function" &&
        !("__pinkieLearningReminder" in globalThis) &&
        document.querySelectorAll("#pinkie-learning-reminder").length === 1,
    );
    if (!native) {
      throw new Error("the countdown line is not drawn by the cle-core bridge");
    }
    await page.waitForTimeout(300);
  },
});
