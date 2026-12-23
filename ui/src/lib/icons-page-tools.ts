/** Exact line marks from Product laolao-page-tools.js. Separate from the
 * animated PinkieIcons registry: callers require the pinkie-page-mark class. */
export const PAGE_ICON_PATHS = Object.freeze({
  feedback: "M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM4 7l8 6 8-6",
  terminal: "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm3 4 3 3-3 3m6 0h4",
  back: "M10 5 3 12l7 7M3 12h17",
  mode: "M3 18V9l5-4 4 4 4-4 5 4v9M8 12v6m8-6v6M3 21h18",
  style: "M4 17 15.5 5.5a2.2 2.2 0 0 1 3 3L7 20l-4 1 1-4Zm9-9 3 3m-4 9h9",
  bell: "M5 11a7 7 0 0 1 14 0v3l2 3H3l2-3Zm5 9q2 2 4 0M12 2v2",
  model: "m12 2 9 5-9 5-9-5 9-5ZM3 11v6l9 5 9-5v-6m-9 1v10",
  shield: "m12 2 8 3v6q0 7-8 11-8-4-8-11V5l8-3Zm-4 10 3 3 5-6",
  tone: "M3 14v-4m4 9V5m5 17V2m5 15V7m4 7v-4",
  phone: "M7 3h10q2 0 2 2v14q0 2-2 2H7q-2 0-2-2V5q0-2 2-2Zm4 15h2m-3-12h4",
  about: "M21 12a9 9 0 1 1-9-9M12 11v6m0-10v.4M18 2v6m-3-3h6",
  network: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z",
  key: "M13 14a6 6 0 1 0-3-3l-7 7v3h4v-3h3Zm3-7h.1",
  warning: "M10 4q2-3 4 0l8 14q1 2-2 2H4q-3 0-2-2Zm2 5v4m0 3v.2",
  alarm: "M4 13a8 8 0 1 0 16 0 8 8 0 1 0-16 0ZM12 9v4l3 2M3 6l4-3m10 0 4 3",
  plug: "M8 3v5m8-5v5M5 8h14v2a7 7 0 0 1-14 0Zm7 9v5",
  apps: "M3 4h8v7H3Zm11 0h7v7h-7ZM3 14h8v6H3Zm14.5 0v6M14 17h7",
  recap: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11ZM17 3v6m-3-3h6",
  effects: "M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM18 2v6m-3-3h6",
  render: "M3 5h18v14H3ZM3 16l5-5 5 5 4-4 4 4M15 9h.2",
  history: "M7 4h10q4 0 4 4v6q0 4-4 4h-6l-6 3v-4q-2-1-2-4V8q0-4 4-4Zm1 5h8m-8 4h5",
  warmup: "M14 2 4 14h7l-1 8 10-12h-7Z",
  ink: "M4 20 7 8l13-5-5 13-11 4Zm0 0 7-7m-1-1a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0Z",
});

type PageIconName = keyof typeof PAGE_ICON_PATHS;
const SVG_NS = "http://www.w3.org/2000/svg";

export function putPageIcon(host: Element, name: string): void {
  if (!Object.hasOwn(PAGE_ICON_PATHS, name)) {
    return;
  }
  const svg = host.ownerDocument.createElementNS(SVG_NS, "svg");
  const mark = host.ownerDocument.createElementNS(SVG_NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "pinkie-page-mark");
  svg.setAttribute("aria-hidden", "true");
  mark.setAttribute("d", PAGE_ICON_PATHS[name as PageIconName]);
  svg.append(mark);
  host.append(svg);
}
