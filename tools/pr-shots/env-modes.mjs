// Run with: node --import tsx tools/pr-shots/env-modes.mjs --out shots
// 「环境」面板在每个模式里打开的样子，日夜各一张。只用模拟网关。
import { captureShots } from "./lib.mjs";

const scenario = (mode, agent) => ({
  assistantName: mode === "metre" ? "Metre" : "Pinkie",
  activeMode: mode,
  sessionKey: `agent:${agent}:main`,
  historyMessages: [],
  methodResponses: {
    "pinkie.fs.git": { ok: true, repo: false },
    "pinkie.artifacts.list": { ok: true, items: [] },
    "pinkie.project.bind": { binding: null },
    "pinkie.work.status": {
      background: [{ id: "a", state: "running", command: "整理资料", startedAt: Date.now() }],
    },
    "pinkie.connectors.list": { catalog: [], servers: [{ name: "Gmail", enabled: true }] },
    "pinkie.phone.status": { available: true, enabled: true, screen: false },
    "cron.list": { jobs: [] },
  },
});

const modes = [
  ["chat", "main"],
  ["thinking", "thinking"],
  ["learning", "learning"],
  ["unrestricted", "unrestricted"],
  ["metre", "metre"],
];
const failed = [];
for (const [mode, agent] of modes) {
  try {
    await captureShots({
      name: `envmode-${mode}`,
      route: "chat",
      scenario: scenario(mode, agent),
      // 窄窗口只看唠嗑和 Metre：看「环境」键有没有压住别的按钮。
      widths: mode === "chat" || mode === "metre" ? [1440, 820] : [1440],
      // 学习模式藏着默认的会话列表，换一个看得见的就绪标志。
      ready: ".pk-env-toggle",
      prepare: ({ page }) =>
        page.addInitScript(() => localStorage.setItem("pinkie.env-panel.open", "1")),
      setup: async ({ page }) => {
        await page.locator(".pk-env__row").filter({ hasText: "记忆" }).waitFor({ timeout: 30_000 });
        await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
        await page.waitForTimeout(1200);
        // 和「环境」键叠在一起的可点元素，打到日志里。
        const covered = await page.evaluate(() => {
          const toggle = document.querySelector(".pk-env-toggle");
          const a = toggle.getBoundingClientRect();
          return [...document.querySelectorAll("button, a, select, [role=button]")]
            .filter((el) => el !== toggle && !el.closest(".pk-env"))
            .filter((el) => {
              const b = el.getBoundingClientRect();
              const style = getComputedStyle(el);
              return (
                b.width > 0 &&
                style.visibility !== "hidden" &&
                Number(style.opacity) > 0 &&
                b.left < a.right &&
                b.right > a.left &&
                b.top < a.bottom &&
                b.bottom > a.top
              );
            })
            .map(
              (el) => `${el.className} ${el.getAttribute("aria-label") || el.textContent.trim()}`,
            );
        });
        console.log(`OVERLAP ${mode} ${page.viewportSize().width}: ${JSON.stringify(covered)}`);
        if (mode === "metre" && page.viewportSize().width === 1440) {
          // 总谱开着：键让开、「收起总谱」点得到；关掉总谱键就回来。
          const toggle = page.locator(".pk-env-toggle");
          await page.locator(".pk-metre-nav--board:visible").first().click();
          const close = page.locator(".pk-metre-board__close:visible");
          await close.waitFor({ timeout: 10_000 });
          await toggle.waitFor({ state: "hidden", timeout: 5_000 });
          await close.click({ timeout: 5_000 });
          await toggle.waitFor({ state: "visible", timeout: 10_000 });
          console.log("BOARD metre: 收起总谱点得到，关掉后「环境」键回来");
          // 分屏（面板收起、对话占满整宽）：两格的会话选择和操作键都点得到，验完还原再截单栏图。
          await toggle.click();
          await page.locator(".pinkie-tray-btn:visible").first().click();
          await page
            .locator('.pinkie-tray__row[data-key="split"] .pinkie-tray__item:visible')
            .first()
            .click();
          await page.locator(".chat-split-view > resizable-divider").first().waitFor();
          await page.waitForTimeout(800);
          const split = await page.evaluate(() => {
            const headers = [
              ...document.querySelectorAll(".chat-split-view__pane > .chat-pane__header"),
            ];
            const blocked = headers
              .flatMap((header) => [
                ...header.querySelectorAll(".chat-pane__session-select, button"),
              ])
              .filter((el) => el.offsetWidth)
              .filter((el) => {
                const b = el.getBoundingClientRect();
                const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
                return !el.contains(top);
              })
              .map((el) => el.className);
            return { panes: headers.length, blocked };
          });
          console.log(`SPLIT metre: ${JSON.stringify(split)}`);
          if (split.panes !== 2 || split.blocked.length) {
            throw new Error("分屏标题栏被压住");
          }
          await page
            .locator(".chat-split-view__pane > .chat-pane__header .chat-pane__actions button")
            .last()
            .click();
          await page.locator(".chat-split-view > resizable-divider").waitFor({ state: "detached" });
          await toggle.click();
          await page.locator(".pk-env").waitFor({ state: "visible", timeout: 5_000 });
        }
      },
    });
  } catch (error) {
    failed.push(`${mode}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) {
  throw new Error(`没截成：\n${failed.join("\n")}`);
}
