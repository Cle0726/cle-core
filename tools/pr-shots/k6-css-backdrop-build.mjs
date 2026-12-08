// Build fix: Vite 8's default CSS minifier (Lightning CSS 1.32) collapsed
// `backdrop-filter: X; -webkit-backdrop-filter: X` to the -webkit- line only, which
// Chromium/WebView2 drop, so every native frosted surface rendered as `none`.
// ui/vite.config.ts now minifies CSS with esbuild, which keeps both lines.
//
// The pr-shots job rebuilds dist/control-ui with that config, so this checks the
// real build output:
//  1. In the CSSOM of the Vite-built assets/*.css, a native `.topbar` rule still
//     carries backdrop-filter blur(...). layout.css `.topbar` is the only native rule
//     that frosts the top bar (unprefixed first, the order that got collapsed);
//     Chromium ignores -webkit-backdrop-filter, so on the broken build no rule matches.
//     Legacy injection CSS is not under assets/, so it cannot satisfy this check.
//  2. The rendered .topbar has a computed backdropFilter other than `none`.
// Either one failing throws, with the rules / values seen.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:frost-build";
const REPLY = "顶栏的薄雾回来了。";
const BUILT_CSS = /\/assets\/[^/?#]+\.css(?:[?#]|$)/;

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "顶栏后面还是糊的吗？" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: REPLY }],
      stopReason: "stop",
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
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "顶栏薄雾",
          displayName: "顶栏薄雾",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: REPLY,
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-css-backdrop-build",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page }) {
    await page.getByText(REPLY, { exact: true }).first().waitFor({ timeout: 30_000 });

    const probe = await page.evaluate((builtCss) => {
      const pattern = new RegExp(builtCss);
      const built = [...document.styleSheets].filter((sheet) => pattern.test(sheet.href ?? ""));
      const topbarRules = [];
      const walk = (rules) => {
        for (const rule of rules) {
          if (rule.cssRules?.length) {
            walk(rule.cssRules);
          }
          if (rule.selectorText?.split(",").some((s) => s.trim() === ".topbar")) {
            topbarRules.push({ selector: rule.selectorText, backdrop: rule.style.backdropFilter });
          }
        }
      };
      for (const sheet of built) {
        walk(sheet.cssRules);
      }
      const topbar = document.querySelector(".topbar");
      return {
        sheets: built.map((sheet) => sheet.href),
        topbarRules,
        computed: topbar ? getComputedStyle(topbar).backdropFilter : null,
      };
    }, BUILT_CSS.source);

    if (!probe.sheets.length) {
      throw new Error("no Vite-built assets/*.css stylesheet on the page");
    }
    if (!probe.topbarRules.some((rule) => (rule.backdrop ?? "").includes("blur("))) {
      throw new Error(
        `built .topbar rule lost its unprefixed backdrop-filter: ${JSON.stringify(probe)}`,
      );
    }
    if (!probe.computed || probe.computed === "none") {
      throw new Error(
        `.topbar computed backdropFilter is ${probe.computed}: ${JSON.stringify(probe)}`,
      );
    }
  },
});
