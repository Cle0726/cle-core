/**
 * K6-17 icons: pure SVG markup registry migrated verbatim from super-pinkie
 * `ui/injections/laolao-icons.js` (51 lines).
 *
 * The injection exposes `window.PinkieIcons.markup(name)` / `.node(name)` /
 * `.names` to many other injections (session-list, link-viewer, sidebar,
 * session-tools, laser-pointer, classic-shell). This module reproduces the
 * exact markup and name order so those read-only consumers keep working when
 * they migrate; a boot installer can install the same frozen object under
 * `window.PinkieIcons` without changing any call site.
 *
 * No DOM reads/writes at import time, no CSS, no window globals defined here.
 */

const STAR = "M0-3c.3 1.9 1.1 2.7 3 3-1.9.3-2.7 1.1-3 3-.3-1.9-1.1-2.7-3-3 1.9-.3 2.7-1.1 3-3z";
const star = (x: number, y: number, scale: number, className: string): string =>
  `<g transform="translate(${x} ${y}) scale(${scale})"><path class="${className}" d="${STAR}"/></g>`;

const ICONS: Record<string, string> = {
  "new-session":
    '<g class="pk-balloon"><ellipse cx="10.5" cy="10.5" rx="5.6" ry="6.4"/><path d="M9.7 16.8l.8 1.1.8-1.1"/></g>' +
    '<path class="pk-string" d="M10.5 17.9c.2 1.2-1.3 1.7-.6 3.3"/><path class="pk-plus pk-a" d="M18 3.6v4.4M15.8 5.8h4.4"/>',
  temp:
    '<g class="pk-balloon"><ellipse cx="12" cy="10" rx="5.8" ry="6.6" stroke-dasharray="2.3 2.5"/></g>' +
    '<path class="pk-string" d="M12 16.8c.2 1.4-1.3 1.9-.6 3.9"/>',
  search:
    '<g class="pk-lens"><circle cx="10.5" cy="10.5" r="6.2"/><path d="M15.3 15.3L20 20"/></g>' +
    star(10.5, 10.5, 0.82, "pk-twinkle pk-f"),
  works:
    '<path d="M6.6 13h10.8l-1.4 7.2H8z"/><path d="M12 14.2v4.8" opacity=".5"/>' +
    '<path class="pk-frost" d="M6 13c-1.1-2.2.5-4.3 2.6-4.1.2-2.3 1.9-3.5 3.4-3.5s3.2 1.2 3.4 3.5c2.1-.2 3.7 1.9 2.6 4.1"/>' +
    '<circle class="pk-cherry pk-f" cx="12" cy="3.6" r="1.35"/>',
  moon:
    '<path class="pk-moon" d="M18.6 14.7A7.6 7.6 0 1 1 9.3 5.4a6 6 0 0 0 9.3 9.3z"/>' +
    star(17.2, 6.2, 0.78, "pk-twinkle pk-f"),
  sun:
    '<g class="pk-rays"><path d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M5.5 18.5l1.6-1.6M16.9 7.1l1.6-1.6"/></g>' +
    '<circle cx="12" cy="12" r="4.4"/><circle class="pk-twinkle pk-f" cx="12" cy="12" r="1.5"/>',
  wand:
    '<path class="pk-wand" d="M4.8 19.2L13.6 10.4"/>' +
    star(16.3, 7.7, 1.25, "pk-twinkle pk-f") +
    '<path class="pk-spark pk-a" d="M6.2 6.4v2.2M5.1 7.5h2.2"/><path class="pk-spark pk-a" d="M19 15.4v2.2M17.9 16.5h2.2"/>',
  globe:
    '<circle cx="12" cy="12" r="8"/><path d="M4 12h16" opacity=".6"/>' +
    '<path class="pk-sweep pk-a" pathLength="100" d="M12 4c2.7 2.5 2.7 13.5 0 16"/>' +
    '<path d="M12 4c-2.7 2.5-2.7 13.5 0 16" opacity=".6"/>',
  more:
    '<circle class="pk-dot pk-solid" cx="6" cy="12" r="1.4"/>' +
    '<circle class="pk-dot pk-f" cx="12" cy="12" r="1.4"/>' +
    '<circle class="pk-dot pk-solid" cx="18" cy="12" r="1.4"/>',
  "party-space":
    '<g><path class="pk-a" d="M12.95 4.8A3.9 4.55 0 1 1 14.4 12.7"/>' +
    '<path d="M15.45 12.95c-.1 2.2 1.05 3.35.2 5.55" opacity=".6"/></g>' +
    '<g class="pk-balloon"><ellipse cx="9.45" cy="9.8" rx="4.75" ry="5.55"/><path d="M8.75 15.4l.7 1.1.7-1.1"/>' +
    '<path class="pk-string" d="M9.45 16.5c.2 1.5-1.15 2.3-.4 4"/></g>' +
    '<path class="pk-spark pk-a" d="M19.5 13.8v2.2M18.4 14.9h2.2"/>',
  roundtable:
    '<g><path d="M16.1 4.61a8.45 8.45 0 0 1 3.29 3.29"/><path d="M19.39 16.1a8.45 8.45 0 0 1-3.29 3.29"/>' +
    '<path d="M7.9 19.39a8.45 8.45 0 0 1-3.29-3.29"/><path d="M4.61 7.9a8.45 8.45 0 0 1 3.29-3.29"/></g>' +
    '<circle cx="12" cy="12" r="4.75" opacity=".68"/>' +
    star(12, 12, 0.86, "pk-twinkle pk-f"),
  "power-tuning":
    '<path d="M4.2 6.2h2.9"/><path d="M10.9 6.2h8.9" opacity=".55"/><circle cx="9" cy="6.2" r="1.9"/>' +
    '<path d="M4.2 12h8.6"/><path d="M17.6 12h2.2" opacity=".55"/><circle class="pk-f" cx="15.2" cy="12" r="2.35"/>' +
    '<path d="M4.2 17.8h4.5"/><path d="M12.5 17.8h7.3" opacity=".55"/><circle cx="10.6" cy="17.8" r="1.9"/>',
  whiteboard:
    '<rect x="3.5" y="4.5" width="17" height="13" rx="2"/>' +
    '<path class="pk-a" d="M7.5 13.5c1.6-2.4 3-3.2 4.3-1.4 1.1 1.5 2.3 1.2 4.4-1.6"/>' +
    '<path d="M9 20.5h6"/>',
};

export const PINKIE_ICON_NAMES: readonly string[] = Object.freeze(Object.keys(ICONS));

/** Exact `window.PinkieIcons.markup(name)` replacement. */
export function pinkieIconMarkup(name: string): string {
  return Object.hasOwn(ICONS, name)
    ? `<svg class="pinkie-ic" data-pinkie-ic="${name}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`
    : "";
}

/** Exact `window.PinkieIcons.node(name)` replacement. */
export function pinkieIconNode(name: string): SVGElement | null {
  const html = pinkieIconMarkup(name);
  if (!html || typeof document === "undefined") {
    return null;
  }
  const holder = document.createElement("span");
  holder.innerHTML = html;
  return holder.firstElementChild as SVGElement | null;
}

/** A frozen object matching the injection's `window.PinkieIcons` shape. */
export const PINKIE_ICONS = Object.freeze({
  markup: pinkieIconMarkup,
  node: pinkieIconNode,
  names: PINKIE_ICON_NAMES,
});
