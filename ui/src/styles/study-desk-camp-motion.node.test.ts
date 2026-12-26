import { chromium, type Browser, type Page } from "playwright";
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
// Match the entrance targets produced by mountCamp: all eight HUD entries,
// both copy rows, the three header rows and the fallback figure. With an
// optional exam-target card the actual camp has 20 targets, otherwise 19.
function camp(withTargets = false): string {
  const entries = ["map", "practice", "hunt", "exam", "shop", "gacha", "wardrobe", "codex"];
  return `<section class="view in glass pkg-camp" data-view="today">
  <header class="pkg-camp__top" data-motion-target="top">营地</header>
  <div class="pkg-camp__body">
    <div class="pkg-left">
      <section class="pkg-stage" data-motion-target="stage">
        <figure class="pkg-stage__figure" data-motion-target="figure">碧琪</figure>
        <div class="pkg-stage__head">
          <small class="pkg-kicker" data-motion-target="kicker">CAMP</small>
          <h2 class="pkg-hello" data-motion-target="hello">早上好。</h2>
          <p class="pkg-line" data-motion-target="line">先做一小组</p>
        </div>
        <div class="pkg-stage__copy">
          <button class="pkg-go" data-motion-target="go">出发</button>
          <div class="pkg-askwrap" data-motion-target="ask"><form class="pkg-ask"><input aria-label="问碧琪"></form></div>
        </div>
      </section>
      <nav class="pkg-entries">
        ${entries.map((entry, i) => `<button class="pkg-entry" data-entry="${entry}" data-motion-target="${entry}" style="--e:${i}">${entry}</button>`).join("")}
      </nav>
    </div>
    <div class="pkg-side">
      <section class="pkg-boss" data-motion-target="boss">关卡</section>
      ${withTargets ? '<section class="pkg-targets" data-motion-target="targets">目标</section>' : ""}
      <section class="pkg-quests" data-motion-target="quests">今日委托</section>
      <section class="pkg-today" data-motion-target="today">今日</section>
    </div>
  </div>
</section>`;
}

function mountCamp(page: Page, theme: string, reduced: boolean, withTargets = false) {
  return page.setContent(
    `<div id="pinkie-study-desk" class="pk-ink" data-theme="${theme}" data-reduced="${reduced}">${camp(withTargets)}</div>`,
  );
}

function readMotionTargets(page: Page) {
  return page.locator("[data-motion-target]").evaluateAll((targets) =>
    targets.map((el) => {
      const style = getComputedStyle(el);
      return {
        target: el.getAttribute("data-motion-target"),
        name: style.animationName,
        duration: style.animationDuration,
        delay: style.animationDelay,
        fill: style.animationFillMode,
        transform: style.transform,
        opacity: style.opacity,
        transition: style.transitionProperty,
      };
    }),
  );
}

function expectStill(values: Awaited<ReturnType<typeof readMotionTargets>>, count: number) {
  expect(values).toHaveLength(count);
  for (const value of values) {
    // An identity transform can still change backdrop compositing, so require
    // no transform or filled animation, not just an apparently stationary box.
    expect(value, value.target ?? "camp target").toMatchObject({
      name: "none",
      duration: "0s",
      delay: "0s",
      fill: "none",
      transform: "none",
      opacity: "1",
      transition: "none",
    });
  }
}

describeBrowser("camp entrance respects either reduced-motion preference", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath });
  });
  afterAll(async () => {
    await browser?.close();
  });

  it.each([
    ["day", "no-preference", false, false],
    ["day", "no-preference", true, false],
    ["day", "reduce", false, false],
    ["day", "reduce", true, false],
    ["night", "no-preference", false, false],
    ["night", "no-preference", true, false],
    ["night", "reduce", false, false],
    ["night", "reduce", true, false],
    ["night", "no-preference", false, true],
    ["night", "no-preference", true, true],
    ["night", "reduce", false, true],
  ] as const)(
    "renders %s camp with OS=%s app=%s targets=%s",
    async (theme, os, app, withTargets) => {
      const page = await browser.newPage({ reducedMotion: os });
      try {
        await mountCamp(page, theme, app, withTargets);
        await page.addStyleTag({ content: styles });
        const values = await readMotionTargets(page);
        const count = withTargets ? 20 : 19;
        if (os === "reduce" || app) {
          expectStill(values, count);
        } else {
          // Every entrance still has the original stagger, fill and duration.
          expect(values).toHaveLength(count);
          const expected = new Map([
            ["top", ["pkg-rise", "0.7s", "0s"]],
            ["stage", ["pkg-rise", "0.7s", "0.06s"]],
            ["figure", ["pkg-stand", "1s", "0.12s"]],
            ["kicker", ["pkg-rise", "0.8s", "0s"]],
            ["hello", ["pkg-rise", "0.8s", "0.12s"]],
            ["line", ["pkg-rise", "0.8s", "0.2s"]],
            ["go", ["pkg-rise", "0.8s", "0s"]],
            ["ask", ["pkg-rise", "0.8s", "0.16s"]],
            ["boss", ["pkg-rise", "0.7s", "0.12s"]],
            ["quests", ["pkg-rise", "0.7s", withTargets ? "0.22s" : "0.17s"]],
            ["today", ["pkg-rise", "0.7s", withTargets ? "0.27s" : "0.22s"]],
            ["map", ["pkg-rise", "0.7s", "0.24s"]],
            ["practice", ["pkg-rise", "0.7s", "0.28s"]],
            ["hunt", ["pkg-rise", "0.7s", "0.32s"]],
            ["exam", ["pkg-rise", "0.7s", "0.36s"]],
            ["shop", ["pkg-rise", "0.7s", "0.4s"]],
            ["gacha", ["pkg-rise", "0.7s", "0.44s"]],
            ["wardrobe", ["pkg-rise", "0.7s", "0.48s"]],
            ["codex", ["pkg-rise", "0.7s", "0.52s"]],
          ]);
          if (withTargets) {
            expected.set("targets", ["pkg-rise", "0.7s", "0.17s"]);
          }
          for (const value of values) {
            expect(
              [value.name, value.duration, value.delay],
              value.target ?? "camp target",
            ).toEqual(expected.get(value.target ?? ""));
            expect(value.fill).toBe("both");
          }
        }
      } finally {
        await page.close();
      }
    },
  );

  it.each(["app", "OS"] as const)(
    "clears filled animations when %s reduce is enabled on an open camp",
    async (owner) => {
      const page = await browser.newPage({ reducedMotion: "no-preference" });
      try {
        await mountCamp(page, "day", false);
        await page.addStyleTag({ content: styles });
        // Complete initial entry animations so the original `both` fill is active.
        await page.locator("[data-motion-target]").evaluateAll((targets) => {
          for (const target of targets) {
            for (const animation of target.getAnimations()) {
              animation.finish();
            }
          }
        });
        const animated = await readMotionTargets(page);
        expect(animated.every((value) => value.fill === "both" && value.name !== "none")).toBe(
          true,
        );
        if (owner === "app") {
          await page
            .locator("#pinkie-study-desk")
            .evaluate((desk) => desk.setAttribute("data-reduced", "true"));
        } else {
          await page.emulateMedia({ reducedMotion: "reduce" });
        }
        expectStill(await readMotionTargets(page), 19);
      } finally {
        await page.close();
      }
    },
  );
});
