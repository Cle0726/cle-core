// Scenario: file changes shown as removed/added lines inside the chat's tool steps.
// Also prints what the page painted (counts, colours, sizes) so the result can be
// read from the job log.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const call = (id, name, args, result, at, isError = false) => [
  {
    role: "assistant",
    content: [{ type: "toolCall", id, name, arguments: args }],
    stopReason: "toolUse",
    timestamp: now - at,
  },
  {
    role: "toolResult",
    toolCallId: id,
    toolName: name,
    content: result,
    ...(isError ? { isError: true } : {}),
    timestamp: now - at + 100,
  },
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把价格改成按会员打折，再补一个说明文件。" }],
      timestamp: now - 20000,
    },
    ...call(
      "edit-1",
      "code_edit",
      {
        path: "src/price.ts",
        old_text:
          "export function price(total: number) {\n  const rate = 1;\n  return total * rate;\n}\n",
        new_text:
          "export function price(total: number, member = false) {\n  const rate = member ? 0.9 : 1;\n  return Math.round(total * rate * 100) / 100; // 会员九折，金额保留两位小数，避免出现很长的尾数\n}\n",
      },
      "已改 src/price.ts 第 1–3 行。",
      15000,
    ),
    ...call(
      "patch-1",
      "apply_patch",
      {
        input: [
          "*** Begin Patch",
          "*** Add File: docs/price.md",
          "+# 价格规则",
          "+会员九折。",
          "*** Update File: src/index.ts",
          "@@",
          ' import { price } from "./price";',
          "-console.log(price(100));",
          "+console.log(price(100, true));",
          "*** End Patch",
        ].join("\n"),
      },
      "Success. Updated the files.",
      12000,
    ),
    ...call(
      "write-1",
      "write",
      { path: "CHANGES.md", content: "- 会员价\n- 价格说明\n" },
      "Successfully wrote CHANGES.md",
      9000,
    ),
    ...call(
      "edit-2",
      "edit",
      { path: "src/none.ts", edits: [{ oldText: "a", newText: "b" }] },
      "Could not find the text in src/none.ts",
      6000,
      true,
    ),
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "改好了：会员九折，并补了价格说明。" }],
      stopReason: "stop",
      timestamp: now - 2000,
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
          lastMessagePreview: "改好了",
          updatedAt: now,
        },
      ],
    },
  },
};

// Opens the step list and every step once; returns true when the diffs are on screen.
function openSteps() {
  for (const card of document.querySelectorAll("details.pinkie-process:not([open])")) {
    if (!card.dataset.shotOpened) {
      card.dataset.shotOpened = "1";
      const summary = card.querySelector(".pinkie-process__summary");
      if (summary) {
        summary.click();
      } else {
        card.open = true;
      }
    }
  }
  for (const fold of document.querySelectorAll('.cle-run[aria-expanded="false"]')) {
    fold.click();
  }
  for (const row of document.querySelectorAll('.chat-tool-msg-summary[aria-expanded="false"]')) {
    if (!row.dataset.shotOpened && row.getBoundingClientRect().height > 0) {
      row.dataset.shotOpened = "1";
      row.click();
    }
  }
  return document.querySelectorAll(".chat-tool-diff").length >= 3;
}

function describePage() {
  const clean = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
  const box = (node) => {
    const rect = node.getBoundingClientRect();
    return [
      Math.round(rect.x),
      Math.round(rect.y),
      Math.round(rect.width),
      Math.round(rect.height),
    ];
  };
  return {
    rows: [...document.querySelectorAll(".chat-tool-msg-summary")].map((row) => {
      const stat = row.querySelector(".chat-tool-diffstat");
      const fill = (selector) => {
        const node = row.querySelector(selector);
        return node ? getComputedStyle(node).webkitTextFillColor : null;
      };
      return {
        text: clean(row),
        row: box(row),
        stat: stat ? { text: clean(stat), box: box(stat) } : null,
        addColor: fill(".chat-tool-diffstat__add"),
        delColor: fill(".chat-tool-diffstat__del"),
      };
    }),
    diffs: [...document.querySelectorAll(".chat-tool-diff")].map((diff) => ({
      box: box(diff),
      scroll: [diff.scrollWidth, diff.scrollHeight, diff.clientWidth, diff.clientHeight],
      text: getComputedStyle(diff).color,
      back: getComputedStyle(diff).backgroundColor,
      headings: [...diff.querySelectorAll(".chat-tool-diff__heading")].map(clean),
      lines: [...diff.querySelectorAll(".chat-tool-diff__line")].map((line) => [
        line.dataset.kind,
        clean(line.querySelector(".chat-tool-diff__text")),
        getComputedStyle(line).backgroundColor,
        Math.round(line.getBoundingClientRect().height),
      ]),
    })),
    rawBlocks: [...document.querySelectorAll(".chat-tool-card__block-label")].map(clean),
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
  };
}

await captureShots({
  name: "chat-file-diff",
  route: "chat",
  scenario,
  async setup({ page, width, theme }) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.getByText("改好了：会员九折").first().waitFor({ timeout: 30000 });
    try {
      await page.waitForFunction(openSteps, undefined, { polling: 500, timeout: 30000 });
    } finally {
      await page.waitForTimeout(800);
      const report = await page.evaluate(describePage);
      console.log(`CHAT_FILE_DIFF ${width} ${theme} ${JSON.stringify({ ...report, errors })}`);
    }
  },
});
