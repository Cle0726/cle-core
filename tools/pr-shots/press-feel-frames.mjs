// Run with: node --import tsx tools/pr-shots/press-feel-frames.mjs --out shots
// 按键手感连续帧：按下、按住、松开回弹。静态一张图看不出来，所以按时间点连拍发送键周围。
import path from "node:path";
import { captureShots } from "./lib.mjs";

const out = process.argv.indexOf("--out");
const output = path.resolve(out >= 0 ? process.argv[out + 1] : "pr-shots");

await captureShots({
  name: "press-feel",
  route: "chat",
  scenario: {
    assistantName: "Pinkie",
    activeMode: "chat",
    sessionKey: "agent:main:main",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [],
    methodResponses: {
      "skills.status": { workspaceDir: "/mock/workspace", managedSkillsDir: "/mock/skills", skills: [] },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
    },
  },
  widths: [1440],
  themes: ["light"],
  async setup({ page }) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const box = page.locator(".agent-chat__input textarea").first();
    await box.waitFor({ timeout: 30000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30000 });
    await box.fill("帮我整理一下下载文件夹");
    const send = page.locator(".chat-send-btn").first();
    await send.waitFor({ state: "visible" });
    const r = await send.boundingBox();
    if (!r) throw new Error("找不到发送键");
    const clip = { x: r.x - 60, y: r.y - 60, width: r.width + 120, height: r.height + 120 };
    let n = 0;
    const frame = async (label) =>
      page.screenshot({ path: path.join(output, `press-feel-frame-${String(n++).padStart(2, "0")}-${label}.png`), clip });
    await frame("rest");
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(40);
    await frame("down-40ms");
    await page.waitForTimeout(120);
    await frame("held");
    await page.mouse.up();
    for (const ms of [60, 80, 100, 200, 400]) {
      await page.waitForTimeout(ms);
      await frame(`up-plus-${ms}ms`);
    }
  },
});
