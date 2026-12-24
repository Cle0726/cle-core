// Run with: node --import tsx tools/pr-shots/account-bar.mjs --out shots
// 侧栏左下角账号条和账号菜单：正常、八成、用完、没登录、断开、收窄、菜单打开、「⋯」、Metre，日夜各一张。只用模拟网关。
import { captureShots } from "./lib.mjs";

const now = Date.now();
const member = (usedPercent) => ({
  plan: "plus",
  name: "Plus",
  usedPercent,
  resetsAt: now + 4 * 86_400_000,
  expiresAt: null,
  plans: [
    { id: "free", name: "免费", times: 1, models: ["Hy4 Flash", "DeepSeek V4.1 Flash"] },
    { id: "plus", name: "Plus", times: 8, models: ["免费档全部", "GLM 5.3", "Kimi K3"] },
    { id: "pro", name: "Pro", times: 30, models: ["Plus 全部", "GPT-6.2 Sol"] },
    { id: "max", name: "Max", times: 100, models: ["Pro 全部", "GPT-6.3 Astra"] },
  ],
});
const status = (usedPercent) => ({
  loggedIn: true,
  username: "linxiaoyu",
  displayName: "林小雨",
  modelCount: 3,
  isDefault: true,
  points: null,
  membership: member(usedPercent),
  expired: false,
  message: "",
});
const scenario = (official, extra = {}) => ({
  assistantName: "Pinkie",
  activeMode: "chat",
  sessionKey: "agent:main:main",
  historyMessages: [],
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  methodResponses: {
    "pinkie.official.status": official,
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: "agent:main:main",
          kind: "direct",
          label: "这周的安排",
          displayName: "这周的安排",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now - 60_000,
        },
      ],
    },
  },
  ...extra,
});

const bar = ".sidebar-footer-bar .pinkie-connection-status";
// 模拟网关很慢，会一直显示「连接较慢」；把延迟固定成正常值，好看到用量那一行。
const fastLink = (page) =>
  page.evaluate(() => {
    const usage = (window.__laolaoUsage ||= {});
    Object.defineProperty(usage, "link", {
      configurable: true,
      get: () => ({ latency: 120 }),
      set: () => {},
    });
    window.dispatchEvent(new CustomEvent("pinkie:account"));
  });
const painted = async (page, text) => {
  await page.locator(bar).first().waitFor({ timeout: 30_000 });
  await fastLink(page);
  await page.locator(bar).filter({ hasText: text }).first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(600);
};
const openMenu = async (page) => {
  await page.locator(bar).first().click();
  await page.locator(".pinkie-account-menu").waitFor();
  await page.waitForTimeout(300);
};

const shots = [
  { name: "normal", official: status(42), after: (page) => painted(page, "本周已用 42%") },
  { name: "warn", official: status(86), after: (page) => painted(page, "本周已用 86%") },
  { name: "full", official: status(100), after: (page) => painted(page, "本周用量已用完") },
  { name: "signed-out", official: { loggedIn: false }, after: (page) => painted(page, "登录") },
  {
    name: "offline",
    official: status(42),
    after: async (page, gateway) => {
      await painted(page, "本周已用 42%");
      await gateway.deferNext("connect");
      await gateway.closeLatest(1012, "restart");
      await painted(page, "连接断开");
    },
  },
  {
    name: "menu",
    official: status(42),
    after: async (page) => {
      await painted(page, "本周已用 42%");
      await openMenu(page);
    },
  },
  {
    name: "menu-warn",
    official: status(80),
    after: async (page) => {
      await painted(page, "本周已用 80%");
      await openMenu(page);
    },
  },
  {
    name: "menu-signed-out",
    official: { loggedIn: false },
    after: async (page) => {
      await painted(page, "登录");
      await openMenu(page);
    },
  },
  {
    name: "menu-metre",
    official: status(42),
    extra: { assistantName: "Metre", sessionKey: "agent:metre:main" },
    after: async (page) => {
      await painted(page, "本周已用 42%");
      await openMenu(page);
    },
  },
  {
    // 「⋯」里：连接详情展开，其他功能都还在。
    name: "more",
    official: status(42),
    after: async (page) => {
      await painted(page, "本周已用 42%");
      await page.locator(".laolao-footer-more").first().click();
      await page.locator('.laolao-footer-overflow [data-action="connection"]').click();
      await page.waitForTimeout(400);
    },
  },
  {
    name: "plans",
    official: status(86),
    after: async (page) => {
      await painted(page, "本周已用 86%");
      await openMenu(page);
      await page.locator('.pinkie-account-menu [data-action="plans"]').click();
      await page.locator("#pinkie-plans .pinkie-plans__sheet").waitFor();
    },
  },
  {
    name: "collapsed",
    official: status(42),
    after: async (page) => {
      await painted(page, "本周已用 42%");
      await page.addInitScript(() => {
        for (const key of Object.keys(localStorage)) {
          if (!key.startsWith("openclaw.control.settings.v1")) continue;
          const settings = JSON.parse(localStorage.getItem(key));
          localStorage.setItem(key, JSON.stringify({ ...settings, navCollapsed: true }));
        }
      });
      await page.reload();
      // 碧琪收起侧栏后整条藏起来，鼠标移到左边缘呼出。
      await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
      await page.waitForTimeout(2500);
      await fastLink(page);
      await page.mouse.move(400, 450);
      await page.mouse.move(2, 450, { steps: 8 });
      await page.waitForTimeout(1200);
    },
  },
  {
    name: "metre",
    official: status(42),
    extra: { assistantName: "Metre", sessionKey: "agent:metre:main" },
    after: (page) => painted(page, "本周已用 42%"),
  },
];

const failed = [];
for (const item of shots) {
  try {
    await captureShots({
      name: `account-${item.name}`,
      route: "chat",
      scenario: scenario(item.official, item.extra),
      widths: [1440],
      setup: ({ page, gateway }) => item.after(page, gateway),
    });
  } catch (error) {
    failed.push(`${item.name}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`没截成：\n${failed.join("\n")}`);
