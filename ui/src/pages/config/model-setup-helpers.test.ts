// K6-18 settings family: pure helpers ported from laolao-model-setup.js.
import { describe, expect, it } from "vitest";
import {
  capabilityBusyText,
  capabilityText,
  formatTokens,
  modelDisplay,
  needsKey,
  plainError,
  presetRegionLabel,
  providerMeta,
  testParams,
} from "./model-setup-helpers.ts";

describe("plainError", () => {
  it("passes through Chinese errors without the Error prefix", () => {
    expect(plainError(new Error("Error: 密钥不对"))).toBe("密钥不对");
    expect(plainError("网络超时了")).toBe("网络超时了");
  });

  it("never leaks an English/raw backend message", () => {
    expect(plainError(new Error("ECONNRESET at 10.0.0.1"))).toBe("操作没有完成，请稍后重试。");
    expect(plainError(null)).toBe("操作没有完成，请稍后重试。");
  });
});

describe("formatTokens", () => {
  it("uses exact M/K multiples and locale separators otherwise", () => {
    expect(formatTokens(0)).toBe("");
    expect(formatTokens(2_000_000)).toBe("2M");
    expect(formatTokens(64_000)).toBe("64K");
    expect(formatTokens(1234)).toBe("1,234");
  });
});

describe("provider display", () => {
  it("joins model count and key tail / missing key", () => {
    expect(providerMeta({ modelCount: 3, keyTail: "ab12" })).toBe("3 个模型 · 密钥 ab12");
    expect(providerMeta({ hasKey: true })).toBe("");
    expect(providerMeta({})).toBe("没有密钥");
  });

  it("labels preset regions", () => {
    expect(presetRegionLabel("cn")).toBe("国内");
    expect(presetRegionLabel("intl")).toBe("国外 · 可能要代理");
    expect(presetRegionLabel("custom")).toBe("自己填地址");
  });

  it("prefers the display name over the id", () => {
    expect(modelDisplay({ id: "gpt-x", name: "GPT X" })).toBe("GPT X");
    expect(modelDisplay({ id: "gpt-x", name: "gpt-x" })).toBe("gpt-x");
  });
});

describe("testParams", () => {
  it("omits an empty baseUrl and includes providerId when editing", () => {
    expect(testParams({ presetId: "openai", apiKey: "sk-x", baseUrl: "" })).toEqual({
      preset: "openai",
      providerId: undefined,
      apiKey: "sk-x",
    });
    expect(
      testParams({ presetId: "custom", providerId: "p1", apiKey: "k", baseUrl: "https://x/v1" }),
    ).toMatchObject({ baseUrl: "https://x/v1", providerId: "p1" });
  });

  it("requires a key only for a new provider", () => {
    expect(needsKey({ presetId: "x", apiKey: "  " }, false)).toBe(true);
    expect(needsKey({ presetId: "x", apiKey: "  " }, true)).toBe(false);
    expect(needsKey({ presetId: "x", apiKey: "k" }, false)).toBe(false);
  });
});

describe("capability toggles", () => {
  it("shows the matching busy and done text", () => {
    expect(capabilityBusyText("vision")).toBe("正在保存看图设置…");
    expect(capabilityBusyText("reasoning")).toBe("正在保存思考设置…");
    expect(capabilityText("vision", true, { id: "m1", name: "Model 1" })).toContain(
      "已打开「Model 1」的能看图片",
    );
    expect(capabilityText("vision", false, { id: "m1" })).toBe("已关闭「m1」的能看图片。");
    expect(capabilityText("reasoning", true, { id: "m1" })).toBe("已打开「m1」的思考支持。");
    expect(capabilityText("reasoning", false, { id: "m1" })).toBe("已关闭「m1」的思考支持。");
  });
});
