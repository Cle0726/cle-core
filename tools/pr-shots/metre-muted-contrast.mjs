#!/usr/bin/env node
// Muted-text contrast audit for apps/metre-web (placeholder / 「Rest」 / 「刚刚」
// and every other grey label), day and night, with the numbers the PR lists.
//
// Builds apps/metre-web first unless --dist points at a vite build of it
// (dist/metre-web). Serves it like metre-web-suite.mjs (static, /metre/ base,
// no gateway), loads every §5.3 scenario plus the component gallery, then in
// the page walks every element that owns visible text -- through shadow roots
// -- and computes the colour actually painted (text alpha x the opacity of
// every composed ancestor) against the background actually behind it
// (translucent background colours composited up to the first opaque one,
// falling back to --metre-bg). Placeholders are measured from ::placeholder.
// Disabled / aria-disabled controls are listed separately (WCAG 1.4.3 exempts
// inactive components). Writes <out>/contrast-report.json and one full-page
// PNG per page/theme, and prints every text run under 4.5:1.
//
// Usage: node tools/pr-shots/metre-muted-contrast.mjs --out <dir> [--dist dist/metre-web]
//   [--scenarios a,b] [--no-shots] [--fail-under 4.5]

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (name) => {
  const index = argv.indexOf(`--${name}`);
  if (index < 0) {
    return undefined;
  }
  const next = argv[index + 1];
  return next === undefined || next.startsWith("--") ? true : next;
};

const repoRoot = path.resolve(scriptDir, "..", "..");
// Without --dist (the CI pr-shots job only passes --out), build apps/metre-web
// first, like k6-metre-stash.mjs: vite.config.ts writes dist/metre-web.
if (!arg("dist")) {
  execFileSync(
    process.execPath,
    [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
    { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
  );
}
const distRoot = path.resolve(String(arg("dist") ?? path.join(repoRoot, "dist", "metre-web")));
const out = path.resolve(String(arg("out") ?? "pr-shots"));
const shots = !arg("no-shots");
const failUnder = Number(arg("fail-under") ?? 0);
if (!fs.existsSync(path.join(distRoot, "index.html"))) {
  throw new Error(`no built metre-web at ${distRoot} (run vite build in apps/metre-web)`);
}
fs.mkdirSync(out, { recursive: true });

// Same scenario ids metre-web-suite.mjs captures (read from its source so the
// two never drift).
const suiteSource = fs.readFileSync(path.join(scriptDir, "metre-web-suite.mjs"), "utf8");
const listMatch = suiteSource.match(/const ALL_SCENARIOS = \[([\s\S]*?)\];/);
const allScenarios = listMatch ? [...listMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
const scenarios = arg("scenarios")
  ? String(arg("scenarios"))
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : allScenarios;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://fixture");
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end();
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distRoot, relative);
  if (!file.startsWith(distRoot) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;

// Runs in the page. Returns one record per visible text-owning element.
function auditPage() {
  const parse = (value) => {
    if (!value) {
      return null;
    }
    let m = value.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const parts = m[1]
        .split(/[\s,/]+/)
        .filter(Boolean)
        .map(Number);
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
    }
    m = value.match(/^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/);
    if (m) {
      return {
        r: Number(m[1]) * 255,
        g: Number(m[2]) * 255,
        b: Number(m[3]) * 255,
        a: m[4] === undefined ? 1 : Number(m[4]),
      };
    }
    return null;
  };
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const lum = (c) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].toSorted((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const hex = (c) =>
    "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const parentOf = (el) => el.parentElement || el.getRootNode()?.host || null;
  const rootBg =
    parse(getComputedStyle(document.documentElement).backgroundColor) ?? parse("rgb(255,255,255)");
  const metreBg = (() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--metre-bg)";
    document.body.append(probe);
    const c = parse(getComputedStyle(probe).color);
    probe.remove();
    return c && c.a > 0
      ? { ...c, a: 1 }
      : rootBg && rootBg.a > 0
        ? rootBg
        : { r: 255, g: 255, b: 255, a: 1 };
  })();
  const backgroundBehind = (el) => {
    const layers = [];
    for (let node = el; node; node = parentOf(node)) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) {
          break;
        }
      }
    }
    let bg = layers.length && layers[layers.length - 1].a >= 1 ? layers.pop() : metreBg;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      bg = over(layers[i], bg);
    }
    return bg;
  };
  const opacityChain = (el) => {
    let o = 1;
    for (let node = el; node; node = parentOf(node)) {
      o *= Number(getComputedStyle(node).opacity || 1);
    }
    return o;
  };
  const inactive = (el) => {
    for (let node = el; node; node = parentOf(node)) {
      if (node.matches?.(":disabled, [aria-disabled='true'], [inert]")) {
        return true;
      }
    }
    return false;
  };
  const label = (el) => {
    const host = el.getRootNode()?.host;
    const cls = [...el.classList].slice(0, 2).join(".");
    return `${host ? host.localName + " " : ""}${el.localName}${cls ? "." + cls : ""}`;
  };
  const all = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      all.push(el);
      if (el.shadowRoot) {
        walk(el.shadowRoot);
      }
    }
  };
  walk(document);
  const records = [];
  for (const el of all) {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility !== "visible") {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      continue;
    }
    const opacity = opacityChain(el);
    if (opacity < 0.05) {
      continue;
    }
    const isField = el.localName === "input" || el.localName === "textarea";
    const texts = [];
    if (isField && el.placeholder && !el.value) {
      const ph = getComputedStyle(el, "::placeholder");
      texts.push({
        kind: "placeholder",
        text: el.placeholder,
        color: ph.color,
        extra: Number(ph.opacity || 1),
      });
    }
    const own = [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.trim())
      .join(" ")
      .trim();
    if (own) {
      texts.push({ kind: "text", text: own, color: style.color, extra: 1 });
    }
    for (const t of texts) {
      const fg = parse(t.color);
      if (!fg) {
        records.push({
          kind: t.kind,
          text: t.text.slice(0, 40),
          where: label(el),
          unparsed: t.color,
        });
        continue;
      }
      const bg = backgroundBehind(el);
      const painted = over({ ...fg, a: fg.a * opacity * t.extra }, bg);
      records.push({
        kind: t.kind,
        text: t.text.slice(0, 40),
        where: label(el),
        fontSize: style.fontSize,
        fg: hex(painted),
        bg: hex(bg),
        ratio: Math.round(ratio(painted, bg) * 100) / 100,
        inactive: inactive(el),
      });
    }
  }
  return records;
}

