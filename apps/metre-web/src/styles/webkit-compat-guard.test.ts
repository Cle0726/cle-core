import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Guardrail: macOS ships C.le. inside WKWebView, so Chromium-only CSS/DOM features pass CI
// but silently break in the real app. Keep production sources on the WebKit-safe subset.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const METRE_WEB_SRC = path.join(REPO_ROOT, "apps/metre-web/src");
const UI_SRC = path.join(REPO_ROOT, "ui/src");

const EXCLUDED_DIRS = new Set(["node_modules", "dist"]);
const EXCLUDED_SUFFIXES = [".test.ts", ".spec.ts", ".d.ts"];

// Assembled at runtime so this file never contains the banned selector literally.
const HOST_CONTEXT = [":host", "-context("].join("");

const HOST_CONTEXT_PATTERN = /:host-context\s*\(/;
const LIGHT_DARK_PATTERN = /\blight-dark\s*\(/;
const BLUR_BACKDROP_PATTERN = /(?<!-webkit-)backdrop-filter\s*:\s*blur\(/;
const WEBKIT_BACKDROP_PATTERN = /-webkit-backdrop-filter\s*:/;
const BACKDROP_PAIR_WINDOW = 2;

type CompatRule = { name: string; pattern: RegExp };

const CHROMIUM_ONLY_RULES: readonly CompatRule[] = [
  { name: "field-sizing", pattern: /\bfield-sizing\s*:/ },
  { name: "::details-content", pattern: /::details-content\b/ },
  { name: "@scope", pattern: /@scope\b/ },
  { name: "CSS anchor positioning", pattern: /\b(?:position-anchor|anchor-name)\s*:/ },
  { name: "::picker() / base-select", pattern: /::picker\s*\(|appearance\s*:\s*base-select\b/ },
  { name: "interpolate-size / calc-size()", pattern: /\binterpolate-size\s*:|\bcalc-size\s*\(/ },
  {
    name: "scroll/view/animation-timeline",
    pattern: /\b(?:scroll-timeline|view-timeline|animation-timeline)\s*:/,
  },
  { name: "commandfor attribute", pattern: /\bcommandfor\s*=/ },
  { name: "showPicker()", pattern: /\.showPicker\s*\(/ },
  { name: "light-dark()", pattern: LIGHT_DARK_PATTERN },
];

type SourceFile = { relativePath: string; lines: string[] };

/**
 * Removes block comments (blanked so line numbers stay stable) and `//` line comments.
 * A `//` preceded by `:` is kept so URLs such as `https://` survive.
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, (match) =>
    match.startsWith("/*") ? match.replace(/[^\n]/g, " ") : "",
  );
}

function isProductionSource(fileName: string): boolean {
  if (!fileName.endsWith(".ts") && !fileName.endsWith(".css")) {
    return false;
  }
  return !EXCLUDED_SUFFIXES.some((suffix) => fileName.endsWith(suffix));
}

function collectProductionFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name)) {
        files.push(...collectProductionFiles(fullPath));
      }
    } else if (entry.isFile() && isProductionSource(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

function loadSources(root: string): SourceFile[] {
  return collectProductionFiles(root).map((filePath) => ({
    relativePath: path.relative(REPO_ROOT, filePath).split(path.sep).join("/"),
    lines: stripComments(readFileSync(filePath, "utf8")).split("\n"),
  }));
}

function findHits(sources: readonly SourceFile[], pattern: RegExp): string[] {
  return sources.flatMap(({ relativePath, lines }) =>
    lines.flatMap((line, index) => (pattern.test(line) ? [`${relativePath}:${index + 1}`] : [])),
  );
}

const METRE_WEB_SOURCES = loadSources(METRE_WEB_SRC);
const UI_SOURCES = loadSources(UI_SRC);
const ALL_SOURCES = [...METRE_WEB_SOURCES, ...UI_SOURCES];

describe("stripComments", () => {
  it("blanks block comments while preserving line numbers", () => {
    const source = [
      `/* never use ${HOST_CONTEXT} or light-dark() here`,
      "   still inside the comment */",
      ".card { color: red; }",
    ].join("\n");
    const lines = stripComments(source).split("\n");

    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe(".card { color: red; }");
    expect(findHits([{ relativePath: "x.css", lines }], HOST_CONTEXT_PATTERN)).toEqual([]);
    expect(findHits([{ relativePath: "x.css", lines }], LIGHT_DARK_PATTERN)).toEqual([]);
  });

  it("drops // line comments but keeps URLs", () => {
    const stripped = stripComments(
      `const href = "https://example.com/theme"; // light-dark() and ${HOST_CONTEXT} are banned`,
    );

    expect(stripped).toContain("https://example.com/theme");
    expect(HOST_CONTEXT_PATTERN.test(stripped)).toBe(false);
    expect(LIGHT_DARK_PATTERN.test(stripped)).toBe(false);
  });

  it("keeps real declarations detectable", () => {
    const lines = stripComments(
      [
        "/* theme */",
        `${HOST_CONTEXT}.dark) .card { color: white; }`,
        ".card { color: light-dark(black, white); } // fallback",
      ].join("\n"),
    ).split("\n");
    const sources = [{ relativePath: "x.css", lines }];

    expect(findHits(sources, HOST_CONTEXT_PATTERN)).toEqual(["x.css:2"]);
    expect(findHits(sources, LIGHT_DARK_PATTERN)).toEqual(["x.css:3"]);
  });
});

describe("WebKit compatibility guard", () => {
  it("scans production sources in both roots", () => {
    expect(METRE_WEB_SOURCES.length).toBeGreaterThan(0);
    expect(UI_SOURCES.length).toBeGreaterThan(0);
  });

  it(`forbids ${HOST_CONTEXT}) across apps/metre-web/src and ui/src`, () => {
    const hits = findHits(ALL_SOURCES, HOST_CONTEXT_PATTERN);

    expect(
      hits,
      [
        `Safari/WKWebView never implemented ${HOST_CONTEXT}); it silently breaks dark mode on macOS.`,
        'Move theme tokens to :root[data-theme="dark"] in tokens.css instead. Offending lines:',
        ...hits.map((hit) => `  ${hit}`),
      ].join("\n"),
    ).toEqual([]);
  });

  it("forbids Chromium-only CSS and DOM APIs unsupported by macOS WKWebView", () => {
    const hits = CHROMIUM_ONLY_RULES.flatMap(({ name, pattern }) =>
      findHits(ALL_SOURCES, pattern).map((hit) => `${name}: ${hit}`),
    );

    expect(
      hits,
      [
        "Chromium-only features are not available in macOS WKWebView. Offending lines:",
        ...hits.map((hit) => `  ${hit}`),
      ].join("\n"),
    ).toEqual([]);
  });

  it("pairs backdrop-filter: blur(...) with -webkit-backdrop-filter in apps/metre-web/src", () => {
    const unpaired = METRE_WEB_SOURCES.flatMap(({ relativePath, lines }) =>
      lines.flatMap((line, index) => {
        if (!BLUR_BACKDROP_PATTERN.test(line)) {
          return [];
        }
        const nearby = lines.slice(
          Math.max(0, index - BACKDROP_PAIR_WINDOW),
          index + BACKDROP_PAIR_WINDOW + 1,
        );
        return nearby.some((candidate) => WEBKIT_BACKDROP_PATTERN.test(candidate))
          ? []
          : [`${relativePath}:${index + 1}`];
      }),
    );

    expect(
      unpaired,
      [
        "macOS 14 / Safari 17 WKWebView ignores unprefixed backdrop-filter.",
        `Add -webkit-backdrop-filter within ${BACKDROP_PAIR_WINDOW} lines of each of these:`,
        ...unpaired.map((hit) => `  ${hit}`),
      ].join("\n"),
    ).toEqual([]);
  });
});
