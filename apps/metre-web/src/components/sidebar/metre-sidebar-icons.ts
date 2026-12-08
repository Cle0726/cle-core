// Pure, dependency-free inline-SVG icon set for the Metre sidebar (1:1 visual
// parity rebuild). Every icon is a plain `SVGTemplateResult` built from
// `lit`'s `svg` tagged template -- no DOM access, no gateway access, no
// external image/font assets, no third-party brand names. Stroke icons use
// `currentColor` so a consuming component controls color purely via CSS
// `color`; the pixel "M" mode mark uses `fill="currentColor"` for its ink
// cells and the `.mode-logo__bob` class (styled by the caller) for its
// accent pendulum-weight cells.

import { svg, type SVGTemplateResult } from "lit";

/** Magnifying glass -- used for the top icon row and the "搜索" nav item. */
export function iconSearch(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <circle cx="9" cy="9" r="5.25" />
    <path d="M13 13l3.5 3.5" />
  </svg>`;
}

/** "[K]" command-palette glyph: a bracket pair around a short key mark. */
export function iconPalette(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <path d="M7 4.5H5.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H7" />
    <path d="M13 4.5h1.5a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H13" />
    <path d="M9.2 7.2v5.6M9.2 7.2l1.6 1.6M9.2 12.8l1.6-1.6" />
  </svg>`;
}

/** Refresh / sync: two curved arrows forming a loop. */
export function iconSync(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <path d="M4.5 9a5.5 5.5 0 0 1 9.3-3.8M15.5 11a5.5 5.5 0 0 1-9.3 3.8" />
    <path d="M13.3 4.6l.7 2.1-2.1.5M6.7 15.4l-.7-2.1 2.1-.5" />
  </svg>`;
}

/** Sidebar collapse/expand: a bordered rectangle with a vertical divider. */
export function iconSidebarToggle(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="14" height="12" rx="1.5" />
    <path d="M8.5 4v12" />
  </svg>`;
}

/** "+" used inside the primary new-conversation button. */
export function iconPlus(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <path d="M10 4.5v11M4.5 10h11" />
  </svg>`;
}

/** "总谱" (score/board): a table-like grid. */
export function iconScore(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3.5 4.5h13v11h-13z" />
    <path d="M3.5 8.5h13M8.5 8.5v7" />
  </svg>`;
}

/** "作品" (works): two overlapping rounded rectangles (file/workbench). */
export function iconWorks(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
    <rect x="3.5" y="6.5" width="10" height="10" rx="2" />
    <path d="M7 6.5V5.5a2 2 0 0 1 2-2h5.5a2 2 0 0 1 2 2V11a2 2 0 0 1-2 2h-1" />
  </svg>`;
}

/** "筛选" (filter): a funnel. */
export function iconFilter(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    <path d="M4 4.5h12l-4.5 5.5v5l-3 1.5v-6.5z" />
  </svg>`;
}

/** "用量" (usage): ascending bar chart. */
export function iconUsage(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
    <path d="M4 16.5v-10M8.5 16.5v-6M13 16.5v-8.5M16.5 16.5v-4" />
  </svg>`;
}

/** Settings gear, used by the bottom-bar settings button. */
export function iconSettings(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <circle cx="10" cy="10" r="2.5" />
    <path d="M10 2.5v2.5M10 15v2.5M2.5 10H5M15 10h2.5M4.8 4.8l1.75 1.75M13.45 13.45l1.75 1.75M15.2 4.8l-1.75 1.75M6.55 13.45l-1.75 1.75" />
  </svg>`;
}

/** "更多" (more): three horizontal dots, used by the bottom-bar more button. */
export function iconMore(): SVGTemplateResult {
  return svg`<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
    <circle cx="4.5" cy="10" r="1.4" />
    <circle cx="10" cy="10" r="1.4" />
    <circle cx="15.5" cy="10" r="1.4" />
  </svg>`;
}

// ---------- 13x11 pixel "M" mode mark ----------
// '#' = ink (currentColor), '@' = pendulum bob (styled via the caller's
// `.mode-logo__bob` rule, typically `fill: var(--metre-accent)`). Mirrors the
// hand-authored matrix cell-for-cell; this module only renders it as SVG
// path data (a `<rect>` grid would also work, but a single compound path
// per color keeps the DOM to two nodes).
const LOGO_ROWS: readonly string[] = [
  "...##...##...",
  "...##...##...",
  "...##...##...",
  "..#..#.@@.#..",
  "..#..#.@@.#..",
  "..#..#.#..#..",
  "..#...#...#..",
  ".#....#....#.",
  ".#....#....#.",
  ".#....#....#.",
  "#############",
];

function buildLogoPaths(): { readonly ink: string; readonly bob: string } {
  let ink = "";
  let bob = "";
  LOGO_ROWS.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      const d = `M${x + 0.06} ${y + 0.06}h0.88v0.88h-0.88z`;
      if (cell === "#") {
        ink += d;
      }
      if (cell === "@") {
        bob += d;
      }
    });
  });
  return { ink, bob };
}

const LOGO_PATHS = buildLogoPaths();

/** The 13x11 pixel "M" mode mark used by the bottom mode-switcher pill. */
export function iconModeMark(): SVGTemplateResult {
  return svg`<svg
    class="mode-logo"
    viewBox="0 0 13 11"
    shape-rendering="crispEdges"
    role="img"
    aria-label="Metre"
  >
    <path d=${LOGO_PATHS.ink} fill="currentColor" />
    <path d=${LOGO_PATHS.bob} class="mode-logo__bob" />
  </svg>`;
}
