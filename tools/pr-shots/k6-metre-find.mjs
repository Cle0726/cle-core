// K6 PR screenshots: Metre native find bar (laolao-metre-find).
//
// Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/k6-metre-find.mjs --out shots
//
// K6 wires Pinkie's injected `laolao-metre-find.js` + `laolao-metre-find.css`
// into cle-core itself (`ui/src/lib/metre-find/metre-find-boot.ts` +
// `ui/src/styles/metre-find.css`). To prove the bundled implementation is the
// one rendering, `page.route` stubs ONLY `**/laolao-metre-find.js*` -> 200 empty
// `text/javascript` and `**/laolao-metre-find.css*` -> 200 empty `text/css`.
// No other injection is blocked.

import { captureShots } from "./lib.mjs";

if (process.env.SHOTS_MODE !== "pinkie") {
  console.error("k6-metre-find: SHOTS_MODE=pinkie is required");
  process.exit(1);
}

const SESSION_KEY = "agent:metre:find-shot";
const SESSION_TITLE = "季度发布里程碑复盘";
const SEARCH_TERM = "里程碑";
const LAST_REPLY =
  "两个关键里程碑如下：12 月 15 日完成内测验收（产品与测试负责），12 月 22 日完成全量灰度发布（研发与运维负责）。";
const BASE_TS = 1_765_000_000_000;

let interceptedJs = 0;
let interceptedCss = 0;

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  // The first two messages never mention the search term, so both matches sit
  // below the floating top-right find bar at 1440 and 820 alike.
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我把下个月产品发布前要对齐的几件事梳理成一份清单。" }],
      timestamp: BASE_TS,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [
        {
          type: "text",
          text: "好的，已按设计和研发两条线整理好：本周先定下核心交互稿，下周完成联调与回归验证，发布前两天冻结非阻塞改动。",
        },
      ],
      stopReason: "stop",
      timestamp: BASE_TS + 5_000,
    },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "请把其中两个关键里程碑的时间节点和负责人单列出来，方便明天早会同步。",
        },
      ],
      timestamp: BASE_TS + 60_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: LAST_REPLY }],
      stopReason: "stop",
      timestamp: BASE_TS + 65_000,
    },
  ],
  methodResponses: {
    "skills.status": { skills: [] },
    "pinkie.session.lineage": { sessionKey: SESSION_KEY, lineage: [] },
    "pinkie.session.title.metadata": { sessionKey: SESSION_KEY, title: SESSION_TITLE },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: BASE_TS + 65_000,
      sessions: [
        {
          key: SESSION_KEY,
          agentId: "metre",
          kind: "direct",
          label: SESSION_TITLE,
          displayName: SESSION_TITLE,
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "两个关键里程碑如下",
          updatedAt: BASE_TS + 65_000,
        },
      ],
    },
  },
};

async function prepare({ page }) {
  interceptedJs = 0;
  interceptedCss = 0;
  // lib.mjs registers its own init script after prepare() and seeds the mode as
  // "project"; re-assert Metre once the document has parsed.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
    });
  });
  await page.route("**/laolao-metre-find.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.route("**/laolao-metre-find.css*", async (route) => {
    interceptedCss += 1;
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });

  await page.evaluate(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
  });

  await page.getByText(LAST_REPLY, { exact: true }).waitFor({ timeout: 30_000 });

  await page.waitForFunction(() => Boolean(window.Pinkie?.metreFind), null, {
    timeout: 15_000,
  });

  await page.evaluate(() => {
    window.Pinkie.metreFind.open();
  });
  await page.waitForSelector(".pk-metre-find", { state: "visible", timeout: 10_000 });
  await page.fill(".pk-metre-find input", SEARCH_TERM);
  await page
    .waitForFunction(
      () => (document.querySelector(".pk-metre-find")?.textContent || "").includes("1/2"),
      null,
      { timeout: 10_000 },
    )
    .catch(() => {});

  const findState = await page.evaluate(() => {
    const finder = window.Pinkie.metreFind;
    const bar = document.querySelector(".pk-metre-find");
    return {
      open: finder.state().open,
      hl: finder.HL,
      text: bar ? bar.textContent || "" : "",
    };
  });
  if (findState.open !== true) {
    throw new Error("k6-metre-find: metreFind.state().open is not true");
  }
  if (findState.hl !== "pk-metre-find") {
    throw new Error(`k6-metre-find: unexpected metreFind.HL ${JSON.stringify(findState.hl)}`);
  }
  if (!findState.text.includes("1/2")) {
    throw new Error(
      `k6-metre-find: expected live match count "1/2", got ${JSON.stringify(findState.text)}`,
    );
  }

  const hasBundledRules = await page.evaluate(() => {
    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.href && sheet.href.includes("laolao-metre-find.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (rule.cssText && rule.cssText.includes(".pk-metre-find")) {
          return true;
        }
      }
    }
    return false;
  });
  if (!hasBundledRules) {
    throw new Error("k6-metre-find: cle-core bundled stylesheet has no .pk-metre-find rules");
  }

  if (interceptedJs < 1) {
    throw new Error("k6-metre-find: laolao-metre-find.js was never requested/stubbed");
  }
  if (interceptedCss < 1) {
    throw new Error("k6-metre-find: laolao-metre-find.css was never requested/stubbed");
  }
}

await captureShots({ name: "k6-metre-find", route: "chat", scenario, prepare, setup });
