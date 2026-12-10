// Run with: node --import tsx tools/pr-shots/n3a-immersion-boot.mjs --out shots
// N3a: native immersion + native-rpc boots (ui/src/lib/immersion-boot.ts,
// ui/src/lib/native-rpc-boot.ts), installed through ui/src/boot/821-native-rpc-immersion.ts.
//
// Both legacy injections are blocked, so anything immersion does on the page can
// only come from the native boot. Visible proof: CommonMark leaves `**能合并：**明天`
// as literal asterisks (closing `**` after CJK punctuation is not right-flanking);
// the native immersion tick repairs it into <strong>.
import { captureShots } from "./lib.mjs";

const now = Date.now();

const scenario = {
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "这个分支今天能合并吗？" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "结论是**能合并：**明天上线，测试已全部通过。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
};

await captureShots({
  name: "n3a-immersion-boot",
  route: "chat",
  scenario,
  async setup({ page }) {
    // Blocked legacy injection files (200, empty body).
    await page.route(/\/laolao-(?:immersion|native)\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
    );
    await page.reload();
    await page.getByText("这个分支今天能合并吗？", { exact: true }).waitFor({ timeout: 30_000 });
    const owners = await page.evaluate(() => {
      const imm = Object.getOwnPropertyDescriptor(window, "__pinkieImmersion");
      const rpc = Object.getOwnPropertyDescriptor(window, "pinkieNative");
      const reply = Object.getOwnPropertyDescriptor(window, "__pinkieNativeReply");
      return {
        immersion: Boolean(imm) && imm.writable === false,
        pinkieNative: typeof rpc?.get === "function",
        nativeReply: typeof reply?.get === "function",
      };
    });
    if (!owners.immersion || !owners.pinkieNative || !owners.nativeReply) {
      throw new Error(`native N3a boots not installed: ${JSON.stringify(owners)}`);
    }
    await page
      .locator(".chat-thread .chat-text strong")
      .filter({ hasText: "能合并：" })
      .waitFor({ state: "visible", timeout: 15_000 });
  },
});
