/* @vitest-environment jsdom */

// K6-17 page-warmup boot: native replacement for laolao-page-warmup.js.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installPageWarmup, type PageWarmup } from "./page-warmup-boot.ts";

let warmup: PageWarmup | null = null;

type Listener = () => void;

function makeTarget(extra: Record<string, unknown> = {}) {
  const listeners = new Map<string, Listener[]>();
  const idle: Listener[] = [];
  const target: Record<string, unknown> = {
    document,
    location: new URL("http://localhost:5173/overview"),
    navigator: {},
    requestIdleCallback: (cb: Listener) => {
      idle.push(cb);
      return 0;
    },
    addEventListener: (type: string, fn: Listener) =>
      listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    ...extra,
  };
  const flush = () => idle.splice(0).forEach((fn) => fn());
  return { target, listeners, flush };
}

const prefetched = () =>
  [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"]')].map((l) => l.href);

function sidebarWith(...paths: string[]): HTMLElement[] {
  const aside = document.createElement("aside");
  aside.className = "sidebar";
  document.body.append(aside);
  return paths.map((path) => {
    const a = document.createElement("a");
    a.href = `http://localhost:5173${path}`;
    aside.append(a);
    return a;
  });
}

afterEach(() => {
  warmup?.dispose();
  warmup = null;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("installPageWarmup", () => {
  it("returns null without a document", () => {
    expect(installPageWarmup({})).toBeNull();
  });

  it("warms a hovered same-origin static link with a low-priority prefetch hint", () => {
    const { target } = makeTarget();
    warmup = installPageWarmup(target as never);
    const [a] = sidebarWith("/config");
    a.dispatchEvent(new Event("pointerover", { bubbles: true }));
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="prefetch"]');
    expect(link?.href).toBe("http://localhost:5173/config");
    expect(link?.as).toBe("document");
    expect(link?.dataset.laolaoRouteWarmup).toBe("1");
    a.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(prefetched()).toHaveLength(1);
  });

  it("never warms chat/session routes, other origins, hashes or the current page", () => {
    const { target } = makeTarget();
    warmup = installPageWarmup(target as never);
    for (const href of [
      "http://localhost:5173/chat",
      "http://localhost:5173/config?session=abc",
      "http://other.test/x",
      "http://localhost:5173/config#top",
      "http://localhost:5173/overview",
      "http://localhost:5173/__openclaw__/a",
    ]) {
      warmup?.warmRoute(href);
    }
    expect(prefetched()).toEqual([]);
  });

  it("skips everything on constrained connections", () => {
    const { target } = makeTarget({ navigator: { connection: { saveData: true } } });
    warmup = installPageWarmup(target as never);
    warmup?.warmRoute("http://localhost:5173/config");
    expect(prefetched()).toEqual([]);
  });

  it("caps warmed routes at the default and at PinkieTuning warmup.maxRoutes", () => {
    const { target } = makeTarget();
    warmup = installPageWarmup(target as never);
    for (let i = 0; i < 12; i += 1) {
      warmup?.warmRoute(`http://localhost:5173/p${i}`);
    }
    expect(prefetched()).toHaveLength(8);
    warmup!.dispose();
    document.head.innerHTML = "";
    const tuned = makeTarget({
      PinkieTuning: {
        num: (key: string, fallback: number) => (key === "warmup.maxRoutes" ? 2 : fallback),
      },
    });
    warmup = installPageWarmup(tuned.target as never);
    for (let i = 0; i < 5; i += 1) {
      warmup?.warmRoute(`http://localhost:5173/q${i}`);
    }
    expect(prefetched()).toHaveLength(2);
  });

  it("idle start warms up to three likely sidebar routes and the mode art", () => {
    const modeAssets = vi.fn();
    const { target, flush } = makeTarget({ PinkieMotion: { modeAssets } });
    sidebarWith("/a", "/b", "/c", "/d", "/overview");
    warmup = installPageWarmup(target as never);
    flush();
    expect(prefetched()).toEqual([
      "http://localhost:5173/a",
      "http://localhost:5173/b",
      "http://localhost:5173/c",
    ]);
    expect(modeAssets.mock.calls.map((c) => c[0])).toEqual([
      "chat",
      "project",
      "thinking",
      "learning",
      "unrestricted",
    ]);
  });

  it("warms more routes the moment 进阶调节 raises the preload", () => {
    let idleRoutes = 1;
    const { target, listeners, flush } = makeTarget({
      PinkieTuning: {
        num: (key: string, fallback: number) =>
          key === "warmup.idleRoutes" ? idleRoutes : fallback,
      },
    });
    sidebarWith("/a", "/b", "/c");
    warmup = installPageWarmup(target as never);
    flush();
    expect(prefetched()).toHaveLength(1);
    idleRoutes = 3;
    const change = new CustomEvent("pinkie:tuning-change", {
      detail: { keys: ["warmup.idleRoutes"] },
    });
    for (const fn of listeners.get("pinkie:tuning-change") ?? []) {
      (fn as (event: Event) => void)(change);
    }
    flush();
    expect(prefetched()).toHaveLength(3);
  });

  it("warmup.idleRoutes = 0 disables the idle route warmup", () => {
    const { target, flush } = makeTarget({
      PinkieTuning: {
        num: (key: string, fallback: number) => (key === "warmup.idleRoutes" ? 0 : fallback),
      },
    });
    sidebarWith("/a");
    warmup = installPageWarmup(target as never);
    flush();
    expect(prefetched()).toEqual([]);
  });

  it("re-warms the mode art on laolao:modechange", () => {
    const modeAssets = vi.fn();
    const { target, listeners, flush } = makeTarget({ PinkieMotion: { modeAssets } });
    warmup = installPageWarmup(target as never);
    flush();
    modeAssets.mockClear();
    listeners.get("laolao:modechange")?.forEach((fn) => fn());
    flush();
    expect(modeAssets).toHaveBeenCalledTimes(5);
  });

  it("warms only the active mode art on Windows WebView2 instead of decoding all five modes", () => {
    const modeAssets = vi.fn();
    document.documentElement.dataset.pinkiePlatform = "windows";
    document.documentElement.setAttribute("data-laolao-mode", "project");
    try {
      const { target, flush } = makeTarget({ PinkieMotion: { modeAssets } });
      warmup = installPageWarmup(target as never);
      flush();
      expect(modeAssets.mock.calls.map((c) => c[0])).toEqual(["project"]);
    } finally {
      delete document.documentElement.dataset.pinkiePlatform;
      document.documentElement.removeAttribute("data-laolao-mode");
    }
  });

  it("falls back to setTimeout(420) when requestIdleCallback is missing", () => {
    const timers: Array<[Listener, number]> = [];
    const { target } = makeTarget({
      requestIdleCallback: undefined,
      setTimeout: (cb: Listener, ms: number) => timers.push([cb, ms]),
    });
    warmup = installPageWarmup(target as never);
    expect(timers.map(([, ms]) => ms)).toEqual([420]);
  });
});
