#!/usr/bin/env node
// Screenshots apps/metre-web's §5.3 scenario fixtures (`?scenario=<id>`) and
// the `?gallery=1` component gallery from an already-built `dist/` folder,
// using Playwright Chromium against a minimal static file server -- no mock
// gateway, no WebSocket. Scenario/gallery mode never touches the network
// (see apps/metre-web/src/main.ts's bootstrapScenario/bootstrapGallery
// headers): both set `window.Pinkie.metreWeb.ready = true` once their
// fixture has painted, which this script polls for instead of guessing a
// fixed delay. Chromium only, per this repo's screenshot red line.
//
// Usage:
//   node tools/pr-shots/metre-web-suite.mjs --out <dir> --dist <built dist/metre-web> \
//     [--scenarios mw-home-recap,mw-split-board] [--gallery] \
//     [--viewports wide,compact,narrow] [--themes day,night] [--browser chromium] \
//     [--block-injections metre-stash,metre-pins]
//
// `--dist` must be the folder vite wrote via apps/metre-web/vite.config.ts's
// `outDir` (that config's `base: "/metre/"` is mirrored by this script's own
// static server below: every request under `/metre/` resolves against this
// root; nothing else is served). Omit `--scenarios` to capture all 12;
// pass `--gallery` (with or without `--scenarios`) to additionally capture
// the component gallery. `--viewports` defaults to `wide` only -- pass
// `wide,compact,narrow` for the full §5.2 matrix.
//
// Every PNG is written to `<out>/<scenario-id>-<theme>-<viewport-label>.png`,
// or `<out>/gallery-<theme>.png` for the component gallery. When `--gallery`
// is passed, three more PNGs per theme are also written --
// `<out>/gallery-overlay-<approval-modal|command-palette|lock-gate>-<theme>.png`
// -- isolating each of the gallery's three fixed-position overlay sections
// via `?only=<data-gallery-section value>` (see gallery-page.ts's `only`
// property doc): those three all render as full-viewport fixed overlays
// that stack on top of each other and everything else when the full
// gallery mounts together, so only an isolated capture can show any one of
// them on its own. `--sections <name,name>` (with `--gallery`) isolates more
// sections the same way, written to `<out>/gallery-section-<slug>-<theme>.png`.
// `--block-injections <name,name>` answers every request for a legacy
// Super Pinkie injection `laolao-<name>.js` / `laolao-<name>.css` with an
// empty 200, so a K6 migration's shots can only show the migrated cle-core
// code, never the old injection it replaces (the blocked file names are
// printed and recorded in report.json's `blockedInjections`).
// `shots.jsonl` indexes the PNGs from this run by file, actual dimensions,
// byte count and SHA-256. A `report.json` alongside them lists every page/console
// error observed, and this script exits non-zero if any were.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { startShotManifest } from "./metre-web/lib.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, word, i, all) => {
    if (!word.startsWith("--")) {
      return pairs;
    }
    const next = all[i + 1];
    const value = next === undefined || next.startsWith("--") ? true : next;
    return [...pairs, [word.slice(2), value]];
  }, []),
);

if (String(args.browser ?? "chromium") !== "chromium") {
  throw new Error(
    "metre-web-suite.mjs only supports --browser chromium (repo screenshot red line)",
  );
}

const distRoot = path.resolve(String(args.dist || ""));
if (!fs.existsSync(path.join(distRoot, "index.html"))) {
  throw new Error(
    "--dist must point to a built apps/metre-web dist/ folder (index.html missing there)",
  );
}

const out = path.resolve(String(args.out || "metre-web-shots"));
fs.mkdirSync(out, { recursive: true });

// Mirrors testing/scenarios.ts's SCENARIO_IDS (§5.3 table order) -- kept as a
// literal copy here rather than imported, since this script runs directly
// with plain Node against a built dist/, outside the project's TS/vitest
// module graph.
const ALL_SCENARIOS = [
  "mw-home-recap",
  "mw-timeline-stream",
  "mw-tempo-chip",
  "mw-engine-menu-esc",
  "mw-approval-queue",
  "mw-ask-user",
  "mw-split-board",
  "mw-ensemble-all",
  "mw-side-by-side",
  "mw-diff-panel",
  "mw-offline-recover",
  "mw-lock-curtain",
];
const scenarios = args.scenarios
  ? String(args.scenarios)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : args.gallery
    ? []
    : ALL_SCENARIOS;
