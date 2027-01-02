/// <reference types="vite/client" />

import { expect, it } from "vitest";
import sessionTools from "./boot/758-session-tools.css?inline";
import classicShell from "./classic-shell.css?inline";

// Product's membership bar compacts ordinary icons, but the classic More
// trigger must remain 32px because its left edge anchors the open menu.
const membershipLayout = `
  html .sidebar:not(.sidebar--collapsed) .sidebar-footer-bar:has(.pinkie-connection-status) .sidebar-footer-icon {
    flex: 0 0 auto; width: 26px; min-width: 26px;
  }
`;

it.each([false, true])("keeps footer sizing with legacy classic owner present=%s", (legacy) => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const view = frame.contentWindow!;
    doc.documentElement.setAttribute("data-laolao-classic-shell", "1");
    const style = doc.createElement("style");
    style.textContent = classicShell + sessionTools + membershipLayout;
    doc.head.append(style);
    if (legacy) {
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = "data:text/css,#/laolao-classic-shell.css";
      doc.head.append(link);
    }
    doc.body.innerHTML = `
      <aside class="sidebar"><div class="sidebar-shell__footer"><div class="sidebar-footer-bar">
        <button class="pinkie-connection-status"></button>
        <a class="sidebar-footer-icon"></a>
        <button class="sidebar-brand__icon sidebar-footer-icon laolao-footer-more"><svg></svg></button>
        <openclaw-tooltip style="display:contents" data-laolao-footer-secondary="1">
          <button class="secondary"></button>
        </openclaw-tooltip>
      </div></div></aside>
      <div class="laolao-footer-overflow">
        <button class="laolao-footer-overflow__item laolao-footer-overflow__page"><svg></svg></button>
      </div>`;
    const css = (selector: string) => view.getComputedStyle(doc.querySelector(selector)!);
    const more = css(".laolao-footer-more");
    const pageIcon = css(".laolao-footer-overflow__page svg");
    expect(css(".secondary").display === "none").toBe(!legacy);
    if (!legacy) {
      expect(css(".laolao-footer-more svg").width).toBe("17px");
    }
    expect({
      moreWidth: more.width,
      moreMin: more.minWidth,
      moreFlex: more.flexBasis,
      settingsWidth: css("a.sidebar-footer-icon").width,
      iconSize: [pageIcon.width, pageIcon.height],
    }).toEqual({
      moreWidth: legacy ? "26px" : "32px",
      moreMin: legacy ? "26px" : "32px",
      moreFlex: legacy ? "auto" : "32px",
      settingsWidth: "26px",
      iconSize: legacy ? ["16px", "16px"] : ["17px", "17px"],
    });
  } finally {
    frame.remove();
  }
});
