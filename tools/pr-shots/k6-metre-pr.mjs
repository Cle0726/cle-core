// K6: Metre「PR」page (审查 / 跟进 / 合并) and its workbench status-bar item
// (ported from laolao-metre-pr.js, now installed from main.ts via metre-pr-boot.ts).
//
// Pinkie mode only: the page lives in the skin's workbench (window.__pinkieWorkbench),
// which bare mode does not have yet.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-pr.js
//   laolao-metre-pr.css
// is answered with an empty 200, so everything in the shot is drawn by the
// cle-core module. The script fails unless both files were requested and
// blocked, and unless Pinkie.metrePr is the cle-core bridge (it has dispose(),
// the legacy object does not).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-pr.js", "laolao-metre-pr.css"];
const BLOCKED_RE = /\/laolao-metre-pr\.(js|css)(?:\?|$)/;

const greenChecks = [
  { name: "linux", conclusion: "SUCCESS" },
  { name: "windows", conclusion: "SUCCESS" },
  { name: "metre-web", conclusion: "SKIPPED" },
];
const current = {
  number: 482,
  title: "fix(metre-web): 重连退避加上抖动",
  isDraft: false,
  state: "OPEN",
  headRefName: "win/reconnect-jitter",
  baseRefName: "main",
  headRefOid: "5c1e9a7d3b2f4e60a8c9d1e2f3a4b5c6d7e8f901",
  statusCheckRollup: greenChecks,
};

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我看看这个 PR 能不能合。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "CI 已经全绿，可以先让引擎审一遍。" }],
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
    // The workbench closes every tab when pinkie.fs.status reports a new root
    // (the gateway mock answers unknown methods with {} = root undefined), so
    // give it a stable root and only open the page after it was adopted.
    "pinkie.fs.status": {
      root: "/mock/cle-core",
      workspaceRoot: "/mock/workspace",
      name: "cle-core",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    "pinkie.pr.status": {
      ready: true,
      current,
      recent: [current, { ...current, number: 479, title: "feat: 会话导出", isDraft: true }],
      progress: { step: "ci", phase: "done", detail: "3 / 3 通过" },
    },
    "pinkie.pr.review": {
      number: 482,
      findings: [
        {
          severity: "high",
          title: "抖动上限可能让重连间隔超过 30 秒",
          detail: "jitter 加在了上限之后，最坏情况会到 36 秒。",
          file: "apps/metre-web/src/transport/reconnect.ts",
          line: 48,
        },
        {
          severity: "medium",
          title: "缺少断线后立即重连的单测",
          file: "apps/metre-web/src/transport/reconnect.test.ts",
        },
        { severity: "low", title: "注释里的退避倍数写成了 3，代码是 2" },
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
          agentId: "metre",
          kind: "direct",
          label: "PR 跟进",
          displayName: "PR 跟进",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "CI 已经全绿，可以先让引擎审一遍。",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-pr",
  route: "chat",
  scenario,
  widths: [1440, 820],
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
    // reload boots straight into Metre (the only mode the status item shows in).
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
      .getByText("CI 已经全绿，可以先让引擎审一遍。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () => typeof globalThis.Pinkie?.metrePr?.dispose === "function",
    );
    if (!native) {
      throw new Error("Pinkie.metrePr is not the cle-core bridge");
    }

    const reopen = page.locator(".pk-wb-reopen");
    await reopen.waitFor({ timeout: 30_000 });
    await reopen.click();
    // Wait until the workbench adopted the mocked root (it closes all tabs on a
    // root change); opening the PR page before that loses it.
    await page
      .locator(".pk-wb-welcome__sub")
      .filter({ hasText: "项目文件夹 · /mock/cle-core" })
      .waitFor({ timeout: 30_000 });
    const entry = page.locator(".pk-mpr__status");
    await entry.waitFor({ state: "attached", timeout: 30_000 });
    await page.evaluate(
      () =>
        new Promise((r) => {
          requestAnimationFrame(() => requestAnimationFrame(r));
        }),
    );
    // Same check as super-pinkie tests/workbench-status-fit-real.test.mjs (C7):
    // no visible item on the status bar's right half is cut in half.
    const cut = await page.evaluate(() => {
      const right = document.querySelector(".pk-wb-status > .pk-wb-status__side:last-child");
      if (!right) {
        return ["(no right half)"];
      }
      const box = right.getBoundingClientRect();
      return [...right.children]
        .filter((node) => node.offsetWidth)
        .filter((node) => {
          const r = node.getBoundingClientRect();
          return r.left < box.left - 0.5 || r.right > box.right + 0.5;
        })
        .map((node) => node.dataset.opt || String(node.className));
    });
    if (cut.length) {
      throw new Error(`status bar items cut in half: ${cut.join(", ")}`);
    }
    // At 820 the status bar may fold「PR」away (fitStatus hides it last, by
    // design); then open the same page through the bridge.
    if (await entry.isVisible()) {
      await entry.click();
    } else {
      await page.evaluate(() => globalThis.Pinkie.metrePr.open());
    }
    await page.locator(".pk-mpr__sec").nth(2).waitFor({ timeout: 30_000 });
    await page.locator(".pk-mpr__meta").filter({ hasText: "CI：3 / 3 通过" }).waitFor();
    await page.getByRole("button", { name: "让引擎审查" }).click();
    await page.locator(".pk-mpr__finding").nth(2).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(300);
  },
});