for (const id of scenarios) {
  if (!ALL_SCENARIOS.includes(id)) {
    throw new Error(`unknown scenario id: ${id}`);
  }
}

// testing/scenarios.ts's VIEWPORT_WIDE/_COMPACT/_NARROW, by their own
// `label` (the exact string the `?viewport=` query param expects --
// scenario-loader.ts's `viewportHint` matches fixture.viewports by label).
const VIEWPORTS = {
  wide: { width: 1440, height: 900, label: "1440x900" },
  compact: { width: 1024, height: 700, label: "1024x700" },
  narrow: { width: 820, height: 1180, label: "820x1180" },
};
const viewportLabels = args.viewports
  ? String(args.viewports)
      .split(",")
      .map((s) => s.trim())
  : ["wide"];
for (const label of viewportLabels) {
  if (!VIEWPORTS[label]) {
    throw new Error(`unknown viewport: ${label} (use wide, compact, or narrow)`);
  }
}

const themes = args.themes
  ? String(args.themes)
      .split(",")
      .map((s) => s.trim())
  : ["day", "night"];
for (const theme of themes) {
  if (theme !== "day" && theme !== "night") {
    throw new Error(`unknown theme: ${theme} (use day or night)`);
  }
}

// Legacy injection basenames (no `laolao-` prefix, no extension), e.g.
// `metre-stash` -> laolao-metre-stash.js + laolao-metre-stash.css.
const blockedInjections = args["block-injections"]
  ? String(args["block-injections"])
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : [];
for (const name of blockedInjections) {
  if (!/^[a-z0-9-]+$/.test(name)) {
    throw new Error(`invalid --block-injections name: ${name} (use e.g. metre-stash)`);
  }
}
const blockedInjectionFiles = blockedInjections.flatMap((name) => [
  `laolao-${name}.js`,
  `laolao-${name}.css`,
]);
if (blockedInjectionFiles.length > 0) {
  console.log(`metre-web-suite: blocking legacy injections: ${blockedInjectionFiles.join(", ")}`);
}

const shots = startShotManifest(out);

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

// A minimal static server mirroring how the gateway serves this build under
// `/metre/` (vite.config.ts's `base: "/metre/"`): any request under that
// prefix resolves against `distRoot`; everything else 404s. No mock gateway,
// no WebSocket -- scenario/gallery mode is a pure static-fixture render,
// never a network call.
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://fixture");
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end("only /metre/* is served");
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distRoot, relative);
  if (file !== distRoot && !file.startsWith(distRoot + path.sep)) {
    res.writeHead(403);
    res.end("path escapes dist root");
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end(`missing ${relative}`);
    return;
  }
  const data = fs.readFileSync(file);
  res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
  res.end(data);
});

await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
const errors = [];

