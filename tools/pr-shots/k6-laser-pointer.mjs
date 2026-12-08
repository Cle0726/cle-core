// Run with: node --import tsx tools/pr-shots/k6-laser-pointer.mjs --out shots
// K6: laolao-laser-pointer.js, first half ported to cle-core (12-07 19:29 ruling) —
// lib/laser-pointer/ draws the overlay canvas, the laser / pen / highlighter and
// the left toolbar; the footer launcher #pinkie-laser-entry toggles it.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-laser-pointer.js
// is answered with an empty 200 (it has no .css; its style lived in the JS) so
// the shots show only what the native code draws. Its night rules in
// laolao-night.css still load but target the same ids, so they are left alone.
// Two shots per theme at 1440 and 820: the laser trail, and pen strokes with
// the toolbar revealed.
import { captureShots } from "./lib.mjs";

const WIDTHS = [1440, 820];
/** Pointer x positions are laid out for 1440; scale them to the viewport. */
const sx = (width) => (x) => Math.round((x * width) / 1440);
const BLOCKED = /\/laolao-laser-pointer\.js(?:\?|$)/;
const API = "__laolaoLaser";
const NATIVE_FLAG = "__pinkieLaserNative";
const blocked = new Set();

async function prepare({ page }) {
  await page.route(BLOCKED, (route) => {
    blocked.add(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
}

/** Calls a read-only member of window.__laolaoLaser in the page. */
function readLaser(page, method) {
  return page.evaluate(({ api, name }) => window[api]?.[name]?.() ?? null, {
    api: API,
    name: method,
  });
}

const DRAWER_OPEN = ".shell.shell--nav-drawer-open";

/** Opens the nav drawer when the sidebar is collapsed into one; true if it did. */
async function openNavDrawer(page) {
  const toggle = page.locator(".topbar-nav-toggle").first();
  if (!(await toggle.isVisible().catch(() => false))) {
    return false;
  }
  if ((await toggle.getAttribute("aria-expanded")) === "true") {
    return false;
  }
  await toggle.click();
  await page.locator(DRAWER_OPEN).waitFor({ state: "attached", timeout: 10_000 });
  // Let the slide-in finish so the footer buttons are where they will be clicked.
  await page.waitForTimeout(400);
  return true;
}

/**
 * Closes the drawer again. The overlay canvas never blocks clicks
 * (`pointer-events: none`), but the open toolbox listens to `pointerdown` on
 * window, so a real click would leave a ripple / stroke in the shot; the
 * toggle is clicked from the page instead.
 */
async function closeNavDrawer(page) {
  await page.evaluate((open) => {
    if (document.querySelector(open)) {
      document.querySelector(".topbar-nav-toggle")?.click();
    }
  }, DRAWER_OPEN);
  await page.locator(DRAWER_OPEN).waitFor({ state: "detached", timeout: 10_000 });
  await page.waitForTimeout(400);
}

async function openOverlay(page, label) {
  // Draw only after the page has settled, so the trail is fresh at capture time.
  await page
    .locator("#laolao-splash")
    .waitFor({ state: "hidden", timeout: 30_000 })
    .catch(() => {});
  const entry = page.locator(".sidebar-shell__footer #pinkie-laser-entry");
  await entry.waitFor({ state: "attached", timeout: 30_000 });
  // Below the 1100px breakpoint the sidebar is a drawer: open it from the
  // topbar first, as a user would, and close it again once the overlay is on.
  const drawer = await openNavDrawer(page);
  // In Pinkie mode laolao-classic-shell.js folds secondary footer buttons
  // (data-laolao-footer-secondary) into its 更多 menu; the 演示工具 row there
  // just clicks this native button. Follow the path a user would take.
  const path = await page
    .waitForFunction(
      () => {
        const node = document.querySelector(".sidebar-shell__footer #pinkie-laser-entry");
        if (!node) {
          return null;
        }
        const folded = node.closest('[data-laolao-footer-secondary="1"]');
        if (folded && document.querySelector(".laolao-footer-more")) {
          return "menu";
        }
        const visible = node.checkVisibility?.() ?? node.offsetParent !== null;
        return visible ? "footer" : null;
      },
      undefined,
      { timeout: 30_000 },
    )
    .then((handle) => handle.jsonValue());
  if (path === "menu") {
    await page.locator(".laolao-footer-more").first().click();
    const row = page.locator(
      '.laolao-footer-overflow:not([hidden]) .laolao-footer-overflow__item[data-action="presentation"]',
    );
    await row.waitFor({ state: "visible", timeout: 10_000 });
    await row.click();
  } else {
    await entry.click();
  }
  if (drawer) {
    await closeNavDrawer(page);
  }
  console.log(`k6-laser-pointer ${label}: opened via ${drawer ? "drawer " : ""}${path}`);
  const report = await page.evaluate(
    (flag) => ({
      entries: document.querySelectorAll("#pinkie-laser-entry").length,
      pressed: document.getElementById("pinkie-laser-entry")?.getAttribute("aria-pressed"),
      canvases: document.querySelectorAll("#pinkie-laser-canvas").length,
      toolbars: document.querySelectorAll("#pinkie-laser-toolbar").length,
      native: Object.hasOwn(window, flag),
    }),
    NATIVE_FLAG,
  );
  report.active = await readLaser(page, "active");
  console.log(`k6-laser-pointer ${label}: ${JSON.stringify(report)}`);
  if (report.entries !== 1 || report.canvases !== 1 || report.toolbars !== 1) {
    throw new Error(`expected one entry / canvas / toolbar, got ${JSON.stringify(report)}`);
  }
  if (!report.native || report.active !== true || report.pressed !== "true") {
    throw new Error(`native laser pointer did not switch on: ${JSON.stringify(report)}`);
  }
  if (blocked.size === 0) {
    console.warn("k6-laser-pointer: laolao-laser-pointer.js was never requested");
  } else {
    console.log(`k6-laser-pointer: blocked ${[...blocked].join(", ")}`);
  }
}

await captureShots({
  name: "k6-laser-pointer-laser",
  route: "chat",
  widths: WIDTHS,
  scenario: { assistantName: "Pinkie", sessionKey: "agent:main:main" },
  prepare,
  async setup({ page, width, theme }) {
    await openOverlay(page, `laser ${width}-${theme}`);
    const x = sx(width);
    await page.mouse.move(x(520), 420);
    await page.mouse.down();
    await page.mouse.up();
    // A quick arc; the reduced-motion trail keeps the last ~450ms of it.
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 1.2;
      await page.mouse.move(x(700 + Math.cos(a) * 160), 420 - Math.sin(a) * 110);
    }
    const points = (await readLaser(page, "trailPoints")) ?? 0;
    console.log(`k6-laser-pointer laser ${width}-${theme}: trail points ${points}`);
    if (points < 2) {
      throw new Error("laser trail was not recorded");
    }
  },
});

await captureShots({
  name: "k6-laser-pointer-pen",
  route: "chat",
  widths: WIDTHS,
  scenario: { assistantName: "Pinkie", sessionKey: "agent:main:main" },
  prepare,
  async setup({ page, width, theme }) {
    await openOverlay(page, `pen ${width}-${theme}`);
    await page.keyboard.press("2");
    const x = sx(width);
    const stroke = async (pts) => {
      await page.mouse.move(x(pts[0][0]), pts[0][1]);
      await page.mouse.down();
      for (const [px, py] of pts.slice(1)) {
        await page.mouse.move(x(px), py, { steps: 6 });
      }
      await page.mouse.up();
    };
    await stroke([
      [560, 300],
      [640, 270],
      [740, 290],
      [820, 340],
    ]);
    await page.keyboard.press("3");
    await stroke([
      [560, 420],
      [880, 420],
    ]);
    // Reveal the edge-docked toolbar for the shot.
    await page.mouse.move(30, 450, { steps: 4 });
    const report = {
      strokes: (await readLaser(page, "strokes")) ?? 0,
      tool: await readLaser(page, "tool"),
      toolbarShown: await page.evaluate(() =>
        Boolean(document.querySelector("#pinkie-laser-toolbar.laolao-laser-toolbar--show")),
      ),
    };
    console.log(`k6-laser-pointer pen ${width}-${theme}: ${JSON.stringify(report)}`);
    if (report.strokes !== 2 || report.tool !== "hl" || !report.toolbarShown) {
      throw new Error(`unexpected pen state ${JSON.stringify(report)}`);
    }
  },
});
