// K6 PR screenshots: Metre code blocks bundled into cle-core.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-metre-code.mjs --out shots
//
// K6 wires `laolao-metre-code.css` into cle-core: the stylesheet now lives at
// `ui/src/styles/metre-code.css` and is imported from `ui/src/styles.css`, so
// the Control UI bundle carries the Metre code-block and diff-line rules on its
// own.
//
// To prove the bundled copy is what renders, `page.route` stubs ONLY
// `laolao-metre-code.css` with an empty 200 `text/css` response. No `.js`
// is stubbed and no other Pinkie injection is blocked.
//
// The Metre session history carries one TypeScript code block and one unified
// diff, so every shot shows both a rendered code block and diff lines.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("k6-metre-code.mjs: skipped, needs SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:metre:code:shot";
const SESSION_TITLE = "Metre 代码与 Diff 校验";
const now = Date.now();

const userText = "帮我写一个限制数值范围的 clamp 函数，并给出对旧实现的修改 diff。";

const assistantText = [
  "已附上代码片段与差异对比。",
  "",
  "```ts",
  "export function clamp(value: number, min: number, max: number): number {",
  "  if (min > max) {",
  '    throw new RangeError("min must not exceed max");',
  "  }",
  "  return Math.min(Math.max(value, min), max);",
  "}",
  "```",
  "",
  "对旧实现的修改：",
  "",
  "```diff",
  "--- a/src/math/clamp.ts",
  "+++ b/src/math/clamp.ts",
  "@@ -1,5 +1,8 @@",
  "-export function clamp(value, min, max) {",
  "-  return value < min ? min : value > max ? max : value;",
  "+export function clamp(value: number, min: number, max: number): number {",
  "+  if (min > max) {",
  '+    throw new RangeError("min must not exceed max");',
  "+  }",
  "+  return Math.min(Math.max(value, min), max);",
  " }",
  "```",
].join("\n");

let interceptedCss = 0;

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: userText }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantText }],
      timestamp: now - 30_000,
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
      rows: { [SESSION_KEY]: { title: SESSION_TITLE, hasMessages: true } },
    },
    "sessions.list": {
      sessions: [
        {
          key: SESSION_KEY,
          agentId: "metre",
          kind: "direct",
          label: SESSION_TITLE,
          displayName: SESSION_TITLE,
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
          lastMessagePreview: "已附上代码片段与差异对比",
        },
      ],
    },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function setup({ page }) {
  interceptedCss = 0;
  await page.route(/\/laolao-metre-code\.css(?:\?|$)/, (route) => {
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
    .waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 })
    .catch(() => {});
  await page.locator("pre code").first().waitFor({ state: "visible", timeout: 30_000 });
  await page
    .locator("code.language-diff, .hljs-addition, .hljs-deletion")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });

  const found = await page.evaluate(() => {
    const result = { codeBlock: false, diffLine: false };
    const visit = (rules) => {
      for (const rule of Array.from(rules)) {
        const selector = rule.selectorText || "";
        if (selector.includes('data-laolao-mode="metre"')) {
          if (selector.includes(".cm-code-block")) {
            result.codeBlock = true;
          }
          if (selector.includes("code.language-diff") && selector.includes(".hljs-addition")) {
            result.diffLine = true;
          }
        }
        if (rule.cssRules) {
          visit(rule.cssRules);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.href && sheet.href.includes("laolao-metre-code.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      if (rules) {
        visit(rules);
      }
    }
    return result;
  });

  if (!found.codeBlock) {
    throw new Error(
      'cle-core bundled CSS is missing the Metre code-block rule ([data-laolao-mode="metre"] .cm-code-block)',
    );
  }
  if (!found.diffLine) {
    throw new Error(
      'cle-core bundled CSS is missing the Metre diff line rule ([data-laolao-mode="metre"] code.language-diff .hljs-addition)',
    );
  }
  if (interceptedCss < 1) {
    throw new Error(
      `expected laolao-metre-code.css to be intercepted at least once, got ${interceptedCss}`,
    );
  }
}

await captureShots({ name: "k6-metre-code", route: "chat", scenario, setup });
