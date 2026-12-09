// Run with: node --import tsx tools/pr-shots/k6-usage-stats.mjs --out shots
// K6: usage stats chips (ported from laolao-usage-stats.js + .css, now installed from
// ui/src/main.ts with styles from ui/src/styles/boot/729-usage-capsule.css).
//
// Pinkie mode only (SHOTS_MODE=pinkie, the default): the Pinkie chat/project view is
// rendered with the Pinkie injection files in place, except that ONLY
// laolao-usage-stats.js and laolao-usage-stats.css are blocked (answered 200 with an
// empty body). The usage chips and their styles can then only come from the native
// port. Captures 1440 and 820 widths, each in day (light) and night (dark) themes.
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-usage-stats.mjs requires pinkie mode");
}

const USAGE_KEY = "__laolaoUsage";
const now = Date.now();
const sessionKey = "agent:project:dashboard:current";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我看看这个项目最近用了多少额度。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "累计用量已显示在上方的统计条里。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "pinkie.usage.get": {
      scope: "lifetime",
      input: 128400,
      output: 19600,
      cacheRead: 94200,
      cacheWrite: 1200,
      requests: 42,
      successRate: 98,
      cost: 0.14,
      quota: "92% 剩余",
      source: "本机累计统计",
    },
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
          label: "用量统计",
          displayName: "用量统计",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-usage-stats",
  route: "chat",
  widths: [1440, 820],
  themes: ["light", "dark"],
  scenario,
  async setup({ page }) {
    // Blocked legacy injection files (200, empty body): laolao-usage-stats.js and
    // laolao-usage-stats.css.
    await page.route(/\/laolao-usage-stats\.(?:js|css)(?:\?|$)/, (route) => {
      const isCss = /\.css(?:\?|$)/.test(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: isCss ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // Serve fixed usage data so the capsule renders the same whether /laolao-stats.json
    // would 404 or return real bundle data.
    await page.route(/\/laolao-stats\.json(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          scope: "lifetime",
          input: 128400,
          output: 19600,
          cacheRead: 94200,
          cacheWrite: 1200,
          requests: 42,
          successRate: 98,
          cost: 0.14,
          quota: "92% 剩余",
          source: "本机累计统计",
        }),
      }),
    );
    await page.reload();

    const splash = page.locator("#laolao-splash");
    if ((await splash.count()) > 0) {
      await splash.first().waitFor({ state: "hidden" });
    }
    await page
      .locator(".chat-pane__header, .dashboard-header")
      .first()
      .waitFor({ state: "visible" });

    await page.waitForFunction((key) => Boolean(window[key]), USAGE_KEY);
    // laolao-theme.css hides non-runtime/non-cost chips at rest until hover, so wide widths
    // show runtime + cost (2 chips) and narrow widths show only cost (1 chip); all 5 stay in the DOM.
    const minVisible = (page.viewportSize()?.width ?? 0) >= 1200 ? 2 : 1;
    await page.waitForFunction((min) => {
      const chips = Array.from(document.querySelectorAll(".laolao-usage .laolao-usage__chip"));
      return (
        chips.length === 5 && chips.filter((chip) => chip.getClientRects().length > 0).length >= min
      );
    }, minVisible);

    const result = await page.evaluate(() => {
      const roots = document.querySelectorAll(".laolao-usage");
      const text = roots[0]?.textContent ?? "";
      return { count: roots.length, text };
    });
    if (result.count !== 1) {
      throw new Error(`expected exactly 1 .laolao-usage, found ${result.count}`);
    }
    if (!result.text.includes("128.4K") && !result.text.includes("输入")) {
      throw new Error(`.laolao-usage is missing formatted token text: ${result.text}`);
    }
    if (!result.text.includes("$0.14")) {
      throw new Error(`.laolao-usage is missing formatted cost text: ${result.text}`);
    }
  },
});
