import { describe, expect, it } from "vitest";
import { decideUpstreamAction, esc, modelLabel } from "./metre-engine-upstream.js";
import type { UpstreamRow } from "./metre-engine-upstream.js";

describe("esc", () => {
  it("escapes all five HTML-sensitive characters", () => {
    expect(esc(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });

  it("leaves ordinary text unchanged", () => {
    expect(esc("hello world")).toBe("hello world");
  });

  it("coerces null/undefined to an empty string", () => {
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
  });

  it("coerces a non-string value via String()", () => {
    expect(esc(42)).toBe("42");
  });
});

describe("modelLabel", () => {
  it("drops a provider/route prefix and keeps only the last segment", () => {
    expect(modelLabel("mm/aws-quick/claude-opus-4-6")).toBe("Claude Opus 4.6");
  });

  it("drops an 8-digit date tail", () => {
    expect(modelLabel("claude-opus-4-6-20260514")).toBe("Claude Opus 4.6");
  });

  it("joins adjacent 1-2 digit segments into a dotted version number", () => {
    expect(modelLabel("gemini-3-5-flash")).toBe("Gemini 3.5 Flash");
  });

  it("upper-cases known acronyms", () => {
    expect(modelLabel("gpt-5-oss")).toBe("GPT 5 OSS");
    expect(modelLabel("glm-4-ai")).toBe("GLM 4 AI");
  });

  it("title-cases unknown segments", () => {
    expect(modelLabel("deepseek-chat")).toBe("Deepseek Chat");
  });

  it("leaves a segment starting with a digit as-is (no title-casing applied)", () => {
    expect(modelLabel("model-4x")).toBe("Model 4x");
  });

  it("returns an empty string for an empty, null, or undefined slug", () => {
    expect(modelLabel("")).toBe("");
    expect(modelLabel(null)).toBe("");
    expect(modelLabel(undefined)).toBe("");
  });

  it("trims surrounding whitespace before splitting the route", () => {
    expect(modelLabel("  mm/claude-opus-4-6  ")).toBe("Claude Opus 4.6");
  });

  it("returns an empty string for a slug that is only a trailing slash", () => {
    expect(modelLabel("mm/")).toBe("");
  });
});

describe("decideUpstreamAction", () => {
  it("returns back-to-own when the row is the gateway row and its driver row exists", () => {
    const rows: UpstreamRow[] = [
      { id: "pinkie-row", upstream: "pinkie", driver: "own-row" },
      { id: "own-row" },
    ];
    expect(decideUpstreamAction(rows[0]!, rows)).toEqual({
      kind: "back-to-own",
      targetId: "own-row",
    });
  });

  it("returns none when the gateway row's driver row is not present", () => {
    const rows: UpstreamRow[] = [{ id: "pinkie-row", upstream: "pinkie", driver: "missing-row" }];
    expect(decideUpstreamAction(rows[0]!, rows)).toEqual({ kind: "none" });
  });

  it("returns switch with targetReady true when the switch target row exists", () => {
    const rows: UpstreamRow[] = [
      { id: "codex-row", switchable: { to: "pinkie-row" } },
      { id: "pinkie-row" },
    ];
    expect(decideUpstreamAction(rows[0]!, rows)).toEqual({
      kind: "switch",
      targetId: "pinkie-row",
      targetReady: true,
    });
  });

  it("returns switch with targetReady false when the switch target row is missing", () => {
    const rows: UpstreamRow[] = [{ id: "codex-row", switchable: { to: "not-there" } }];
    expect(decideUpstreamAction(rows[0]!, rows)).toEqual({
      kind: "switch",
      targetId: "not-there",
      targetReady: false,
    });
  });

  it("returns disabled with the reason when there is no switch target but a why", () => {
    const rows: UpstreamRow[] = [{ id: "codex-row", switchable: { why: "没有配置密钥" } }];
    expect(decideUpstreamAction(rows[0]!, rows)).toEqual({ kind: "disabled", why: "没有配置密钥" });
  });

  it("returns none when there is neither a switch target nor a reason", () => {
    const rows: UpstreamRow[] = [{ id: "codex-row", switchable: {} }];
    expect(decideUpstreamAction(rows[0]!, rows)).toEqual({ kind: "none" });
  });

  it("returns none when the row has no switchable field at all (older engine list)", () => {
    const rows: UpstreamRow[] = [{ id: "codex-row" }];
    expect(decideUpstreamAction(rows[0]!, rows)).toEqual({ kind: "none" });
  });
});
