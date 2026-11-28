// K4: Control UI brand slots, page title, PWA manifest and notification titles say "C.le.".
// Matches Super Pinkie patch/apply-brand-text.mjs (INDEX + SERVICE_WORKER rules) for these slots.
// Brand slots render the shared `BRAND_NAME` constant (ui/src/lib/brand.ts), whose value is pinned
// to "C.le." below; literal "C.le." is also accepted so the assertion stays form-agnostic while
// still requiring exactly one brand slot per location.
// Technical names (custom elements, CSS classes, storage keys) and locale bundles are untouched.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), "utf8");
const count = (text: string, needle: string) => text.split(needle).length - 1;
const countMatches = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const WORD = /(?<![\w$.-])OpenClaw(?![\w$-])/;
// Brand value at a slot is either the literal or the shared constant.
const BRAND = String.raw`(?:C\.le\.|\$\{BRAND_NAME\})`;

describe("K4 Control UI display name", () => {
  it("pins the shared brand constant", () => {
    expect(read("ui/src/lib/brand.ts")).toContain('export const BRAND_NAME = "C.le.";');
  });

  it("brand slots show C.le.", () => {
    const slots: Array<[string, RegExp, number]> = [
      [
        "ui/src/components/app-sidebar.ts",
        new RegExp(`<span class="sidebar-brand__title">${BRAND}</span>`, "g"),
        1,
      ],
      ["ui/src/components/app-sidebar.ts", new RegExp(`alt=(?:"C\\.le\\."|\\$\\{BRAND_NAME\\})`, "g"), 1],
      ["ui/src/components/app-topbar.ts", new RegExp(`aria-label=(?:"C\\.le\\."|\\$\\{BRAND_NAME\\})`, "g"), 1],
      [
        "ui/src/components/app-topbar.ts",
        new RegExp(`<span class="topbar-brand__title">${BRAND}</span>`, "g"),
        1,
      ],
      [
        "ui/src/components/dashboard-header.ts",
        new RegExp(`<span class="dashboard-header__breadcrumb-link">${BRAND}</span>`, "g"),
        1,
      ],
      [
        "ui/src/components/login-gate.ts",
        new RegExp(`alt=(?:"C\\.le\\."|\\$\\{BRAND_NAME\\}) />`, "g"),
        1,
      ],
      [
        "ui/src/components/login-gate.ts",
        new RegExp(`<div class="login-gate__title">${BRAND}</div>`, "g"),
        1,
      ],
    ];
    for (const [rel, pattern, n] of slots) {
      expect(countMatches(read(rel), pattern), `${rel}: ${pattern}`).toBe(n);
    }
    expect(count(read("ui/index.html"), "<title>C.le. Control</title>")).toBe(1);
    expect(count(read("ui/public/sw.js"), 'title: "C.le."')).toBe(1);
    expect(count(read("ui/public/sw.js"), 'data.title || "C.le."')).toBe(1);
    const header = read("ui/src/components/dashboard-header.ts");
    expect(header).toMatch(
      new RegExp(`@click=\\$\\{this\\.handleOverviewClick\\}\\s*>\\s*${BRAND}\\s*</a>`),
    );
    expect(header).toContain('["openclaw", "c.le."].includes(rawAgentLabel.toLowerCase())');
    const manifest = JSON.parse(read("ui/public/manifest.webmanifest")) as Record<string, string>;
    expect(manifest.name).toBe("C.le. Control");
    expect(manifest.short_name).toBe("C.le.");
  });

  it("leaves no upstream product name in those files' visible text", () => {
    for (const rel of [
      "ui/src/components/app-sidebar.ts",
      "ui/src/components/app-topbar.ts",
      "ui/src/components/login-gate.ts",
      "ui/index.html",
      "ui/public/manifest.webmanifest",
      "ui/public/sw.js",
    ]) {
      const hits = read(rel)
        .split("\n")
        .filter((line) => WORD.test(line));
      expect(hits, rel).toEqual([]);
    }
  });

  it("keeps technical names", () => {
    expect(read("ui/index.html")).toContain("<openclaw-app");
    expect(read("ui/index.html")).toContain('id="openclaw-mount-fallback-title"');
    expect(read("ui/src/components/app-sidebar.ts")).toContain("openclaw-native-macos");
    expect(read("ui/src/i18n/locales/en.ts")).toContain('title: "OpenClaw mobile"');
  });
});
