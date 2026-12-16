// Control UI tests cover setLocale edge paths: no-op, failed loads and registered bundles.
import { importFreshModule } from "openclaw/plugin-sdk/test-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorageMock } from "../../test-helpers/storage.ts";
import * as registry from "../lib/registry.ts";

describe("i18n setLocale edge paths", () => {
  let translate: typeof import("../lib/translate.ts");
  let importCase = 0;

  beforeEach(async () => {
    vi.stubGlobal("localStorage", createStorageMock());
    vi.stubGlobal("navigator", { language: "en-US" } as Navigator);
    localStorage.clear();
    // A previously loaded locale bypasses the loader, even after switching back to English.
    translate = await importFreshModule<typeof translate>(
      import.meta.url,
      `../lib/translate.ts?set-locale-edge=${++importCase}`,
    );
    await translate.i18n.setLocale("en");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("does not notify when setting the current locale again", async () => {
    const seen: string[] = [];
    const unsubscribe = translate.i18n.subscribe((locale) => seen.push(locale));
    await translate.i18n.setLocale("en");
    unsubscribe();
    expect(seen).toEqual([]);
  });

  it("keeps the current locale when the lazy loader returns null", async () => {
    const spy = vi.spyOn(registry, "loadLazyLocaleTranslation").mockResolvedValue(null);
    await translate.i18n.setLocale("fr");
    expect(spy).toHaveBeenCalledWith("fr");
    expect(translate.i18n.getLocale()).toBe("en");
    expect(localStorage.getItem("openclaw.i18n.locale")).toBeNull();
    spy.mockRestore();
  });

  it("logs and keeps the current locale when the lazy loader throws", async () => {
    const loader = vi
      .spyOn(registry, "loadLazyLocaleTranslation")
      .mockRejectedValue(new Error("boom"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await translate.i18n.setLocale("es");
    expect(loader).toHaveBeenCalledWith("es");
    expect(translate.i18n.getLocale()).toBe("en");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("uses a registered bundle without invoking the lazy loader", async () => {
    const spy = vi.spyOn(registry, "loadLazyLocaleTranslation");
    translate.i18n.registerTranslation("it", { hello: "Ciao" } as never);
    await translate.i18n.setLocale("it");
    expect(translate.i18n.getLocale()).toBe("it");
    expect(translate.i18n.t("hello")).toBe("Ciao");
    expect(spy).not.toHaveBeenCalled();
  });

  it("treats an empty-string param as missing and keeps the placeholder", () => {
    translate.i18n.registerTranslation("en", { greet: "Hi {name}" } as never);
    expect(translate.i18n.t("greet", { name: "" })).toBe("Hi {name}");
  });
});
