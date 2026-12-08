// N12: 原生审批弹层只在 Metre 模式（html[data-laolao-mode=metre]）下中文化。
// 网关桩放 2 条 exec.approval.list 待批项，分两组各拍 1440/820 x 日/夜：
//   metre   —— 标签/取值/副标题来自 metre-perm 别名（CWD→工作目录、allowlist→只跑允许清单里的、5m→5 分钟）；
//   classic —— 同一数据，文字必须与 main 的原生 zh-CN 文案完全一致（CWD/已解析/安全/询问策略、5m 后过期）。
// 旧注入 laolao-metre-lock/perm 的 .js/.css 被拦成 200 空，证明文字不是旧注入写的。
// 需要 PINKIE_CONTROL_UI（碧琪 bundle）；没有则退回 SHOTS_MODE=bare。metre-lock 解锁弹窗本单未接线，不在本脚本范围。
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

process.env.SHOTS_MODE =
  process.env.SHOTS_MODE || (process.env.PINKIE_CONTROL_UI ? "pinkie" : "bare");

const LEGACY = /laolao-metre-(lock|perm)[^/]*\.(js|css)(\?.*)?$/;
const now = Date.now();
const pending = [
  {
    id: "n12-a",
    createdAtMs: now - 1_000,
    expiresAtMs: now + 5 * 60_000 + 30_000,
    request: {
      command: "git status",
      host: "gateway",
      agentId: "metre",
      sessionKey: "agent:main:main",
      cwd: "/workspace/src/demo",
      resolvedPath: "/usr/bin/git",
      security: "allowlist",
      ask: "on-miss",
    },
  },
  {
    id: "n12-b",
    createdAtMs: now,
    expiresAtMs: now + 5 * 60_000 + 30_000,
    request: {
      command: "pnpm test",
      host: "gateway",
      agentId: "metre",
      sessionKey: "agent:main:main",
      cwd: "/workspace/src/demo",
      resolvedPath: "/usr/bin/pnpm",
      security: "allowlist",
      ask: "on-miss",
    },
  },
];

const EXPECT = {
  metre: {
    labels: ["工作目录", "实际程序"],
    values: ["只跑允许清单里的", "不在清单里就问"],
    subtitle: /^5 分钟后过期$/,
  },
  classic: {
    labels: ["CWD", "已解析", "安全", "询问策略"],
    values: ["allowlist", "on-miss"],
    subtitle: /^5m 后过期$/,
  },
};

for (const variant of ["metre", "classic"]) {
  await captureShots({
    name: `n12-metre-perm-${variant}`,
    route: "chat",
    widths: [1440, 820],
    themes: ["light", "dark"],
    scenario: { methodResponses: { "exec.approval.list": pending, "plugin.approval.list": [] } },
    prepare: async ({ page }) => {
      await page.route(LEGACY, (route) => {
        const isCss = route.request().url().split("?")[0].endsWith(".css");
        return route.fulfill({
          status: 200,
          contentType: isCss ? "text/css" : "text/javascript",
          body: "",
        });
      });
      await page.addInitScript(() => {
        localStorage.setItem("openclaw.i18n.locale", "zh-CN");
      });
    },
    setup: async ({ page, gateway }) => {
      // list 桩可能先于/后于页面连上网关被请求；同样两条再以 requested 事件推一次，队列按 id 去重。
      await page.waitForFunction(() => Boolean(window.openclawControlUiE2eGateway));
      await page.evaluate((mode) => {
        document.documentElement.setAttribute(
          "data-laolao-mode",
          mode === "metre" ? "metre" : "project",
        );
      }, variant);
      for (const entry of pending) {
        await gateway.emitGatewayEvent("exec.approval.requested", entry);
      }
      const dialog = page.locator("openclaw-exec-approval");
      await dialog.locator(".exec-approval-meta").first().waitFor({ state: "visible" });
      const want = EXPECT[variant];
      console.log(
        variant,
        await page.evaluate(() => [
          document.documentElement.getAttribute("data-laolao-mode"),
          localStorage.getItem("openclaw.i18n.locale"),
          document.documentElement.lang,
        ]),
      );
      const rows = await dialog
        .locator(".exec-approval-meta-row")
        .evaluateAll((els) =>
          els.map((el) => [...el.children].map((c) => c.textContent?.trim() ?? "")),
        );
      const labels = rows.map((r) => r[0]);
      const values = rows.map((r) => r[1]);
      for (const l of want.labels) {
        assert.ok(labels.includes(l), `${variant}: missing label ${l}; got ${labels}`);
      }
      for (const v of want.values) {
        assert.ok(values.includes(v), `${variant}: missing value ${v}; got ${values}`);
      }
      if (variant === "metre") {
        assert.ok(!labels.includes("CWD"), "metre: CWD should be localized");
        assert.ok(!values.includes("allowlist"), "metre: allowlist should be localized");
      } else {
        assert.ok(!labels.includes("工作目录"), "classic: must not be re-skinned");
        assert.ok(!values.includes("只跑允许清单里的"), "classic: must not be re-skinned");
      }
      const subtitle =
        (await dialog.locator(".exec-approval-sub").first().textContent())?.trim() ?? "";
      const compact = subtitle
        .replace(/\b(2|3|4|5)m\b/, "5m")
        .replace(/\b(2|3|4|5) 分钟/, "5 分钟");
      assert.match(compact, want.subtitle, `${variant}: subtitle was "${subtitle}"`);
    },
  });
}
