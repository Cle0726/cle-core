// K6-15 progress (laolao-progress.js): the chat pane carries the
// `pinkie-public-progress` marker class (scopes the public-progress styles in
// skin-theme.css), the default assistant name is shown as 碧琪 on the five
// Pinkie agent families, and the one-time v3 settings migration runs (native
// reasoning box off, public tool calls / commentary on). The history has a
// commentary line followed by a public tool call, so the public-progress
// styles are on screen: the commentary sits in 碧琪的工作过程 and the tool row
// (opened before the shot) wears the pink public-progress frame. Day / night,
// 1440 / 820.
// Run with:
//   node --import tsx tools/pr-shots/k6-progress.mjs --out shots
//
// Blocked in Pinkie mode: laolao-progress.js (the injection this PR migrates)
// is answered with an empty 200, so everything asserted below is done by the
// native chat pane. captureShots runs `setup` after the first navigation, so
// the route is installed there and the page reloaded. The v3 migration flag is
// cleared before that load so the migration is observed, not inherited.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-progress\.js(?:\?|$)/;
const FLAG = "laolao:public-progress:v3";
// The pink tool-row frame comes from the Pinkie theme stylesheet (not blocked);
// e2e mode has no theme, so only the DOM is checked there.
const pinkieMode = (process.env.SHOTS_MODE || "pinkie") === "pinkie";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  // A default name: the native pane must alias it to 碧琪.
  assistantName: "Assistant",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我整理一下这周的进度。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [
        { type: "text", text: "我先把这周的任务清单读一遍。" },
        { type: "toolCall", id: "read-1", name: "read", arguments: { path: "notes/week.md" } },
      ],
      stopReason: "toolUse",
      timestamp: now - 3500,
    },
    {
      role: "toolResult",
      toolCallId: "read-1",
      toolName: "read",
      content: "- [x] 登录页\n- [x] 设置页\n- [x] 导出\n- [ ] 作品库\n- [ ] 通知",
      timestamp: now - 3000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，这周完成了三项，还剩两项在做。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "这周完成了三项",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-progress",
  route: "chat",
  scenario,
  async setup({ page }) {
    await page.route(BLOCKED, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
    );
    await page.addInitScript((flag) => localStorage.removeItem(flag), FLAG);
    await page.reload();
    await page
      .getByText("好的，这周完成了三项，还剩两项在做。", { exact: true })
      .waitFor({ timeout: 30_000 });
    // The alias lands after the gateway snapshot / identity load; wait for it.
    await page
      .waitForFunction(
        () => document.querySelector("openclaw-chat-pane")?.state?.assistantName === "碧琪",
        undefined,
        { timeout: 15_000 },
      )
      .catch(() => undefined);
    // Open the public tool row so its body (and the pink frame) is in the shot.
    // In Pinkie mode the row is folded into a tool group (「● 读了 1 个文件 ›」,
    // .cle-run) inside the work process; open both first or the row stays hidden.
    await page.evaluate(() => {
      for (const d of document.querySelectorAll("details.pinkie-process:not([open])")) {
        d.open = true;
      }
    });
    const group = page.locator('.pinkie-public-progress .cle-run[aria-expanded="false"]').first();
    if (await group.count()) {
      await group.click();
    }
    await page.locator(".pinkie-public-progress .chat-tool-msg-summary").first().click();
    await page
      .locator(".pinkie-public-progress .chat-tool-msg-body")
      .first()
      .waitFor({ timeout: 10_000 });
    const state = await page.evaluate((flag) => {
      const panes = [...document.querySelectorAll("openclaw-chat-pane")];
      const pane = panes[0];
      const settings = pane?.state?.settings ?? {};
      return {
        panes: panes.length,
        marked:
          panes.length > 0 && panes.every((el) => el.classList.contains("pinkie-public-progress")),
        name: pane?.state?.assistantName,
        thinking: settings.chatShowThinking,
        tools: settings.chatShowToolCalls,
        commentary: settings.chatPersistCommentary,
        flag: localStorage.getItem(flag),
        toolRows: document.querySelectorAll(".pinkie-public-progress .chat-tool-msg-collapse")
          .length,
        // The row sits in the work process, which Pinkie's tool-rows skin draws
        // flat, so its computed radius is 0. Read the 16px frame from the theme
        // rule the marker class scopes instead.
        frame: (() => {
          for (const sheet of document.styleSheets) {
            let rules;
            try {
              rules = sheet.cssRules;
            } catch {
              continue;
            }
            // Walk into @media / @layer / @supports blocks too.
            const stack = [...rules];
            while (stack.length) {
              const rule = stack.pop();
              if (rule.cssRules) {
                stack.push(...rule.cssRules);
              }
              if (
                rule.selectorText?.includes(".pinkie-public-progress .chat-tool-msg-collapse") &&
                rule.style?.borderRadius
              ) {
                return rule.style.borderRadius;
              }
            }
          }
          return null;
        })(),
        commentaryShown: [...document.querySelectorAll(".pinkie-process .chat-text")].some((el) =>
          el.textContent.includes("这周的任务清单读一遍"),
        ),
      };
    }, FLAG);
    const ok =
      state.marked &&
      state.name === "碧琪" &&
      state.thinking === false &&
      state.tools === true &&
      state.commentary === true &&
      state.flag === "1" &&
      state.toolRows === 1 &&
      (!pinkieMode || state.frame === "16px") &&
      state.commentaryShown === true;
    if (!ok) {
      throw new Error(`public progress not applied natively: ${JSON.stringify(state)}`);
    }
  },
});
