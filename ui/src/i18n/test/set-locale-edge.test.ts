// Control UI tests cover setLocale edge paths: no-op, failed loads and registered bundles.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorageMock } from "../../test-helpers/storage.ts";
import * as registry from "../lib/registry.ts";
import * as translate from "../lib/translate.ts";

describe("i18n setLocale edge paths", () => {
  beforeEach(async () => {
    vi.stubGlobal("localStorage", createStorageMock());
    vi.stubGlobal("navigator", { language: "en-US" } as Navigator);
    localStorage.clear();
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
    expect(translate.i18n.getLocale()).toBe("en");
    expect(localStorage.getItem("openclaw.i18n.locale")).toBeNull();
    spy.mockRestore();
  });

  it("logs and keeps the current locale when the lazy loader throws", async () => {
    vi.spyOn(registry, "loadLazyLocaleTranslation").mockRejectedValue(new Error("boom"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await translate.i18n.setLocale("es");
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
