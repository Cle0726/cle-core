import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PINKIE_ICONS } from "../lib/pinkie-icons.ts";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const css = read("./boot/824-pinkie-icons.css");
const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
const motionStart = code.indexOf("@media (prefers-reduced-motion: no-preference)");
const outside = code.slice(0, motionStart);
const inside = code.slice(motionStart);

const markupClasses = new Set(
  PINKIE_ICONS.names.flatMap((name) =>
    [...PINKIE_ICONS.markup(name).matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)),
  ),
);

describe("pinkie-icons.css (K6: laolao-icons.css)", () => {
  it("follows the K6 CSS rules", () => {
    // Preserve exactly the four legacy placement declarations, with no
    // important declarations permitted outside these three selectors.
    const priorities = [...code.matchAll(/([^{}]+)\{([^{}]*!important[^{}]*)\}/g)].map(
      ([, selector, body]) => [
        selector.trim().replace(/\s+/g, " "),
        [...body.matchAll(/([\w-]+):\s*([^;]+!important);/g)].map(([, property, value]) => [
          property,
          value,
        ]),
      ],
    );
    expect(priorities).toEqual([
      [
        "html .sidebar .sidebar-new-session:has(> .pinkie-new-session-ic) > .sidebar-new-session__icon",
        [["display", "none !important"]],
      ],
      [
        "html .sidebar .sidebar-new-session > .pinkie-new-session-ic",
        [
          ["width", "17px !important"],
          ["height", "17px !important"],
        ],
      ],
      [
        "html .sidebar.sidebar--collapsed .sidebar-new-session:not(.sidebar-new-session--worktree) > .pinkie-new-session-ic",
        [["display", "inline-flex !important"]],
      ],
    ]);
    expect(code.match(/!important/g)).toHaveLength(4);
    expect(code).not.toMatch(/light-dark\(/);
    expect(code).not.toMatch(/:host-context/);
    expect(code).not.toMatch(/data-pinkie-night/);
    expect(code).toMatch(/:root\[data-theme-mode="dark"\] \.pinkie-ic \{\s*--pk-mark: #f28ab8;/);
  });

  it("draws icons as thin currentColor lines with a pink mark", () => {
    const base = code.match(/(?:^|\})\s*\.pinkie-ic \{([^}]*)\}/)?.[1] ?? "";
    expect(base).toMatch(/fill: none;/);
    expect(base).toMatch(/stroke: currentColor;/);
    expect(base).toMatch(/stroke-width: 1\.6;/);
    expect(base).toMatch(/--pk-mark: var\(--accent, #d9508d\);/);
    expect(code).toMatch(/\.pinkie-ic \.pk-a \{\s*stroke: var\(--pk-mark\);/);
    expect(code).toMatch(/\.pinkie-ic \.pk-f \{\s*fill: var\(--pk-mark\);\s*stroke: none;/);
  });

  it("puts every animation and transition behind the reduced-motion gate", () => {
    expect(motionStart).toBeGreaterThan(0);
    expect(outside).not.toMatch(/\b(animation|transition)\s*:/);
    expect(inside).toMatch(/animation:/);
    expect(
      inside
        .match(/^\s{2}[^\s@}][^{]*\{/gm)
        ?.every((rule) => rule.includes(":where(html:not([data-pinkie-reduce-motion]))")),
    ).toBe(true);
  });

  it("styles only classes the native icons actually use", () => {
    const used = new Set([...code.matchAll(/\.(pk-[a-z]+)/g)].map((m) => m[1]));
    for (const cls of used) {
      expect(markupClasses.has(cls), cls).toBe(true);
    }
    for (const cls of markupClasses) {
      if (cls !== "pinkie-ic") {
        expect(used.has(cls), cls).toBe(true);
      }
    }
  });

  it("defines every keyframe it uses", () => {
    const defined = new Set([...code.matchAll(/@keyframes ([a-z-]+)/g)].map((m) => m[1]));
    const used = new Set([...code.matchAll(/\b(pinkie-ic-[a-z]+) [0-9.]+s/g)].map((m) => m[1]));
    expect([...used].filter((name) => !defined.has(name))).toEqual([]);
  });

  it("does not carry the app-wide svg catch-all (ruling 12-07 19:21)", () => {
    expect(code).not.toMatch(/\)\s*svg:where\(/);
    expect(code).not.toMatch(/:active/);
    expect(code).not.toMatch(/\[role="menu"\]/);
  });

  it("migrates only the caret / chevron hover nudge and expanded flip, behind the motion gate", () => {
    const arrows = [
      ...code.matchAll(/([^{}]*svg\[class\*="(?:caret|chevron)"\][^{}]*)\{([^}]*)\}/g),
    ];
    expect(arrows).toHaveLength(3);
    for (const [, selector] of arrows) {
      expect(code.indexOf(selector)).toBeGreaterThan(motionStart);
      expect(selector).toContain(":where(html:not([data-pinkie-reduce-motion]))");
      expect(selector).toMatch(/:is\(button, \[role="button"\], summary\)/);
    }
    const decls = arrows.map((match) => match[2].trim());
    expect(decls).toEqual([
      "transition: transform 0.28s cubic-bezier(0.3, 1.6, 0.5, 1);",
      "transform: translateY(1.5px);",
      "transform: rotate(180deg);",
    ]);
    expect(arrows[1][1]).toMatch(/:is\(:hover, :focus-visible\)/);
    expect(arrows[2][1]).toMatch(/\[aria-expanded="true"\]/);
  });

  it("is picked up by the N21 stylesheet registry, not the shared styles entry", () => {
    expect(read("../boot/registry.ts")).toContain(
      'import.meta.glob("../styles/boot/*.css", { eager: true })',
    );
    expect(read("../styles.css")).not.toContain("pinkie-icons.css");
  });
});
