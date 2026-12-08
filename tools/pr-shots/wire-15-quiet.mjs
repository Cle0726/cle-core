// Wire-15 quiet: native quiet-boot publishes window.__pinkieQuiet before
// installRest. Real render of the app; asserts the bridge exists, Metre flips
// data-pinkie-quiet, and the registered "rest" module is suspended.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "安静模式测试。" }], timestamp: now - 3000 },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "收到，Metre 下装饰性开销会停下来。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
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
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "wire-15-quiet",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light", "dark"],
  async setup({ page }) {
    await page.waitForFunction(() => typeof window.__pinkieQuiet?.register === "function", null, {
      timeout: 30_000,
    });
    const before = await page.evaluate(() => ({
      quiet: window.__pinkieQuiet.quiet,
      attr: document.documentElement.hasAttribute("data-pinkie-quiet"),
      rest: typeof window.__pinkieRest?.inspect,
    }));
    if (before.quiet || before.attr)
      throw new Error(`unexpected initial quiet: ${JSON.stringify(before)}`);
    await page.evaluate(() => document.documentElement.setAttribute("data-laolao-mode", "metre"));
    await page.waitForFunction(() => window.__pinkieQuiet.quiet === true, null, { timeout: 5_000 });
    const after = await page.evaluate(() => ({
      attr: document.documentElement.hasAttribute("data-pinkie-quiet"),
      running: window.__pinkieRest?.inspect?.().running,
    }));
    if (!after.attr || after.running !== false) {
      throw new Error(`metre did not quiet the page: ${JSON.stringify(after)}`);
    }
    // Visible proof in the screenshot: stamp the live state onto the page.
    await page.evaluate((state) => {
      const tag = document.createElement("div");
      tag.id = "wire-15-proof";
      tag.textContent = `__pinkieQuiet.quiet=${window.__pinkieQuiet.quiet} data-pinkie-quiet=${state.attr} rest.running=${state.running}`;
      tag.style.cssText =
        "position:fixed;top:8px;right:8px;z-index:99999;padding:6px 10px;font:12px monospace;background:#111;color:#7CFC9A;border-radius:6px";
      document.body.appendChild(tag);
    }, after);
    await page.waitForTimeout(300);
  },
});
