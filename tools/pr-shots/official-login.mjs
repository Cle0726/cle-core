// Run with: node --import tsx tools/pr-shots/official-login.mjs --out shots
// 设置里「官方服务」的登录、注册两步、忘记密码（叠上碧琪注入和皮肤），日夜宽窄。只用模拟网关。
import { captureShots } from "./lib.mjs";

const scenario = {
  assistantName: "Pinkie",
  activeMode: "chat",
  sessionKey: "agent:main:main",
  methodResponses: {
    "pinkie.official.status": { loggedIn: false },
    "pinkie.official.signupStatus": { open: true },
    "pinkie.official.signupCode": { ok: true, wait: 60 },
    "pinkie.official.passwordCode": { ok: true, wait: 60 },
  },
};

const card = "#pinkie-official-service";
const show = async (page) => {
  await page.locator(card).waitFor({ timeout: 30_000 });
  await page.locator(card).getByRole("button", { name: "注册", exact: true }).waitFor();
  await page.locator(card).scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
};
const button = (page, name) => page.locator(card).getByRole("button", { name, exact: true });
const fill = (page, label, value) => page.locator(card).getByLabel(label).fill(value);

const shots = [
  { name: "login", after: async () => {} },
  {
    name: "signup-email",
    after: async (page) => {
      await button(page, "注册").click();
      await fill(page, "邮箱", "lin@example.com");
      await fill(page, "邀请码", "ABCDE-12345");
    },
  },
  {
    name: "signup-code",
    after: async (page) => {
      await button(page, "注册").click();
      await fill(page, "邮箱", "lin@example.com");
      await fill(page, "邀请码", "ABCDE-12345");
      await button(page, "发验证码").click();
      await page.locator(card).getByLabel("验证码").waitFor();
    },
  },
  {
    name: "forgot",
    after: async (page) => {
      await button(page, "忘记密码").click();
      await fill(page, "邮箱", "lin@example.com");
      await button(page, "发送邮件").click();
      await page.getByText("去邮箱里点链接").waitFor();
    },
  },
];

const failed = [];
for (const item of shots) {
  try {
    await captureShots({
      name: `official-${item.name}`,
      route: "settings/general",
      scenario,
      widths: [1440, 820],
      setup: async ({ page }) => {
        await show(page);
        await item.after(page);
        await page.locator(card).scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
      },
    });
  } catch (error) {
    failed.push(`${item.name}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`没截成：\n${failed.join("\n")}`);
