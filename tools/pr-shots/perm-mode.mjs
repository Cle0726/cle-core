// Scenario: the permission level chip beside the composer, closed and open. Prints
// what the page painted so the result can be read from the job log.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";

const scenario = (mode) => ({
  assistantName: "Pinkie",
  sessionKey,
  featureMethods: ["chat.metadata", "chat.startup", "pinkie.perm.get", "pinkie.perm.set"],
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "帮我改一下首页。" }], timestamp: now - 5000 },
    {
      role: "assistant",
      content: [{ type: "text", text: "好，我先看看现在的首页。" }],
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
    "pinkie.perm.get": { sessionKey, supported: true, mode },
    "pinkie.perm.set": { sessionKey, mode: "ask" },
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
          lastMessagePreview: "好",
          updatedAt: now,
        },
      ],
    },
  },
});

function describeControls() {
  const box = (node) => {
    const rect = node.getBoundingClientRect();
    return [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
  };
  const style = (node) => {
    const computed = getComputedStyle(node);
    return [computed.color, computed.backgroundColor, computed.borderTopColor];
  };
  const controls = document.querySelector(".chat-main .agent-chat__composer-controls");
  const chip = document.querySelector(".pk-perm-mode__chip");
  const menu = document.querySelector(".pk-perm-mode__menu");
  // Anything drawn over the menu or the chip would show up here.
  const onTop = (node) => {
    const rect = node.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return node.contains(hit);
  };
  return {
    view: [window.innerWidth, window.innerHeight],
    controls: controls
      ? [...controls.children].map((node) => [String(node.className).slice(0, 60), box(node)])
      : null,
    chip: chip && { text: chip.textContent, box: box(chip), style: style(chip), onTop: onTop(chip) },
    menu: menu && {
      box: box(menu),
      style: style(menu),
      onTop: onTop(menu),
      items: [...menu.querySelectorAll("button")].map((item) => [
        item.textContent,
        box(item),
        item.getAttribute("aria-checked"),
        onTop(item),
      ]),
    },
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
  };
}

const failed = [];
for (const mode of ["auto", "plan"]) {
  try {
    await captureShots({
      name: `perm-mode-${mode}`,
      route: "chat",
      scenario: scenario(mode),
      async setup({ page, width, theme }) {
        const chip = page.locator(".pk-perm-mode__chip");
        await chip.waitFor({ timeout: 30_000 });
        await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
        await page.waitForTimeout(800);
        const closed = await page.evaluate(describeControls);
        console.log(`PERM_MODE ${mode} ${width} ${theme} closed ${JSON.stringify(closed)}`);
        await chip.click();
        await page.locator(".pk-perm-mode__menu").waitFor();
        const open = await page.evaluate(describeControls);
        console.log(`PERM_MODE ${mode} ${width} ${theme} open ${JSON.stringify(open)}`);
      },
    });
  } catch (error) {
    failed.push(`${mode}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`没截成：\n${failed.join("\n")}`);
