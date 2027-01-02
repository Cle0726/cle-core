// K6-15b: planner-level tests (no DOM, no observer).
import { describe, expect, it } from "vitest";
import { createBiqiNoticesController, type BiqiNoticeInput } from "./biqi-notices-controller.ts";

function notice(
  key: string,
  rawText: string,
  extra: Partial<BiqiNoticeInput> = {},
): BiqiNoticeInput {
  return { key, rawText, kind: "notice", ...extra };
}

describe("K6-15b biqi-notices planner", () => {
  it("plans a rewrite for an error box but not for a plain warning", () => {
    const planner = createBiqiNoticesController();
    const err = planner.plan(notice("e", "Gateway is restarting", { kind: "error" }));
    expect(err.text).toContain("碧琪的后台正在重启");
    expect(err.raw).toBe("Gateway is restarting");
    expect(err.hideDuplicate).toBe(false);
    const warn = planner.plan(notice("w", "Rate-limited — ready in ~5s", { kind: "notice" }));
    expect(warn.text).toContain("5 秒");
  });

  it("uses the title attribute as the raw source when present", () => {
    const planner = createBiqiNoticesController();
    const decision = planner.plan(
      notice("t", "translated already", { title: "⚠️ insufficient quota" }),
    );
    expect(decision.text).toContain("额度用完");
    expect(decision.raw).toBe("insufficient quota");
  });

  it("respects Metre mode via getMode", () => {
    const planner = createBiqiNoticesController({ getMode: () => "metre" });
    expect(planner.plan(notice("m", "Gateway is restarting")).text).toBe(
      "后台正在重启，几秒后再发。",
    );
  });

  it("hides a model-failure banner only when the failure card is present", () => {
    const planner = createBiqiNoticesController();
    const raw = "429 too many requests";
    const hidden = planner.plan(
      notice("b", "这次回复没能完成，请重试", {
        kind: "error",
        title: raw,
        isChatErrorBanner: true,
      }),
    );
    expect(hidden.hideDuplicate).toBe(true);
    const kept = planner.plan(
      notice("b2", "普通消息", { kind: "error", title: raw, isChatErrorBanner: true }),
    );
    expect(kept.hideDuplicate).toBe(false);
    const notBanner = planner.plan(
      notice("b3", "这次回复没能完成，请重试", { kind: "error", title: raw }),
    );
    expect(notBanner.hideDuplicate).toBe(false);
    const toolBanner = planner.plan(
      notice("b4", '⚠️ 🛠️ Exec failed: `search "前站|后站" (in /Volumes/技能大赛)`', {
        kind: "error",
        isChatErrorBanner: true,
      }),
    );
    expect(toolBanner.hideDuplicate).toBe(true);
    expect(toolBanner.text).toBe("碧琪刚才用工具时碰了点小状况，换个法子试试就好。");
  });

  it("plans a warning bubble with fallback only for Agent failed before reply", () => {
    const planner = createBiqiNoticesController();
    const agent = planner.plan({
      key: "a",
      rawText: "⚠️ Agent failed before reply: boom",
      kind: "bubble",
    });
    expect(agent.agentFailed).toBe(true);
    expect(agent.text).toContain("碧琪还没来得及回话");
    const normal = planner.plan({
      key: "n",
      rawText: "⚠️ Gateway is restarting",
      kind: "bubble",
    });
    expect(normal.agentFailed).toBe(false);
    expect(normal.text).toContain("后台正在重启");
  });

  it("leaves non-warning bubbles untouched", () => {
    const planner = createBiqiNoticesController();
    const decision = planner.plan({ key: "x", rawText: "Gateway is restarting", kind: "bubble" });
    // The injection only rewrites bubbles starting with ⚠️.
    expect(decision.agentFailed).toBe(false);
    expect(decision.text).toBeNull();
  });

  it("plans many inputs in order", () => {
    const planner = createBiqiNoticesController();
    const decisions = planner.planAll([
      notice("1", "Gateway is restarting"),
      notice("2", "insufficient quota"),
    ]);
    expect(decisions.map((d) => d.key)).toEqual(["1", "2"]);
    expect(decisions[1].text).toContain("额度用完");
  });
});
