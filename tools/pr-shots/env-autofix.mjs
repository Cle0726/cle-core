// Scenario: the branch's pull request in the environment panel, with the switch that
// lets Pinkie fix failed checks. Prints what the page painted so the result can be
// read from the job log.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const root = "/mock/shop";
const sessionKey = "agent:project:dashboard:current";

const scenario = (on, note) => ({
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "帮我开个 PR。" }], timestamp: now - 5000 },
    {
      role: "assistant",
      content: [{ type: "text", text: "开好了，是 #12。" }],
      stopReason: "stop",
      timestamp: now - 2000,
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
    "pinkie.project.bind": { binding: { root, name: "shop" }, version: 1 },
    "pinkie.fs.git": { repo: true, top: root, branch: "feat/cart", changes: [] },
    "pinkie.pr.status": {
      ready: true,
      current: {
        number: 12,
        title: "购物车金额保留两位小数",
        url: "https://github.com/me/shop/pull/12",
        state: "OPEN",
        isDraft: false,
        additions: 12,
        deletions: 3,
        statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }],
      },
      autofix: { on, max: 3, note },
    },
    "pinkie.pr.autofix": { on: !on, max: 3, note: "" },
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
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "开好了",
          updatedAt: now,
        },
      ],
    },
  },
});

function describePanel() {
  const box = (node) => {
    const rect = node.getBoundingClientRect();
    return [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
  };
  const card = document.querySelector(".pk-env__pr");
  return {
    card: card ? box(card) : null,
    parts: [...(card?.children ?? [])].map((node) => ({
      class: node.className,
      text: node.textContent.replace(/\s+/g, " ").trim(),
      box: box(node),
      checked: node.getAttribute("aria-checked"),
      color: getComputedStyle(node).color,
      // Where the words start, to see that the hint lines up with the row above it.
      textLeft: Math.round(
        (node.querySelector(".pk-env__value")?.getBoundingClientRect().x ?? 0) ||
          node.getBoundingClientRect().x + Number.parseFloat(getComputedStyle(node).paddingLeft),
      ),
      knob: node.querySelector(".pk-env__switch")
        ? getComputedStyle(node.querySelector(".pk-env__switch")).backgroundColor
        : null,
    })),
  };
}

const failed = [];
for (const item of [
  { name: "off", on: false, note: "" },
  { name: "on", on: true, note: "" },
  { name: "stopped", on: false, note: "修了 3 次检查还没过，已经停下，需要你看一眼。" },
]) {
  try {
    await captureShots({
      name: `env-autofix-${item.name}`,
      route: "chat",
      scenario: scenario(item.on, item.note),
      widths: [1440],
      prepare: ({ page }) =>
        page.addInitScript(() => localStorage.setItem("pinkie.env-panel.open", "1")),
      async setup({ page, gateway, theme }) {
        const toggle = page.locator(".pk-env__pr [role=switch]");
        await toggle.waitFor({ timeout: 30_000 });
        await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
        await page.waitForTimeout(800);
        const report = await page.evaluate(describePanel);
        console.log(`ENV_AUTOFIX ${item.name} ${theme} ${JSON.stringify(report)}`);
        if (item.name === "off") {
          await toggle.click();
          const request = await gateway.waitForRequest("pinkie.pr.autofix");
          console.log(`ENV_AUTOFIX_SENT ${theme} ${JSON.stringify(request.params)}`);
          await toggle.waitFor();
        }
      },
    });
  } catch (error) {
    failed.push(`${item.name}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`没截成：\n${failed.join("\n")}`);
