// Control UI tests cover the metre-allow boot wiring guards.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreAllow } from "./metre-allow-boot.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

function makeTarget(extra: Record<string, unknown> = {}) {
  return {
    document,
    console: { warn: vi.fn() },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    ...extra,
  } as Record<string, unknown> & {
    document?: Document;
  };
}

describe("installMetreAllow", () => {
  it("returns null without a document", () => {
    expect(installMetreAllow({} as never)).toBeNull();
  });

  it("returns null when Pinkie is a non-object value", () => {
    expect(installMetreAllow(makeTarget({ Pinkie: "nope" }))).toBeNull();
  });

  it("stays inert when a legacy injection already owns metreAllow", () => {
    const legacy = { reload: vi.fn() };
    const target = makeTarget({ Pinkie: { metreAllow: legacy } });
    expect(installMetreAllow(target)).toBeNull();
    expect((target.Pinkie as { metreAllow: unknown }).metreAllow).toBe(legacy);
  });

  it("installs, creating Pinkie and publishing reload", () => {
    const target = makeTarget();
    const allow = installMetreAllow(target);
    expect(allow).not.toBeNull();
    const pinkie = target.Pinkie as { metreAllow: { reload: unknown } };
    expect(pinkie.metreAllow.reload).toBe(allow?.reload);
  });

  it("reuses an existing Pinkie object", () => {
    const pinkie: Record<string, unknown> = {};
    const target = makeTarget({ Pinkie: pinkie });
    installMetreAllow(target);
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie.metreAllow).toBeTruthy();
  });
});
