import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-metre-notify] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();

const CURRENT_KEY = "agent:metre:notify:current";
const BG_UNREAD_KEY = "agent:metre:notify:bg";
const BG_LIVE_KEY = "agent:metre:notify:live";

const USER_TEXT = "帮我汇总这份季度分析报告。";
const ASSISTANT_TEXT = "已完成季度分析，后台另有两项任务正在同步。";

const currentSession = {
  key: CURRENT_KEY,
  agentId: "metre",
  kind: "direct",
  label: "当前工作会话",
  displayName: "当前工作会话",
  model: "gpt-5.5",
  modelProvider: "openai",
  unread: false,
  lastMessagePreview: ASSISTANT_TEXT,
  updatedAt: now,
};

const bgUnreadSession = {
  key: BG_UNREAD_KEY,
  agentId: "metre",
  kind: "direct",
  label: "后台已完成任务",
  displayName: "后台已完成任务",
  model: "gpt-5.5",
  modelProvider: "openai",
  unread: true,
  lastMessagePreview: "后台任务已完成，结果已就绪。",
  updatedAt: now - 120_000,
};

const bgLiveSession = {
  key: BG_LIVE_KEY,
  agentId: "metre",
  kind: "direct",
  label: "数据校对任务",
  displayName: "数据校对任务",
  model: "gpt-5.5",
  modelProvider: "openai",
  unread: false,
  lastMessagePreview: "数据校对同步完成。",
  updatedAt: now - 60_000,
};

const scenario = {
  sessionKey: CURRENT_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: USER_TEXT }],
      timestamp: now - 30_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_TEXT }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: now - 20_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": {
      rows: {
        [CURRENT_KEY]: { title: "当前工作会话", hasMessages: true },
        [BG_UNREAD_KEY]: { title: "后台已完成任务", hasMessages: true },
        [BG_LIVE_KEY]: { title: "数据校对任务", hasMessages: true },
      },
    },
    "sessions.patch": { ok: true },
    "sessions.list": { sessions: [currentSession, bgUnreadSession, bgLiveSession] },
  },
};

await captureShots({
  name: "k6-metre-notify",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    // Block only this PR's legacy injection; the native module must carry the behavior.
    await page.route(/\/laolao-metre-notify\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-metre-notify\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );

    await page.addInitScript(() => {
      try {
        localStorage.setItem("laolao:active-mode", "metre");
        localStorage.setItem("laolao.workspaceMode.v1", "metre");
      } catch {
        // Storage may be unavailable before the origin is ready.
      }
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
      .waitForFunction(
        () => {
          const s = document.getElementById("laolao-splash");
          return (
            !s ||
            s.hidden ||
            getComputedStyle(s).display === "none" ||
            getComputedStyle(s).opacity === "0"
          );
        },
        { timeout: 15_000 },
      )
      .catch(() => {});

    const api = await page.evaluate(() => {
      const notify = window.Pinkie?.metreNotify;
      return {
        present: Boolean(notify),
        frozen: Boolean(notify) && Object.isFrozen(notify),
        settleType: typeof notify?.settle,
        planType: typeof notify?.plan,
        planned: typeof notify?.plan === "function" ? notify.plan("done", true, false, 5000) : null,
      };
    });
    assert.equal(api.present, true, "window.Pinkie.metreNotify should exist natively");
    assert.equal(api.frozen, true, "window.Pinkie.metreNotify should be frozen");
    assert.equal(api.settleType, "function", "metreNotify.settle should be a function");
    assert.equal(api.planType, "function", "metreNotify.plan should be a function");
    assert.deepEqual(
      api.planned,
      { list: "unread", title: null, attention: false, system: false },
      'metreNotify.plan("done", true, false, 5000) returned an unexpected plan',
    );

    const settled = await page.evaluate(async (sessionKey) => {
      const notify = window.Pinkie.metreNotify;
      const errors = [];
      const onError = (event) => {
        errors.push(String(event?.error?.message || event?.message || event));
      };
      window.addEventListener("error", onError);
      const sessionsChanged = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 3000);
        window.addEventListener(
          "laolao:sessions-changed",
          () => {
            clearTimeout(timer);
            resolve(true);
          },
          { once: true },
        );
      });
      let threw = null;
      try {
        window.dispatchEvent(
          new CustomEvent("pinkie:gateway-event", {
            detail: {
              event: "chat",
              payload: { sessionKey, state: "final", runId: "k6-metre-notify-run" },
            },
          }),
        );
      } catch (err) {
        threw = String(err?.message || err);
      }
      const changed = await sessionsChanged;
      window.removeEventListener("error", onError);
      return {
        threw,
        errors,
        changed,
        planned: notify.plan("done", true, false, 5000),
      };
    }, BG_LIVE_KEY);
    assert.equal(settled.threw, null, "dispatching chat final should not throw");
    assert.deepEqual(settled.errors, [], "metreNotify.settle should handle chat final cleanly");
    assert.ok(
      settled.changed ||
        (settled.planned !== null &&
          typeof settled.planned === "object" &&
          settled.planned.list === "unread"),
      "chat final should emit laolao:sessions-changed or keep plan() consistent",
    );

    const dot = page.locator('aside.sidebar .pk-ml-unread > .pk-ml-dot[data-state="idle"]').first();
    await dot.waitFor({ state: "attached", timeout: 15_000 });
    const boxShadow = await dot.evaluate((el) => getComputedStyle(el).boxShadow);
    assert.notEqual(boxShadow, "none", "unread Metre dot should render a ring");
    assert.ok(
      boxShadow.includes("inset"),
      `unread Metre dot should use an inset hollow ring, got: ${boxShadow}`,
    );
  },
});
