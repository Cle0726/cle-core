// Control UI tests cover registry helpers: supported locales and lazy loading.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  isSupportedLocale,
  loadLazyLocaleTranslation,
  resolveNavigatorLocale,
} from "../lib/registry.ts";

describe("SUPPORTED_LOCALES", () => {
  it("starts with the default locale and has no duplicates", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(SUPPORTED_LOCALES[0]).toBe(DEFAULT_LOCALE);
    expect(new Set(SUPPORTED_LOCALES).size).toBe(SUPPORTED_LOCALES.length);
  });

  it("contains 21 locales including en", () => {
    expect(SUPPORTED_LOCALES).toHaveLength(21);
    expect(SUPPORTED_LOCALES).toContain("zh-CN");
    expect(SUPPORTED_LOCALES).toContain("ru");
  });
});

describe("isSupportedLocale", () => {
  it.each(["en", "zh-CN", "zh-TW", "pt-BR", "ja-JP", "fa", "ru"])("accepts %s", (value) => {
    expect(isSupportedLocale(value)).toBe(true);
  });

  it.each(["", "xx", "EN", "zh", "pt", "en-US", "ja"])("rejects %j", (value) => {
    expect(isSupportedLocale(value)).toBe(false);
  });

  it("rejects null and undefined", () => {
    expect(isSupportedLocale(null)).toBe(false);
    expect(isSupportedLocale(undefined)).toBe(false);
  });
});

describe("resolveNavigatorLocale (remaining languages)", () => {
  it.each([
    ["ja", "ja-JP"],
    ["ko-KR", "ko"],
    ["fr-CA", "fr"],
    ["hi-IN", "hi"],
    ["ar-EG", "ar"],
    ["it-IT", "it"],
    ["tr-TR", "tr"],
    ["uk-UA", "uk"],
    ["id-ID", "id"],
    ["pl-PL", "pl"],
    ["th-TH", "th"],
    ["vi-VN", "vi"],
    ["nl-BE", "nl"],
    ["fa-IR", "fa"],
    ["ru-RU", "ru"],
  ])("maps %s to %s", (input, expected) => {
    expect(resolveNavigatorLocale(input)).toBe(expected);
  });

  it("falls back to the default locale for unknown or empty input", () => {
    expect(resolveNavigatorLocale("sv-SE")).toBe(DEFAULT_LOCALE);
    expect(resolveNavigatorLocale("")).toBe(DEFAULT_LOCALE);
    expect(resolveNavigatorLocale("en-US")).toBe(DEFAULT_LOCALE);
  });
});

describe("loadLazyLocaleTranslation", () => {
  it("returns null for the default locale", async () => {
    await expect(loadLazyLocaleTranslation("en")).resolves.toBeNull();
  });

  it.each(["de", "zh-CN", "pt-BR", "ja-JP"] as const)(
    "loads a translation map for %s",
    async (locale) => {
      const map = await loadLazyLocaleTranslation(locale);
      expect(map).not.toBeNull();
      expect(typeof map).toBe("object");
    },
  );

  it("loads every supported lazy locale", async () => {
    for (const locale of SUPPORTED_LOCALES.filter((l) => l !== DEFAULT_LOCALE)) {
      const map = await loadLazyLocaleTranslation(locale);
      expect(map, locale).toBeTruthy();
    }
  });
});
