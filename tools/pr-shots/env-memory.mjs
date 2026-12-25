// Run with: node --import tsx tools/pr-shots/env-memory.mjs --out shots
// 项目模式「环境」面板里的「指令」「记忆」两行，以及点开后的项目设置和记忆抽屉，日夜各一张。只用模拟网关。
import { captureShots } from "./lib.mjs";

const now = Date.now();
const root = "D:\\work\\shop";
const key = "agent:project:main";
const scenario = {
  assistantName: "Pinkie",
  activeMode: "project",
  sessionKey: key,
  historyMessages: [],
  methodResponses: {
    "pinkie.fs.git": {
      ok: true,
      repo: true,
      top: root,
      branch: "feat/cart",
      upstream: "origin/feat/cart",
      ahead: 1,
      behind: 0,
      changes: [{ path: "src/cart.ts", status: "M" }],
    },
    "pinkie.pr.status": {
      ready: true,
      current: {
        number: 42,
        title: "feat: 购物车支持优惠码",
        url: "https://github.com/me/shop/pull/42",
        state: "OPEN",
        isDraft: true,
        additions: 135,
        deletions: 17,
        statusCheckRollup: [
          { conclusion: "SUCCESS" },
          { conclusion: "SUCCESS" },
          { state: "PENDING" },
        ],
      },
    },
    "pinkie.connectors.list": {
      catalog: [],
      servers: [
        { name: "Gmail", enabled: true },
        { name: "Notion", enabled: true },
      ],
    },
    "pinkie.phone.status": { available: true, enabled: true, screen: false, phones: 1 },
    "pinkie.work.status": {
      background: [
        {
          id: "a",
          state: "running",
          command: "npm run test -- --watch",
          startedAt: now - 1_020_000,
        },
        { id: "b", state: "done", command: "npm run build" },
      ],
    },
    "cron.list": {
      jobs: [
        { id: "c", name: "定时检查依赖", enabled: true, state: { nextRunAtMs: now + 9_960_000 } },
      ],
    },
    "pinkie.artifacts.list": { ok: true, items: [] },
    "pinkie.project.bind": { binding: { root, name: "shop" }, version: 1 },
    "pinkie.project.settings.get": {
      ok: true,
      name: "shop",
      folder: root,
      instructions: "改完代码先跑测试。提交说明用中文。",
      pinned: [],
    },
    "pinkie.memory.list": {
      mode: "project",
      records: [
        {
          id: "1",
          kind: "preference",
          text: "结账页的金额一律保留两位小数",
          tags: [],
          createdAt: now - 3_600_000,
          updatedAt: now - 3_600_000,
        },
      ],
    },
  },
};

const panel = async (page) => {
  await page.locator(".pk-env__row").filter({ hasText: "记忆" }).waitFor({ timeout: 30_000 });
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page.waitForTimeout(800);
};
const click = async (page, label, target) => {
  await panel(page);
  await page.locator("button.pk-env__row").filter({ hasText: label }).click();
  await page.locator(target).first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(600);
};

const shots = [
  { name: "panel", after: panel },
  { name: "instructions", after: (page) => click(page, "指令", ".pinkie-project-settings") },
  { name: "memory", after: (page) => click(page, "记忆", "text=记忆匣") },
];

const failed = [];
for (const item of shots) {
  try {
    await captureShots({
      name: `env-${item.name}`,
      route: "chat",
      scenario,
      widths: [1440],
      prepare: ({ page }) =>
        page.addInitScript(() => localStorage.setItem("pinkie.env-panel.open", "1")),
      setup: ({ page }) => item.after(page),
    });
  } catch (error) {
    failed.push(`${item.name}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`没截成：\n${failed.join("\n")}`);
