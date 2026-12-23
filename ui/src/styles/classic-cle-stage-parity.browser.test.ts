/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const nativeStyles =
  baseStyles +
  Object.keys(bootStyles)
    .toSorted()
    .map((file) => bootStyles[file])
    .join("\n");

const fixture = `
  <div class="shell shell--chat">
    <aside class="shell-nav"><aside class="sidebar"></aside></aside>
    <div class="topbar"></div>
    <main class="content content--chat">
      <div class="chat-workbench">
        <div class="chat-workbench__main">
          <div class="chat-thread"><div class="chat-thread-inner">
            <div class="chat-group chat-group--process">
              <details open data-live="1" class="pinkie-process">
                <summary class="pinkie-process__summary">运行中</summary>
                <div class="pinkie-process__rows">步骤</div>
              </details>
            </div>
          </div></div>
        </div>
        <aside class="chat-workspace-rail"></aside>
      </div>
    </main>
  </div>`;

function mount(width: number, mode: string, dark: boolean) {
  const frame = document.createElement("iframe");
  frame.style.cssText = `width:${width}px;height:720px;border:0`;
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const view = frame.contentWindow!;
  const style = doc.createElement("style");
  style.textContent = nativeStyles;
  doc.head.append(style);
  const root = doc.documentElement;
  root.setAttribute("data-laolao-classic-shell", "1");
  root.setAttribute("data-laolao-mode", mode);
  root.setAttribute("data-theme-mode", dark ? "dark" : "light");
  if (dark) {
    root.setAttribute("data-pinkie-night", "1");
  }
  doc.body.innerHTML = fixture;
  return { frame, doc, view };
}

function properties(view: Window, doc: Document) {
  const shell = view.getComputedStyle(doc.querySelector("main.content")!);
  const stage = view.getComputedStyle(doc.querySelector(".pinkie-process")!);
  return {
    marginRight: shell.marginRight,
    minWidth: shell.minWidth,
    backgroundColor: stage.backgroundColor,
    backgroundImage: stage.backgroundImage,
    boxShadow: stage.boxShadow,
    border: stage.borderTopWidth,
    padding: stage.padding,
    margin: stage.margin,
    radius: stage.borderRadius,
  };
}

const modes = ["chat", "project", "thinking", "learning", "unrestricted", "metre"];

describe("classic shell and CLE stage native stylesheet parity", () => {
  it.each(modes)("retains the legacy shell rail spacing and unboxed stage in %s", (mode) => {
    for (const width of [760, 1440]) {
      for (const dark of [false, true]) {
        const { frame, doc, view } = mount(width, mode, dark);
        try {
          expect(properties(view, doc)).toEqual({
            marginRight: "42px",
            minWidth: "0px",
            backgroundColor: "rgba(0, 0, 0, 0)",
            backgroundImage: "none",
            boxShadow: "none",
            border: "0px",
            padding: "0px",
            margin: "2px 0px",
            radius: "0px",
          });
        } finally {
          frame.remove();
        }
      }
    }
  });

  it("does not claim either visual region while its legacy stylesheet owns it", async () => {
    const { frame, doc, view } = mount(1440, "chat", false);
    try {
      const inject = (name: string, css: string) =>
        new Promise<void>((resolve, reject) => {
          const link = doc.createElement("link");
          link.rel = "stylesheet";
          // Synthetic distinctive values verify native guards, with no network.
          link.href = `data:text/css,${encodeURIComponent(css)}#/${name}`;
          link.addEventListener("load", () => resolve(), { once: true });
          link.addEventListener(
            "error",
            () => reject(new Error(`fixture stylesheet failed: ${name}`)),
            { once: true },
          );
          doc.head.append(link);
        });
      await inject(
        "laolao-classic-shell.css",
        'html[data-laolao-classic-shell="1"] .shell.shell--chat > main.content {margin-right:17px;}',
      );
      await inject(
        "laolao-cle-stage.css",
        ".pinkie-process {background:rgb(1,2,3);padding:7px;margin:9px;border:1px solid;border-radius:3px;}",
      );
      const style = properties(view, doc);
      expect(style.marginRight).toBe("17px");
      expect(style.backgroundColor).toBe("rgb(1, 2, 3)");
      expect(style.padding).toBe("7px");
      expect(style.margin).toBe("9px");
      expect(style.border).toBe("1px");
      expect(style.radius).toBe("3px");
    } finally {
      frame.remove();
    }
  });
});
