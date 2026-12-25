import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { stats } from "../dom-watch/dom-watch.ts";
import { createPinkieMotion } from "../motion-boot.ts";
import { installSplashFx } from "./splash-fx-boot.ts";
import { createBrowserSplashFxEnv, mountSplashFx } from "./splash-fx.ts";
import { disposeSplashProgressOwnership } from "./splash-progress-ownership.ts";
import css from "../../styles/boot/748-splash.css?inline";

it.each([
  [390, "light"],
  [820, "dark"],
] as const)(
  "gives the FX width painter sole visual ownership at %ipx / %s",
  async (width, theme) => {
    await page.viewport(width, 800);
    const oldTheme = document.documentElement.getAttribute("data-theme-mode");
    document.documentElement.setAttribute("data-theme-mode", theme);
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const splash = document.createElement("div");
    splash.id = "laolao-splash";
    splash.className = "laolao-splash";
    splash.innerHTML = `
    <div class="laolao-splash__content">
      <div class="laolao-splash__progress-shell" role="progressbar">
        <div id="laolao-splash-fill" class="laolao-splash__progress-fill"></div>
      </div>
      <span id="laolao-splash-percentage"></span>
    </div>`;
    document.body.append(splash);
    const fill = splash.querySelector<HTMLElement>("#laolao-splash-fill")!;
    const track = splash.querySelector<HTMLElement>('[role="progressbar"]')!;
    const label = splash.querySelector<HTMLElement>("#laolao-splash-percentage")!;
    const legacyFx = {};
    const root = { document, PinkieSplashFx: legacyFx };
    try {
      const created = stats().createdObservers;
      expect(installSplashFx(root)).toBeNull();
      expect(installSplashFx(root)).toBeNull();
      expect(stats().createdObservers).toBe(created + 1);
      expect(root.PinkieSplashFx).toBe(legacyFx);
      const motion = createPinkieMotion();
      motion.progress(fill, label, track, 50);
      // The static CSS painter uses a percentage transform, not a pixel width.
      expect(fill.style.transform).toBe("scaleX(0.5)");
      // Both FX owners switch to pixel width and publish this existing class.
      fill.style.width = "170px";
      splash.classList.add("laolao-splash--fx");
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      expect(getComputedStyle(fill).transform).toBe("none");
      expect(fill.getBoundingClientRect().width).toBeCloseTo(170, 1);

      // The old motion writer can still update the same inline transform.
      fill.style.transform = "scaleX(0.63)";
      track.setAttribute("aria-valuenow", "63");
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      expect(getComputedStyle(fill).transform).toBe("none");
      expect(fill.getBoundingClientRect().width).toBeCloseTo(170, 1);
      motion.progress(fill, label, track, 75);
      expect(fill.style.transform).toBe("");
      expect(track.getAttribute("aria-valuenow")).toBe("75");
      splash.classList.remove("laolao-splash--fx");
      fill.style.removeProperty("width");
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      expect(fill.style.transform).toBe("scaleX(0.75)");
      await expect
        .poll(() => fill.getBoundingClientRect().width / track.clientWidth)
        .toBeCloseTo(0.75, 2);
      // Abort releases the observer, so unrelated later class/style writes
      // cannot be captured by the retired startup painter.
      splash.classList.add("laolao-splash--fx");
      fill.style.transform = "scaleX(0.9)";
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      expect(fill.style.transform).toBe("scaleX(0.9)");
    } finally {
      window.dispatchEvent(new Event("laolao:splash-cleared"));
      splash.remove();
      style.remove();
      if (oldTheme === null) {
        document.documentElement.removeAttribute("data-theme-mode");
      } else {
        document.documentElement.setAttribute("data-theme-mode", oldTheme);
      }
    }
  },
);

it.each(["dispose", "removed", "cleared"] as const)(
  "releases the static-only observer on %s without ever mounting FX",
  async (end) => {
    const host = document.createElement("div");
    host.id = "laolao-splash";
    host.className = "laolao-splash";
    host.innerHTML = '<div class="laolao-splash__progress-fill"></div>';
    document.body.append(host);
    const fill = host.firstElementChild as HTMLElement;
    try {
      const count = stats().createdObservers;
      const root = { document, PinkieSplashFx: {} };
      expect(installSplashFx(root)).toBeNull();
      expect(stats().createdObservers).toBe(count + 1);
      fill.style.transform = "scaleX(0.42)";
      await Promise.resolve();
      expect(fill.style.transform).toBe("scaleX(0.42)");
      if (end === "dispose") {
        disposeSplashProgressOwnership(host);
      } else if (end === "removed") {
        host.remove();
      } else {
        window.dispatchEvent(new Event("laolao:splash-cleared"));
      }
      await Promise.resolve();
      if (!host.isConnected) {
        document.body.append(host);
      }
      host.classList.add("laolao-splash--fx");
      fill.style.transform = "scaleX(0.7)";
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      expect(fill.style.transform).toBe("scaleX(0.7)");
    } finally {
      window.dispatchEvent(new Event("laolao:splash-cleared"));
      host.remove();
    }
  },
);

it("keeps blur on the first paint and completes the CSS-only focus when WebGL is unavailable", async () => {
  await page.viewport(820, 800);
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const host = document.createElement("div");
  host.className = "laolao-splash";
  host.innerHTML = `
    <div class="laolao-splash__progress-shell">
      <div class="laolao-splash__progress-fill"></div>
    </div>
    <span class="laolao-splash__message">正在打开</span>`;
  document.body.append(host);
  try {
    // Real browser styling, with the actual FX module's unsupported path.
    const env = createBrowserSplashFxEnv(window, document);
    expect(
      mountSplashFx({ ...env, canvas: { ...env.canvas, isWebglAvailable: () => false } }, { host }),
    ).toBeNull();
    expect(host.classList.contains("laolao-splash--fx")).toBe(false);
    expect(host.querySelector("canvas")).toBeNull();
    const focus = host
      .getAnimations({ subtree: true })
      .find((animation) => (animation as CSSAnimation).animationName === "laolao-splash-focus")!;
    expect(focus).toBeDefined();
    focus.pause();
    const effect = focus.effect!;
    expect(effect.getTiming().delay).toBe(700);
    expect(effect.getTiming().duration).toBe(900);
    const filterAt = (time: number) => {
      focus.currentTime = time;
      return getComputedStyle(host, "::after").filter;
    };
    expect(filterAt(0)).toContain("blur(18px)");
    expect(filterAt(699)).toContain("blur(18px)");
    const midway = Number(/blur\(([\d.]+)px\)/.exec(filterAt(1150))?.[1]);
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(18);
    expect(filterAt(1600)).toContain("blur(0px)");
    expect(host.classList.contains("laolao-splash--fx")).toBe(false);
  } finally {
    host.remove();
    style.remove();
  }
});
