import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { withFirstPersonPartials } from "./first-person-partial.js";

const enabled = {
  plugins: { entries: { "pinkie-first-person-renderer": { enabled: true } } },
} as OpenClawConfig;

function feed(params: { cfg: OpenClawConfig; channel: string; sessionKey?: string }, full: string) {
  const shown: string[] = [];
  const wrapped = withFirstPersonPartials((payload: { text?: string }) => {
    shown.push(payload.text ?? "");
  }, params)!;
  for (let end = 1; end <= full.length; end += 1) {
    void wrapped({ text: full.slice(0, end) });
  }
  return shown;
}

describe("first-person partial replies", () => {
  it("renders streamed Feishu text without ever rewriting what was already shown", () => {
    const shown = feed({ cfg: enabled, channel: "feishu" }, "我帮你看看。我们走「我不去」。");
    for (let i = 1; i < shown.length; i += 1) {
      expect(shown[i]!.startsWith(shown[i - 1]!)).toBe(true);
    }
    expect(shown.at(-1)).toBe("碧琪帮你看看。我们走「我不去」。");
  });

  it("leaves other channels, Metre and installs without the renderer untouched", () => {
    for (const params of [
      { cfg: enabled, channel: "qqbot" },
      { cfg: enabled, channel: "feishu", sessionKey: "agent:metre:main" },
      { cfg: {} as OpenClawConfig, channel: "feishu" },
    ]) {
      expect(feed(params, "我来了。").at(-1)).toBe("我来了。");
    }
  });
});
