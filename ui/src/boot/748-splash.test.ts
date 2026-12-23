import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { install } from "./748-splash.ts";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("748 splash boot preserves the parser-provided shell contract", () => {
  it("ships exactly one splash before the app and keeps the legacy fragment guard", () => {
    const index = [
      resolve(process.cwd(), "ui/index.html"),
      resolve(process.cwd(), "index.html"),
    ].find(existsSync);
    expect(index).toBeDefined();
    const html = readFileSync(index!, "utf8");
    const page = new DOMParser().parseFromString(html, "text/html");
    const splash = page.querySelector<HTMLElement>('section[id="laolao-splash"]');
    expect(splash).not.toBeNull();
    // Product bundle.py inserts its fragment only when this literal is absent.
    expect(html.match(/id="laolao-splash"/g)).toHaveLength(1);
    expect(splash?.nextElementSibling?.tagName).toBe("OPENCLAW-APP");
    expect(splash?.getAttribute("aria-live")).toBe("polite");
    expect(splash?.getAttribute("aria-label")).toBe("来啦～老弟正在启动");
    expect(splash?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("8");
    expect(splash?.querySelector("#laolao-splash-percentage")?.textContent).toBe("8%");
    expect(splash?.querySelector("#laolao-splash-message")?.textContent).toBe(
      "稍等，碧琪在给气球打气…",
    );
    expect(splash?.querySelector("#laolao-splash-fill")).not.toBeNull();
    expect(splash?.querySelector("img")?.getAttribute("src")).toBe("/laolao-avatar.png");
    // A missing main bundle must not leave the native overlay covering the static recovery UI.
    expect(page.head.querySelector("style")?.textContent).toContain(
      "body.openclaw-mount-fallback-active #laolao-splash",
    );
  });

  it("does not insert a late overlay or announce a fictitious handoff on an uninjected document", () => {
    document.body.innerHTML =
      '<openclaw-app></openclaw-app><section id="openclaw-mount-fallback" hidden></section>';
    const app = document.querySelector("openclaw-app");
    const fallback = document.getElementById("openclaw-mount-fallback");
    const cleared = vi.fn();
    window.addEventListener("laolao:splash-cleared", cleared);
    try {
      vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
      install();
      document.dispatchEvent(new Event("DOMContentLoaded"));
      window.dispatchEvent(new Event("load"));
      expect(document.getElementById("laolao-splash")).toBeNull();
      expect(document.querySelector("openclaw-app")).toBe(app);
      expect(document.getElementById("openclaw-mount-fallback")).toBe(fallback);
      expect(fallback?.hidden).toBe(true);
      expect(cleared).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("laolao:splash-cleared", cleared);
    }
  });

  it("leaves the parser-provided legacy owner's DOM and progress unchanged", () => {
    document.body.innerHTML = `
      <section id="laolao-splash" class="laolao-splash" data-laolao-splash-controller="1"
        aria-live="polite" aria-label="来啦～老弟正在启动">
        <div class="laolao-splash__content">
          <div class="laolao-splash__progress-shell" role="progressbar" aria-valuemin="0"
            aria-valuemax="100" aria-valuenow="8" aria-describedby="laolao-splash-message">
            <div id="laolao-splash-fill" class="laolao-splash__progress-fill"></div>
            <span id="laolao-splash-message">稍等，碧琪在给气球打气…</span>
            <span id="laolao-splash-percentage">8%</span>
          </div>
        </div>
      </section>`;
    const shell = document.getElementById("laolao-splash");
    const original = shell?.outerHTML;
    const preload = vi.fn();
    vi.stubGlobal("PinkieMotion", { preload });
    install();
    expect(document.getElementById("laolao-splash")).toBe(shell);
    expect(shell?.outerHTML).toBe(original);
    expect(preload).not.toHaveBeenCalled();
  });
});