const browser = await chromium.launch({ headless: true });
const report = [];
const pages = [
  ...scenarios.map((id) => ({
    id,
    query: (theme) => `?scenario=${id}&theme=${theme}&viewport=1440x900`,
  })),
  { id: "gallery", query: (theme) => `?gallery=1&theme=${theme}` },
];
try {
  for (const pageDef of pages) {
    for (const theme of ["day", "night"]) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: theme === "night" ? "dark" : "light",
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await page.goto(`${origin}/metre/${pageDef.query(theme)}`, {
          waitUntil: "domcontentloaded",
        });
        await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready), null, {
          timeout: 15000,
        });
        const records = await page.evaluate(auditPage);
        report.push({ page: pageDef.id, theme, records });
        if (shots) {
          await page.screenshot({
            path: path.join(out, `muted-${pageDef.id}-${theme}.png`),
            fullPage: true,
          });
        }
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}

fs.writeFileSync(path.join(out, "contrast-report.json"), JSON.stringify(report, null, 2));
const seen = new Map();
for (const { page, theme, records } of report) {
  for (const r of records) {
    if (r.ratio === undefined || r.ratio >= 4.5) {
      continue;
    }
    const key = `${theme}|${r.where}|${r.fg}|${r.bg}|${r.kind}`;
    const hit = seen.get(key) ?? { ...r, theme, pages: new Set() };
    hit.pages.add(page);
    seen.set(key, hit);
  }
}
const rows = [...seen.values()].toSorted((a, b) => a.ratio - b.ratio);
for (const r of rows) {
  console.log(
    `${r.ratio.toFixed(2)}  ${r.theme.padEnd(5)} ${r.inactive ? "[inactive] " : ""}${r.kind.padEnd(11)} ${r.fg} on ${r.bg}  ${r.fontSize ?? ""}  ${r.where}  「${r.text}」  (${[...r.pages].join(",")})`,
  );
}
const unparsed = report.flatMap((p) => p.records.filter((r) => r.unparsed)).length;
console.log(
  `metre-muted-contrast: ${rows.length} text runs under 4.5:1; ${unparsed} colours not parsed`,
);
const worst = rows.filter((r) => !r.inactive).reduce((min, r) => Math.min(min, r.ratio), Infinity);
if (failUnder && worst < failUnder) {
  process.exitCode = 1;
}
