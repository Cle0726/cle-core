// Control UI tests cover locale resolution, subscriptions and brand text in translate.
import { importFreshModule } from "openclaw/plugin-sdk/test-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorageMock } from "../../test-helpers/storage.ts";
import { resolveNavigatorLocale } from "../lib/registry.ts";

describe("resolveNavigatorLocale", () => {
  it.each([
    ["zh-TW", "zh-TW"],
    ["zh-HK", "zh-TW"],
    ["zh-CN", "zh-CN"],
    ["zh", "zh-CN"],
    ["pt-PT", "pt-BR"],
    ["de-AT", "de"],
    ["es-MX", "es"],
    ["ja", "ja-JP"],
    ["ko-KR", "ko"],
    ["fr-CA", "fr"],
    ["ru-RU", "ru"],
    ["en-GB", "en"],
    ["", "en"],
    ["xx-YY", "en"],
  ])("maps %s to %s", (lang, expected) => {
    expect(resolveNavigatorLocale(lang)).toBe(expected);
  });
});

describe("i18n manager extras", () => {
  let translate: typeof import("../lib/translate.ts");
  let importCase = 0;

  beforeEach(async () => {
    vi.stubGlobal("localStorage", createStorageMock());
    vi.stubGlobal("navigator", { language: "en-US" } as Navigator);
    localStorage.clear();
    // Registered translations replace entire bundles. Do not leak test copy to the shared worker.
    translate = await importFreshModule<typeof translate>(
      import.meta.url,
      `../lib/translate.ts?extra=${++importCase}`,
    );
    await translate.i18n.setLocale("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("notifies subscribers on locale change and stops after unsubscribe", async () => {
    const seen: string[] = [];
    const unsubscribe = translate.i18n.subscribe((locale) => seen.push(locale));
    await translate.i18n.setLocale("de");
    unsubscribe();
    await translate.i18n.setLocale("fr");
    expect(seen).toEqual(["de"]);
  });

  it("persists the chosen locale to localStorage", async () => {
    await translate.i18n.setLocale("ja-JP");
    expect(localStorage.getItem("openclaw.i18n.locale")).toBe("ja-JP");
  });

  it("returns the key when the path points at a non-string node", () => {
    expect(translate.t("chat")).toBe("chat");
  });

  it("returns the key when the path descends past a string leaf", () => {
    translate.i18n.registerTranslation("en", { a: "leaf" } as never);
    expect(translate.t("a.b.c")).toBe("a.b.c");
  });

  it("keeps unknown placeholders and fills known ones", () => {
    translate.i18n.registerTranslation("en", { greet: "Hi {name}, {missing}" } as never);
    expect(translate.t("greet", { name: "Cle" })).toBe("Hi Cle, {missing}");
  });

  it("applies brand text to translations but not to params", () => {
    translate.i18n.registerTranslation("en", { b: "Welcome to OpenClaw {who}" } as never);
    expect(translate.t("b", { who: "OpenClaw" })).toBe("Welcome to C.le. OpenClaw");
  });
});
