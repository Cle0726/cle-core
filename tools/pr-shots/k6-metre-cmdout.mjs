// K6 metre-cmdout (laolao-metre-cmdout.js): the command header Metre adds above
// an exec step's output in the work process, now painted by the native
// ui/src/lib/metre-cmdout/metre-cmdout-boot.ts (+ styles/metre-cmdout.css):
//   $ npm test                         退出码 1        复制命令  复制输出
// Day / night, 1440 and 820. Run with:
//   node --import tsx tools/pr-shots/k6-metre-cmdout.mjs --out shots
//
// Blocked in Pinkie mode: laolao-metre-cmdout.js and laolao-metre-cmdout.css
// (the injection this PR migrates) are answered with an empty 200, so the
// header in the picture is the native one. The script also asserts
// window.Pinkie.metreCmdout is the native, non-writable slot (the injection
// assigns a plain property).
//
// In e2e mode (no Pinkie bundle) data-laolao-mode="metre" is set on the page
// directly; the work process and tool card are the native chat renderers in
// both modes.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-cmdout\.(?:js|css)(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:metre:shot";
const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";

const scenario = {
  assistantName: "Metre",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "跑一下测试。" }],
      timestamp: now - 6000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [
        { type: "text", text: "我先跑一遍测试。" },
        { type: "toolCall", id: "exec-1", name: "exec", arguments: { command: "npm test" } },
      ],
      stopReason: "toolUse",
      timestamp: now - 5000,
    },
    {
      role: "toolResult",
      toolCallId: "exec-1",
      toolName: "exec",
      isError: true,
      content:
        "\u001b[31mFAIL\u001b[0m src/sum.test.ts\n  expected 3, received 4\n\nTests  1 failed | 11 passed\n(Command exited with code 1)",
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "有一条测试没过，是 sum 多加了 1。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "跑测试",
          displayName: "跑测试",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "有一条测试没过",
          updatedAt: now,
        },
      ],
    },
  },
};

async function enterMetre(page) {
  if (pinkie) {
    // Registered in setup, i.e. after lib.mjs' own init script, so Metre wins over "project".
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
    });
    await page.goto(
      page.url().replace(/\/chat.*$/, `/chat?session=${encodeURIComponent(sessionKey)}`),
    );
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ timeout: 30_000 });
    return;
  }
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
  });
}

async function openExecStep(page) {
  const details = page.locator("details.pinkie-process").first();
  await details.waitFor({ timeout: 30_000 });
  if (!(await details.evaluate((node) => node.open))) {
    await details.locator(":scope > .pinkie-process__summary").click();
  }
  // In Pinkie mode the steps are folded into a tool group
  // (「● 运行了 1 个命令 ›」, .cle-run); the step stays hidden until it opens.
  const group = page.locator('.pinkie-process .cle-run[aria-expanded="false"]').first();
  if (await group.count()) {
    await group.click();
  }
  const step = page.locator(".pinkie-process .chat-tool-msg-collapse").first();
  await step.waitFor({ timeout: 30_000 });
  if (!(await step.locator(".chat-tool-msg-body").count())) {
    await step.locator(".chat-tool-msg-summary").click();
  }
  await page.locator(".pinkie-process .chat-tool-msg-body > .pk-mcmd").waitFor({ timeout: 30_000 });
}

await captureShots({
  name: "k6-metre-cmdout",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    if (pinkie) {
      await page.route(BLOCKED, (route) =>
        route.fulfill({
          status: 200,
          contentType: /\.css(?:\?|$)/.test(route.request().url()) ? "text/css" : "text/javascript",
          body: "",
        }),
      );
    }
  },
  async setup({ page }) {
    await page.getByText("有一条测试没过，是 sum 多加了 1。").waitFor({ timeout: 30_000 });
    await enterMetre(page);
    await openExecStep(page);
    const head = page.locator(".pk-mcmd");
    assert.equal(await head.count(), 1, "exactly one command header");
    assert.equal(await head.locator(".pk-mcmd__line").textContent(), "$ npm test");
    const status = head.locator(".pk-mcmd__status");
    assert.equal(await status.textContent(), "退出码 1");
    assert.equal(await status.getAttribute("data-kind"), "fail");
    assert.deepEqual(await head.locator(".pk-mcmd__btn").allTextContents(), [
      "复制命令",
      "复制输出",
    ]);
    const slot = await page.evaluate(() => {
      const d = Object.getOwnPropertyDescriptor(window.Pinkie ?? {}, "metreCmdout");
      return d ? (d.writable === false ? "native" : "legacy") : "missing";
    });
    assert.equal(slot, "native", "Pinkie.metreCmdout must be the native boot");
    // The fail colour comes from styles/metre-cmdout.css, not the blocked injection CSS.
    const display = await head.evaluate((node) => getComputedStyle(node).display);
    assert.equal(display, "flex", "metre-cmdout.css is applied");
  },
});
