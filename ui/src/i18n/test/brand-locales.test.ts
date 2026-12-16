// K4: verify rendered copy, not just the generated bundles or the brand helper in isolation.
import { importFreshModule } from "openclaw/plugin-sdk/test-fixtures";
import { afterEach, expect, it, vi } from "vitest";
import { createStorageMock } from "../../test-helpers/storage.ts";
import { SUPPORTED_LOCALES } from "../lib/registry.ts";
import type { TranslationMap } from "../lib/types.ts";

function* messages(bundle: TranslationMap, prefix = ""): Generator<[string, string]> {
  for (const [name, value] of Object.entries(bundle)) {
    const key = prefix + name;
    if (typeof value === "string") {
      yield [key, value];
    } else {
      yield* messages(value, key + ".");
    }
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(SUPPORTED_LOCALES)(
  "brands %s copy without changing technical names or inputs",
  async (locale) => {
    const storage = createStorageMock();
    storage.setItem("openclaw.i18n.locale", "en");
    vi.stubGlobal("localStorage", storage);

    // Read the requested bundle independently: the wrong lazy loader or English fallback must fail.
    const source = await importFreshModule<Record<string, TranslationMap>>(
      import.meta.url,
      `../locales/${locale}.ts`,
    );
    const bundle = source[locale.replace("-", "_")];
    if (!bundle) {
      throw new Error(`Missing ${locale} translation bundle`);
    }
    const original = new Map(messages(bundle));
    const { i18n, t } = await importFreshModule<typeof import("../lib/translate.ts")>(
      import.meta.url,
      `../lib/translate.ts?brand-locale=${locale}`,
    );
    await i18n.setLocale(locale);
    expect(i18n.getLocale()).toBe(locale);

    for (const [key, raw] of original) {
      if (raw.includes("OpenClaw")) {
        const expected = raw
          .replaceAll(/[\w$]+/gu, (word) => (word === "OpenClaw" ? "C.le." : word))
          .replaceAll("C.le..", "C.le.");
        expect(t(key), key).toBe(expected);
      }
    }
    expect(t("nodes.pairing.qrAlt")).toContain("C.le.");
    expect(t("subtitles.config")).toContain("openclaw.json");
    expect(t("subtitles.config")).toBe(original.get("subtitles.config"));
    const time = "OpenClaw / OpenClawKit / openclaw.json";
    const template = original.get("overview.stats.cronNext");
    expect(template).toContain("{time}");
    expect(t("overview.stats.cronNext", { time })).toBe(template?.replaceAll("{time}", time));
  },
);
