// K6 PR screenshot: Metre chat styles bundled into cle-core.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-metre-chat.mjs --out shots
//
// K6 wires Super Pinkie's `laolao-metre-chat.css` injection into cle-core: the
// rules now live in `ui/src/styles/metre-chat.css`, imported from
// `ui/src/styles.css`, so they ship inside the bundled Control UI CSS.
//
// To prove the bundled copy is what renders, `page.route` stubs ONLY
// `laolao-metre-chat.css` with an empty 200 `text/css` response. No `.js`
// is stubbed and no other injection is blocked.
//
// The page boots straight into Metre mode (localStorage + `data-laolao-mode`
// stamped before the app scripts run, then reload), on a Metre session with a
// multi-turn conversation, so both shots show real Metre chat typography.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("k6-metre-chat.mjs only runs with SHOTS_MODE=pinkie; skipping.");
  process.exit(0);
}

const SESSION_KEY = "agent:metre:chat:shot";
const LAST_REPLY_MARKER = "小结：两轮对话的样式都已核对完毕";

const now = Date.now();
let interceptedCss = 0;

const text = (value) => [{ type: "text", text: value }];

const historyMessages = [
  {
    role: "user",
    content: text("帮我检查一下 Metre 聊天的排版：标题、`行内代码` 和列表在窄屏下是不是正常？"),
    timestamp: now - 4 * 60_000,
  },
  {
    role: "assistant",
    content: text(
      [
        "## 排版检查结果",
        "",
        "整体正常，下面是逐项说明：",
        "",
        "- **标题**：`h2` 字号与行距符合 Metre 规范",
        "- **行内代码**：`--metre-chat-small` 变量已生效，背景色正确",
        "- **列表**：项目符号与缩进在 820px 下没有挤压",
        "",
        "### 建议",
        "",
        "1. 保持消息之间的间距一致",
        "2. 长段落再确认一次换行",
      ].join("\n"),
    ),
    timestamp: now - 3 * 60_000,
  },
  {
    role: "user",
    content: text("好的，那再看看长段落换行和 `code` 混排的效果，顺便总结一下。"),
    timestamp: now - 2 * 60_000,
  },
  {
    role: "assistant",
    content: text(
      [
        "## 长段落与混排",
        "",
        '这一段故意写得比较长，用来观察 Metre 聊天气泡在 1440px 与 820px 两种宽度下的自动换行表现：中英文混排时，像 `data-laolao-mode="metre"` 这样的行内代码应当与正文基线对齐，不会撑破气泡，也不会出现横向滚动条。',
        "",
        "- 正文行高舒适，段落间距清晰",
        "- `inline code` 与正文字号协调",
        "- 列表与段落之间留有足够空白",
        "",
        `**${LAST_REPLY_MARKER}**，第二轮回复已完成。`,
      ].join("\n"),
    ),
    timestamp: now - 60_000,
  },
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages,
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": {
      rows: { [SESSION_KEY]: { title: "Metre 聊天样式校验", hasMessages: true } },
    },
    "sessions.list": {
      sessions: [
        {
          key: SESSION_KEY,
          agentId: "metre",
          kind: "direct",
          label: "Metre 聊天样式校验",
          displayName: "Metre 聊天样式校验",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
          lastMessagePreview: "第二轮回复已完成",
        },
      ],
    },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function setup({ page }) {
  interceptedCss = 0;
  await page.route(/\/laolao-metre-chat\.css(?:\?|$)/, (route) => {
    interceptedCss += 1;
    return route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
    const apply = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
    apply();
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        apply();
      }
    });
  });
  await page.reload();

  await page.waitForSelector('html[data-laolao-mode="metre"]', {
    state: "attached",
    timeout: 30_000,
  });
  await page
    .locator(".chat-group.assistant")
    .last()
    .getByText(LAST_REPLY_MARKER)
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
  await page
    .waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 })
    .catch(() => {});

  const found = await page.evaluate(() => {
    const metreScope = /data-laolao-mode=["']?metre["']?/;
    const htmlMetreScope = /html\[data-laolao-mode=["']?metre["']?\]/;
    const result = { small: false, slashMenu: false, codeBlockHeader: false };
    const visit = (rules) => {
      for (const rule of rules) {
        const selector = typeof rule.selectorText === "string" ? rule.selectorText : "";
        if (selector && metreScope.test(selector)) {
          if (
            htmlMetreScope.test(selector) &&
            rule.style &&
            rule.style.getPropertyValue("--metre-chat-small").trim()
          ) {
            result.small = true;
          }
          if (selector.includes(".slash-menu")) {
            result.slashMenu = true;
          }
          if (selector.includes(".code-block-header")) {
            result.codeBlockHeader = true;
          }
        }
        if (rule.cssRules) {
          visit(rule.cssRules);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      if (sheet.href && sheet.href.includes("laolao-metre-chat.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      visit(rules);
    }
    return result;
  });

  if (!found.small || !found.slashMenu || !found.codeBlockHeader) {
    throw new Error(`cle-core bundled CSS is missing Metre chat rules: ${JSON.stringify(found)}`);
  }

  const small = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--metre-chat-small").trim(),
  );
  if (!small) {
    throw new Error("computed --metre-chat-small on <html> is empty");
  }

  if (interceptedCss < 1) {
    throw new Error(
      `expected laolao-metre-chat.css to be intercepted at least once, got ${interceptedCss}`,
    );
  }

  const assistantGroups = page.locator(".chat-group.assistant");
  const total = await assistantGroups.count();
  let visibleAssistant = 0;
  for (let i = 0; i < total; i += 1) {
    if (await assistantGroups.nth(i).isVisible()) {
      visibleAssistant += 1;
    }
  }
  if (visibleAssistant < 2) {
    throw new Error(
      `expected at least 2 visible .chat-group.assistant bubbles, got ${visibleAssistant}`,
    );
  }
}

await captureShots({ name: "k6-metre-chat", route: "chat", scenario, setup });
