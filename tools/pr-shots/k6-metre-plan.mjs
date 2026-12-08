import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-metre-plan] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:metre:plan:current";
const USER_TEXT = "帮我制定并执行本季度销售数据分析计划。";
const ASSISTANT_TEXT = "已建立工作计划并开始执行，前两步已完成，正在绘制趋势图。";
const now = Date.now();

const scenario = {
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: USER_TEXT }], timestamp: now - 60_000 },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_TEXT }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: now,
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
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.plan.get": {
      plan: {
        title: "整理季度销售数据",
        explanation: "核对完毕后自动汇总成一页简报。",
        updatedAt: now,
        items: [
          { id: "1", text: "读取三个月的订单明细", status: "completed" },
          { id: "2", text: "核对异常退款记录", status: "completed" },
          { id: "3", text: "生成趋势对比图表", status: "in_progress" },
          { id: "4", text: "撰写管理层结论摘要", status: "pending" },
        ],
      },
    },
    "sessions.list": {
      sessions: [
        {
          key: SESSION_KEY,
          agentId: "metre",
          kind: "direct",
          label: "销售数据分析",
          displayName: "销售数据分析",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-plan",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(/\/laolao-metre-plan\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );

    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const applyMode = () => {
        document.documentElement?.setAttribute("data-laolao-mode", "metre");
      };
      applyMode();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          applyMode();
        }
      });
    });

    await page.reload();

    await page
      .locator('html[data-laolao-mode="metre"]')
      .waitFor({ state: "attached", timeout: 30_000 });
    await page.getByText(ASSISTANT_TEXT).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

    await page.locator(".pk-plan").first().waitFor({ state: "visible", timeout: 20_000 });
    await page.waitForFunction(
      () => document.querySelectorAll(".pk-plan__item").length === 4,
      null,
      { timeout: 20_000 },
    );

    const styles = await page.evaluate(() => {
      const plan = document.querySelector(".pk-plan");
      const head = document.querySelector(".pk-plan__head");
      const label = document.querySelector(".pk-plan__label");
      if (!plan || !head || !label) {
        return null;
      }
      const planStyle = getComputedStyle(plan);
      return {
        planRadius: planStyle.borderRadius,
        headRadius: getComputedStyle(head).borderRadius,
        labelRadius: getComputedStyle(label).borderRadius,
        planShadowVar: planStyle.getPropertyValue("--pk-shadow").trim(),
        planBoxShadow: planStyle.boxShadow,
      };
    });

    assert.ok(styles, "expected .pk-plan, .pk-plan__head and .pk-plan__label to exist");
    assert.equal(
      styles.planRadius,
      "10px",
      ".pk-plan border-radius should beat laolao-rich.css 14px",
    );
    assert.equal(styles.headRadius, "10px", ".pk-plan__head border-radius");
    assert.equal(styles.labelRadius, "4px", ".pk-plan__label border-radius");
    assert.equal(styles.planShadowVar, "0 0 0 0 transparent", ".pk-plan --pk-shadow");
    assert.notEqual(styles.planBoxShadow, "none", ".pk-plan box-shadow should stay valid");
  },
});
