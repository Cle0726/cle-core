import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readStyleSheet } from "../../../test/helpers/ui-style-fixtures.js";
import {
  canRunPlaywrightChromium,
  resolvePlaywrightChromiumExecutablePath,
} from "../test-helpers/control-ui-e2e.ts";

const executablePath = resolvePlaywrightChromiumExecutablePath(chromium.executablePath());
const describeBrowser = canRunPlaywrightChromium(executablePath) ? describe : describe.skip;

// Load the actual sheets in the same relative order as styles.css.
const styles = ["study-game-hud.css", "study-desk-core.css", "study-desk-views.css"]
  .map((file) => readStyleSheet(`ui/src/styles/${file}`))
  .join("\n");
// Match the camp DOM produced by mountCamp, including the separately animated
// headline, copy and fallback figure. Each target must be checked, not just
// its parent: an identity transform can still change backdrop compositing.
const camp = `<section class="view in glass pkg-camp" data-view="today">
  <header class="pkg-camp__top" data-motion-target>营地</header>
  <div class="pkg-camp__body">
    <div class="pkg-left">
      <section class="pkg-stage" data-motion-target>
        <figure class="pkg-stage__figure" data-motion-target>碧琪</figure>
        <div class="pkg-stage__head">
          <small data-motion-target>CAMP</small><h2 data-motion-target>早上好。</h2><p data-motion-target>先做一小组</p>
        </div>
        <div class="pkg-stage__copy"><button class="pkg-go" data-motion-target>出发</button></div>
      </section>
    </div>
    <div class="pkg-side">
      <section class="pkg-boss" data-motion-target>关卡</section>
      <section class="pkg-quests" data-motion-target>今日委托</section>
      <section class="pkg-today" data-motion-target>今日</section>
    </div>
  </div>
  <nav class="pkg-entries"><button class="pkg-entry" data-motion-target>地图</button></nav>
</section>`;

describeBrowser("camp entrance respects either reduced-motion preference", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath });
  });
  afterAll(async () => {
    await browser?.close();
  });

  it.each([
    ["day", "no-preference", false],
    ["day", "no-preference", true],
    ["day", "reduce", false],
    ["night", "no-preference", true],
    ["night", "reduce", false],
    ["night", "reduce", true],
  ] as const)("renders %s camp with OS=%s app=%s", async (theme, os, app) => {
    const page = await browser.newPage({ reducedMotion: os });
    try {
      await page.setContent(
        `<div id="pinkie-study-desk" class="pk-ink" data-theme="${theme}" data-reduced="${app}">${camp}</div>`,
      );
      await page.addStyleTag({ content: styles });
      const values = await page.locator("[data-motion-target]").evaluateAll((targets) =>
        targets.map((el) => {
          const style = getComputedStyle(el);
          return {
            name: style.animationName,
            duration: style.animationDuration,
            fill: style.animationFillMode,
            transform: style.transform,
            opacity: style.opacity,
          };
        }),
      );
      expect(values).toHaveLength(11);
      if (os === "reduce" || app) {
        for (const value of values) {
          expect(value).toMatchObject({
            name: "none",
            duration: "0s",
            fill: "none",
            transform: "none",
            opacity: "1",
          });
        }
      } else {
        // Motion is still available for users who did not disable it.
        expect(values.filter((value) => value.name === "pkg-rise")).toHaveLength(10);
        expect(values.filter((value) => value.name === "pkg-stand")).toHaveLength(1);
        expect(values.every((value) => value.fill === "both" && value.duration !== "0s")).toBe(
          true,
        );
      }
    } finally {
      await page.close();
    }
  });
});
