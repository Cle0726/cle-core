/* @vitest-environment jsdom */

// K6 metre-cite boot: wiring + publishing contract replacing laolao-metre-cite.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreCite, type PublishedMetreCite } from "./metre-cite-boot.ts";
import type { MetreCite } from "./metre-cite-controller.ts";

let installed: MetreCite | null = null;

function makeTarget(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    document,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    requestAnimationFrame: (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0),
    cancelAnimationFrame: (id: number) => window.clearTimeout(id),
    innerWidth: 1000,
    innerHeight: 800,
    open: vi.fn(),
    ...extra,
  };
}

function install(target: Record<string, unknown>): MetreCite | null {
  installed = installMetreCite(target as never);
  return installed;
}

const published = (target: Record<string, unknown>) =>
  (target.Pinkie as { metreCite?: PublishedMetreCite } | undefined)?.metreCite;

beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.body.innerHTML = "";
});

afterEach(() => {
  installed?.stop();
  installed = null;
});

describe("installMetreCite", () => {
  it("publishes the injection's surface on a new Pinkie namespace", () => {
    const target = makeTarget();
    expect(install(target)).not.toBeNull();
    const api = published(target);
    expect(api && Object.keys(api).toSorted()).toEqual(["card", "openUrl", "paint", "sourcesFor"]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(api?.card).toBeNull();
    expect(Object.getOwnPropertyDescriptor(target.Pinkie, "metreCite")).toMatchObject({
      enumerable: true,
      configurable: true,
      writable: false,
    });
  });

  it("keeps an existing Pinkie namespace and starts on its shared observer", () => {
    const watch = vi.fn(() => ({ disconnect: vi.fn() }));
    const pinkie = { domWatch: { watch }, other: 1 };
    const target = makeTarget({ Pinkie: pinkie });
    install(target);
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie.other).toBe(1);
    expect(watch).toHaveBeenCalledWith(
      ".pinkie-sources, .pinkie-cite, .pk-mcite-row, #pk-mcite-card",
      expect.any(Function),
      { immediate: true },
    );
  });

  it("exposes the live hover card through the published getter", () => {
    const target = makeTarget();
    const cite = install(target);
    const api = published(target);
    expect(api?.card).toBe(cite?.card);
    expect(api?.openUrl("https://a.example/")).toBe("tab");
    expect(target.open).toHaveBeenCalledWith("https://a.example/", "_blank", "noopener");
  });

  it("is inert when a legacy injection already owns Pinkie.metreCite", () => {
    const legacy = Object.freeze({});
    const target = makeTarget({ Pinkie: { metreCite: legacy } });
    expect(install(target)).toBeNull();
    expect(published(target)).toBe(legacy);
  });

  it("is inert without a document or with a non-object Pinkie", () => {
    expect(install(makeTarget({ document: undefined }))).toBeNull();
    const target = makeTarget({ Pinkie: "nope" });
    expect(install(target)).toBeNull();
    expect(target.Pinkie).toBe("nope");
  });

  it("does not publish twice", () => {
    const target = makeTarget();
    install(target);
    const first = published(target);
    const second = installMetreCite(target as never);
    expect(second).toBeNull();
    expect(published(target)).toBe(first);
  });
});