async function captureUrl(query, theme, filename, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  try {
    if (blockedInjectionFiles.length > 0) {
      await context.route(
        (url) => blockedInjectionFiles.includes(path.posix.basename(url.pathname)),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: new URL(route.request().url()).pathname.endsWith(".css")
              ? "text/css"
              : "text/javascript",
            body: "",
          }),
      );
    }
    const page = await context.newPage();
    page.on("pageerror", (error) =>
      errors.push({ filename, kind: "page", message: String(error) }),
    );
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type())) {
        errors.push({ filename, kind: message.type(), message: message.text() });
      }
    });
    await page.goto(`${origin}/metre/${query}`, { waitUntil: "domcontentloaded", timeout: 30000 });
    // Both bootstrapScenario and bootstrapGallery in main.ts set this flag
    // only after `app.updateComplete`/`page.updateComplete` resolves, so a
    // capture here can never be a pre-render frame.
    await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready), null, {
      timeout: 15000,
    });
    if (
      args["assert-split-board-header"] &&
      new URLSearchParams(query).get("scenario") === "mw-split-board" &&
      viewport === VIEWPORTS.narrow
    ) {
      const header = page.locator("metre-ensemble-board .board-head");
      await header.waitFor({ state: "visible" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await header.evaluate((head) => {
        const title = head.querySelector(".board-title");
        const actions = head.querySelectorAll(".board-head__actions button");
        if (
          title?.textContent.trim() !== "总谱" ||
          !head.querySelector(".action-btn--pause") ||
          !head.querySelector(".action-btn--stop")
        ) {
          throw new Error("Missing split-board title or transport controls");
        }
        // A text range measures both glyphs even if overflow clips the second one.
        const range = document.createRange();
        range.selectNodeContents(title);
        const text = range.getBoundingClientRect();
        const box = title.getBoundingClientRect();
        const frame = head.getBoundingClientRect();
        if (
          text.width <= 0 ||
          text.height <= 0 ||
          text.left < Math.max(box.left, frame.left, 0) - 0.5 ||
          text.right > Math.min(box.right, frame.right, innerWidth) + 0.5
        ) {
          throw new Error("Narrow split-board clips its title");
        }
        for (const action of actions) {
          const button = action.getBoundingClientRect();
          if (button.width <= 0 || button.height <= 0 || button.top < text.bottom - 0.5) {
            throw new Error("Narrow split-board actions must be visible below the full title");
          }
        }
      });
    }
    // fullPage: true -- the gallery page (`?gallery=1`) stacks all eleven
    // labeled component sections vertically in one tall <main>, far taller
    // than any single viewport. Without this, the capture silently clips to
    // the first screenful: sections below the fold never appear in the PNG
    // at all (not even as an empty labeled box), while any component that
    // renders into a fixed/absolute overlay layer (e.g. metre-command-palette,
    // metre-approval-modal's queue cards) can still punch through into the
    // visible viewport despite its own <section> wrapper being off-screen --
    // producing a misleading screenshot with zero page/console errors.
    const png = await page.screenshot({
      path: path.join(out, filename),
      timeout: 30000,
      fullPage: true,
    });
    shots.record(filename, png);
    console.log("captured", filename);
  } finally {
    await context.close();
  }
}

try {
  for (const id of scenarios) {
    for (const theme of themes) {
      for (const label of viewportLabels) {
        const viewport = VIEWPORTS[label];
        const query = `?scenario=${id}&theme=${theme}&viewport=${viewport.label}`;
        await captureUrl(query, theme, `${id}-${theme}-${label}.png`, viewport);
      }
    }
  }

  if (args.gallery) {
    for (const theme of themes) {
      await captureUrl(`?gallery=1&theme=${theme}`, theme, `gallery-${theme}.png`, VIEWPORTS.wide);
    }
    // The three fixed-position overlay sections (gallery-page.ts's `only`
    // property doc) each render as a full-viewport overlay that stacks on
    // top of everything else when mounted together -- `?only=` isolates
    // one at a time so its own real content is actually visible.
    const OVERLAY_SECTIONS = {
      "approval-modal": "metre-approval-modal",
      "command-palette": "metre-command-palette",
      "lock-gate": "metre-lock-gate",
    };
    for (const theme of themes) {
      for (const [slug, sectionName] of Object.entries(OVERLAY_SECTIONS)) {
        await captureUrl(
          `?gallery=1&theme=${theme}&only=${encodeURIComponent(sectionName)}`,
          theme,
          `gallery-overlay-${slug}-${theme}.png`,
          VIEWPORTS.wide,
        );
      }
    }
    // `--sections a,b`: isolate further gallery sections the same way (the
    // overlays above sit over the top of the full-page capture and hide
    // whatever sections render beneath them).
    const extraSections = args.sections
      ? String(args.sections)
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean)
      : [];
    for (const theme of themes) {
      for (const sectionName of extraSections) {
        const slug = sectionName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");
        await captureUrl(
          `?gallery=1&theme=${theme}&only=${encodeURIComponent(sectionName)}`,
          theme,
          `gallery-section-${slug}-${theme}.png`,
          VIEWPORTS.wide,
        );
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}

shots.finish();
const reportPath = path.join(out, "report.json");
fs.writeFileSync(
  reportPath,
  JSON.stringify(
    {
      scenarios,
      viewportLabels,
      themes,
      gallery: Boolean(args.gallery),
      blockedInjections: blockedInjectionFiles,
      errors,
    },
    null,
    2,
  ),
);
if (errors.length > 0) {
  console.error(`${errors.length} page error(s)/console error(s) -- see ${reportPath}`);
  process.exitCode = 1;
} else {
  console.log(`done. report: ${reportPath}`);
}
