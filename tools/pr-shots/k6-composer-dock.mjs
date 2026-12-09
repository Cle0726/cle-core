import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-composer-dock] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:project:dock-shot";
const USER_TEXT = "帮我把今天代码评审里要改的三项清单按优先级排一下。";
const ASSISTANT_REPLY =
  "已按阻塞程度排好三项：先修输入框底部挂件的间距预留，再补窄屏抽屉收起，最后清理旧样式覆盖。";
const now = Date.now();

const scenario = {
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: USER_TEXT }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: ASSISTANT_REPLY }],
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
          key: SESSION_KEY,
          agentId: "project",
          kind: "direct",
          label: "代码评审清单",
          displayName: "代码评审清单",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
          lastMessagePreview: "已按阻塞程度排好三项",
        },
      ],
    },
  },
};

let legacyBlocked = 0;

await captureShots({
  name: "k6-composer-dock",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    // Block the legacy injected dock script so only the native boot path runs.
    await page.route(/\/laolao-composer-dock\.js(?:\?|$)/, (route) => {
      legacyBlocked += 1;
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
  },
  async setup({ page }) {
    await page.getByText(ASSISTANT_REPLY).first().waitFor({ state: "visible" });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden" })
      .catch(() => {});

    assert.ok(
      legacyBlocked >= 1,
      `[k6-composer-dock] legacy laolao-composer-dock.js was never requested (blocked=${legacyBlocked})`,
    );

    const api = await page.evaluate(() => {
      const dock = window["__pinkieComposerDock"];
      return {
        exists: Boolean(dock),
        frozen: Boolean(dock) && Object.isFrozen(dock),
        track: typeof dock?.track,
        schedule: typeof dock?.schedule,
      };
    });
    assert.ok(api.exists, "[k6-composer-dock] window.__pinkieComposerDock is missing");
    assert.equal(api.frozen, true, "[k6-composer-dock] window.__pinkieComposerDock is not frozen");
    assert.equal(api.track, "function", "[k6-composer-dock] dock.track is not a function");
    assert.equal(api.schedule, "function", "[k6-composer-dock] dock.schedule is not a function");

    const probe = await page.evaluate(async () => {
      const dock = window["__pinkieComposerDock"];
      const shell = document.querySelector(".agent-chat__composer-shell");
      if (!shell) {
        return { shell: false, attr: null, space: "", leftover: false };
      }
      const nextFrame = () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve());
          });
        });
      const el = document.createElement("div");
      el.setAttribute("data-k6-dock-probe", "");
      Object.assign(el.style, {
        position: "fixed",
        left: "0",
        bottom: "0",
        width: "1px",
        height: "32px",
        visibility: "hidden",
        pointerEvents: "none",
      });
      document.body.appendChild(el);
      let attr = null;
      let space = "";
      try {
        dock.track("run", el, true);
        await nextFrame();
        attr = shell.getAttribute("data-pinkie-composer-dock");
        space = getComputedStyle(shell).getPropertyValue("--pinkie-composer-dock-space").trim();
      } finally {
        dock.track("run", null, true);
        el.remove();
        await nextFrame();
      }
      return {
        shell: true,
        attr,
        space,
        leftover: Boolean(document.querySelector("[data-k6-dock-probe]")),
      };
    });
    assert.ok(probe.shell, "[k6-composer-dock] .agent-chat__composer-shell not found");
    assert.notEqual(
      probe.attr,
      null,
      "[k6-composer-dock] composer shell missing data-pinkie-composer-dock",
    );
    assert.ok(
      Number.parseFloat(probe.space) > 0,
      `[k6-composer-dock] --pinkie-composer-dock-space not set (got "${probe.space}")`,
    );
    assert.equal(probe.leftover, false, "[k6-composer-dock] probe element was not cleaned up");
  },
});
