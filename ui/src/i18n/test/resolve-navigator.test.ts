// Control UI tests cover navigator language resolution for zh/pt/de/es and edge inputs.
import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, resolveNavigatorLocale } from "../lib/registry.ts";

describe("resolveNavigatorLocale (primary languages)", () => {
  it.each([
    ["zh", "zh-CN"],
    ["zh-CN", "zh-CN"],
    ["zh-SG", "zh-CN"],
    ["zh-Hans", "zh-CN"],
    ["zh-TW", "zh-TW"],
    ["zh-HK", "zh-TW"],
    ["pt", "pt-BR"],
    ["pt-PT", "pt-BR"],
    ["pt-BR", "pt-BR"],
    ["de", "de"],
    ["de-AT", "de"],
    ["es", "es"],
    ["es-MX", "es"],
  ])("maps %s to %s", (input, expected) => {
    expect(resolveNavigatorLocale(input)).toBe(expected);
  });

  it("is case-sensitive for the language prefix and falls back to default", () => {
    expect(resolveNavigatorLocale("DE")).toBe(DEFAULT_LOCALE);
    expect(resolveNavigatorLocale("ZH-CN")).toBe(DEFAULT_LOCALE);
  });

  it("maps zh-Hant (not TW/HK exactly) to zh-CN under current rules", () => {
    expect(resolveNavigatorLocale("zh-Hant")).toBe("zh-CN");
  });
});
