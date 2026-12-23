import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { createPinkieMotion } from "../motion-boot.ts";
import { installHandoffBootstrap } from "./handoff-bootstrap-boot.ts";
import css from "../../styles/splash-recap.css?inline";

let splash: HTMLElement | undefined;
let style: HTMLStyleElement | undefined;

afterEach(() => {
  splash?.remove();
  style?.remove();
});

it("paints the carried progress at its true width before the motion helper arrives", async () => {
  await page.viewport(820, 640);
  style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  splash = document.createElement("div");
  splash.id = "laolao-splash";
  splash.className = "laolao-splash";
  splash.innerHTML = `
    <p class="laolao-splash__eyebrow">启动</p><h1 class="laolao-splash__title">碧琪</h1>
    <div role="progressbar" class="laolao-splash__progress-shell" style="position:relative;width:200px;height:12px;">
      <div id="laolao-splash-fill" class="laolao-splash__progress-fill"></div>
    </div>
    <p id="laolao-splash-message"></p><p id="laolao-splash-percentage"></p>`;
  document.body.append(splash);
  const win = {
    document,
    sessionStorage: { getItem: () => JSON.stringify({ mode: "metre", progress: 83 }) },
    matchMedia: () => ({ matches: true }),
  } as unknown as Window & Record<string, unknown>;
  installHandoffBootstrap({ win, doc: document });
  const fill = splash.querySelector<HTMLElement>("#laolao-splash-fill")!;
  const bar = splash.querySelector<HTMLElement>('[role="progressbar"]')!;
  const label = splash.querySelector<HTMLElement>("#laolao-splash-percentage")!;
  // clientWidth excludes the progress shell border (the fill occupies its inner track).
  const ratio = () => fill.getBoundingClientRect().width / bar.clientWidth;
  expect(label.textContent).toBe("83%");
  expect(bar.getAttribute("aria-valuenow")).toBe("83");
  expect(fill.offsetWidth).toBe(bar.clientWidth);
  expect(ratio()).toBeCloseTo(0.83, 2);
  // Native progress may come online later; the fallback must not leave a width
  // override that scales the already-scaled element a second time.
  createPinkieMotion().progress(fill, label, bar, 92);
  expect(ratio()).toBeCloseTo(0.92, 2);
  expect(label.textContent).toBe("92%");
});
