import { describe, expect, it } from "vitest";
import {
  BIQI_NOTICE_RULES,
  BIQI_PLAIN_REPLIES,
  cleanNoticeText,
  isBiqiAgentFailedBubble,
  isBiqiFailureCardText,
  isBiqiModelFailure,
  isBiqiToolFailureNotice,
  isBiqiWarningBubble,
  translateBiqiNotice,
} from "./biqi-notices.ts";

describe("K6-15b biqi-notices pure engine", () => {
  it("has 28 rules index-aligned with the 28 plain replies", () => {
    expect(BIQI_NOTICE_RULES).toHaveLength(28);
    expect(BIQI_PLAIN_REPLIES).toHaveLength(28);
  });

  it("cleans the log tail and leading warning marks", () => {
    expect(cleanNoticeText("⚠️ Rate-limited — ready in ~5s  Logs: openclaw logs --follow")).toBe(
      "Rate-limited — ready in ~5s",
    );
    expect(cleanNoticeText("  ❌ Bad thing  ")).toBe("Bad thing");
    expect(cleanNoticeText("")).toBe("");
  });

  it("translates with a captured number (Pinkie and Metre voices)", () => {
    expect(translateBiqiNotice("Rate-limited — ready in ~5s")).toBe(
      "模型那边要碧琪先歇 5 秒，马上就能继续。",
    );
    expect(translateBiqiNotice("Rate-limited — ready in ~2 min")).toBe(
      "模型那边要碧琪先歇大约 2 分钟，之后再继续。",
    );
    expect(translateBiqiNotice("Rate-limited — ready in ~5s", { mode: "metre" })).toBe(
      "模型限流，约 5 秒后可以继续。",
    );
  });

  it("picks the most specific rule (no-auth before 429)", () => {
    expect(translateBiqiNotice("no auth available 429")).toBe(
      "这个模型现在用不了：模型那边没有可用的账号，等也不会好。在输入框右下角换一个模型再发吧。",
    );
    expect(translateBiqiNotice("429 too many requests")).toBe(
      "模型那边排队的人太多了，碧琪被请到队尾。过一会儿再试就好。",
    );
  });

  it("translates a representative rule set verbatim", () => {
    expect(translateBiqiNotice("Gateway is restarting")).toBe(
      "碧琪的后台正在重启，几秒钟就回来，稍等再发～",
    );
    expect(translateBiqiNotice("insufficient quota")).toBe(
      "这个模型的额度用完啦。换一个模型，或者给它充点能量再来。",
    );
    expect(translateBiqiNotice("invalid api key")).toBe(
      "模型的钥匙对不上（密钥错了或过期了）。去设置里换一把新钥匙吧。",
    );
    expect(translateBiqiNotice("context_length_exceeded")).toBe(
      "这段对话太长啦，碧琪一口装不下。先整理一下（容量圈里的「手动整理」）再继续吧。",
    );
    expect(translateBiqiNotice("ECONNRESET")).toBe(
      "网络断了一下，碧琪没够着模型。看看网络或代理，再发一次。",
    );
    expect(translateBiqiNotice("File too large. Maximum size is 12 MB")).toBe(
      "文件太大啦，碧琪最多只能抱 12 MB 的。",
    );
  });

  it("leaves already-Chinese notices and unrelated text alone", () => {
    expect(translateBiqiNotice("碧琪已经完成了")).toBeNull();
    // A generic English error falls back to the generic notice (as in the injection).
    expect(translateBiqiNotice("nothing to see here")).toBe(
      "碧琪这里碰到一点小状况，没能做完。点「原文」能看到具体信息。",
    );
    expect(translateBiqiNotice("Rate-limited — ready in ~5s", { fallback: false })).not.toBeNull();
    expect(translateBiqiNotice("something odd happened", { fallback: false })).toBeNull();
  });

  it("uses the fallback line for English errors when fallback is allowed", () => {
    expect(translateBiqiNotice("Weird failure happened")).toBe(
      "碧琪这里碰到一点小状况，没能做完。点「原文」能看到具体信息。",
    );
    expect(translateBiqiNotice("Weird failure happened", { mode: "metre" })).toBe(
      "这一步出错了，没有做完。点「原文」看具体信息。",
    );
  });

  it("handles the Agent failed before reply special case", () => {
    expect(translateBiqiNotice("Agent failed before reply: boom")).toContain("碧琪还没来得及回话");
    expect(translateBiqiNotice("Agent failed before reply: boom", { mode: "metre" })).toContain(
      "还没开始回复就出错了",
    );
  });

  it("detects duplicate model-failure banners and failure cards", () => {
    expect(isBiqiModelFailure("429 too many requests")).toBe(true);
    expect(isBiqiModelFailure("network cable unplugged")).toBe(false);
    expect(isBiqiFailureCardText("这次回复没能完成，请重试")).toBe(true);
    expect(isBiqiFailureCardText("普通消息")).toBe(false);
  });

  it("only treats ⚠️ system bubbles as translatable", () => {
    expect(isBiqiWarningBubble("⚠️ Gateway is restarting")).toBe(true);
    expect(isBiqiWarningBubble("普通回复")).toBe(false);
    expect(isBiqiAgentFailedBubble("⚠️ Agent failed before reply: x")).toBe(true);
    expect(isBiqiAgentFailedBubble("⚠️ Gateway is restarting")).toBe(false);
  });

  it("recognizes and translates raw tool-execution failure notices even with Chinese paths", () => {
    const raw =
      '⚠️ 🛠️ Exec failed: `search "前站|后站" in 2>/dev/null -> show first 10 lines (in /Volumes/w w w/技能大赛)`';
    expect(isBiqiToolFailureNotice(raw)).toBe(true);
    expect(isBiqiToolFailureNotice("Exec failed (abc, code 1)")).toBe(true);
    expect(isBiqiToolFailureNotice("普通中文提示")).toBe(false);
    expect(translateBiqiNotice(raw)).toBe("碧琪刚才用工具时碰了点小状况，换个法子试试就好。");
    expect(translateBiqiNotice(raw, { mode: "metre" })).toBe("刚才有一步工具调用没有成功。");
    expect(translateBiqiNotice("Command error in /Volumes/技能大赛/demo.js")).toBe(
      "碧琪这里碰到一点小状况，没能做完。点「原文」能看到具体信息。",
    );
    expect(translateBiqiNotice("无法打开 demo.js")).toBeNull();
  });
});
