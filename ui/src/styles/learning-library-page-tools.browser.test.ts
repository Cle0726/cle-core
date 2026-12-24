/// <reference types="vite/client" />

import { expect, it } from "vitest";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const controlStyles =
  baseStyles +
  Object.keys(bootStyles)
    .toSorted()
    .map((file) => bootStyles[file])
    .join("\n");

it.each([
  [390, "light"],
  [820, "dark"],
] as const)("lets the one-page bookshelf receive hits at %ipx in %s", (width, theme) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:600px;border:0`;
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const view = frame.contentWindow!;
    const root = doc.documentElement;
    root.dataset.laolaoMode = "learning";
    root.dataset.themeMode = theme;
    const style = doc.createElement("style");
    style.textContent = controlStyles;
    doc.head.append(style);
    const geometry = doc.createElement("style");
    geometry.textContent = `
      #pinkie-study-desk.fixture-desk { position:absolute; inset:0; width:100%; height:100%; display:block; }
      #pinkie-study-desk.fixture-desk .desk-content { position:absolute; inset:0; display:grid; grid-template-columns:minmax(0,1fr); width:100%; height:100%; }
      #pinkie-study-desk.fixture-desk[data-pages="2"] .desk-content { grid-template-columns:repeat(2,minmax(0,1fr)); }
      #pinkie-study-desk.fixture-desk .desk-page { flex:1; position:relative; display:block; width:100%; height:100%; overflow:visible; }
      #pinkie-study-desk.fixture-desk .desk-page-body { position:absolute; inset:0; width:100%; height:100%; }
      #pinkie-study-desk.fixture-desk .view { position:absolute; inset:0; width:100%; height:100%; transform:none; overflow:visible; }
    `;
    doc.head.append(geometry);
    // The native desk creates the tools as a direct sibling of the page body.
    // Put a synthetic bookshelf action immediately beneath the floating page
    // close control so the browser's real hit-test exposes click interception.
    doc.body.innerHTML = `
      <section id="pinkie-study-desk" class="pk-ink fixture-desk" data-pages="1">
        <div class="desk-content">
          <article class="desk-page" data-view="library" data-focused>
            <header class="desk-page-tools"><span class="desk-page-title">书架</span><button class="desk-page-action">合页</button></header>
            <div class="desk-page-body"><section class="view" data-view="library"><button class="shelf-target" style="position:absolute;inset:26px 28px auto auto;width:26px;height:26px;z-index:1;padding:0">书架</button></section></div>
          </article>
        </div>
      </section>`;
    const desk = doc.querySelector<HTMLElement>("#pinkie-study-desk")!;
    const pane = desk.querySelector<HTMLElement>(".desk-page")!;
    const tools = pane.querySelector<HTMLElement>(".desk-page-tools")!;
    const closePage = tools.querySelector<HTMLButtonElement>("button")!;
    const shelfAction = pane.querySelector<HTMLButtonElement>(".shelf-target")!;
    const hit = (control: HTMLElement) => {
      const rect = control.getBoundingClientRect();
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.height).toBeGreaterThan(0);
      return doc.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    };
    const closeRect = closePage.getBoundingClientRect();
    const shelfRect = shelfAction.getBoundingClientRect();
    expect(shelfRect.left).toBeLessThan(closeRect.right);
    expect(shelfRect.right).toBeGreaterThan(closeRect.left);
    expect(shelfRect.top).toBeLessThan(closeRect.bottom);
    expect(shelfRect.bottom).toBeGreaterThan(closeRect.top);
    expect(shelfAction.contains(hit(shelfAction))).toBe(true);
    expect(view.getComputedStyle(tools).pointerEvents).toBe("none");
    expect(view.getComputedStyle(closePage).pointerEvents).toBe("none");

    // Negative control: remove only the migrated rule from this local iframe.
    // The unchanged, invisible page header is again the pointer hit target.
    const sheet = style.sheet!;
    const index = Array.from(sheet.cssRules).findIndex(
      (rule) =>
        "selectorText" in rule &&
        rule.selectorText ===
          '#pinkie-study-desk[data-pages="1"] .desk-page[data-view="library"] > .desk-page-tools',
    );
    expect(index).toBeGreaterThanOrEqual(0);
    const migratedRule = sheet.cssRules[index].cssText;
    sheet.deleteRule(index);
    expect(view.getComputedStyle(tools).pointerEvents).toBe("auto");
    expect(tools.contains(hit(shelfAction))).toBe(true);
    sheet.insertRule(migratedRule, index);
    expect(shelfAction.contains(hit(shelfAction))).toBe(true);

    // Ordinary single-page tools retain their hit boundary, including the
    // intentionally hidden close button. The desk-chat close remains usable.
    pane.dataset.view = "today";
    expect(view.getComputedStyle(tools).pointerEvents).toBe("auto");
    expect(view.getComputedStyle(closePage).visibility).toBe("hidden");
    expect(tools.contains(hit(closePage))).toBe(true);
    pane.dataset.view = "deskchat";
    expect(view.getComputedStyle(tools).pointerEvents).toBe("auto");
    expect(view.getComputedStyle(closePage).visibility).toBe("visible");
    expect(closePage.contains(hit(closePage))).toBe(true);

    // Both the bookshelf and its neighbouring page keep close controls in a
    // multi-page desk, which must remain independently dismissible.
    pane.dataset.view = "library";
    desk.dataset.pages = "2";
    const sibling = pane.cloneNode(true) as HTMLElement;
    sibling.dataset.view = "stage";
    pane.after(sibling);
    // The native desk's applyRect gives each page a distinct absolute cell.
    pane.style.cssText = "position:absolute;left:0;top:0;width:50%;height:100%";
    sibling.style.cssText = "position:absolute;left:50%;top:0;width:50%;height:100%";
    for (const page of [pane, sibling]) {
      const pageTools = page.querySelector<HTMLElement>(".desk-page-tools")!;
      const pageClose = pageTools.querySelector<HTMLButtonElement>("button")!;
      expect(view.getComputedStyle(pageTools).pointerEvents).toBe("auto");
      expect(pageClose.contains(hit(pageClose))).toBe(true);
    }
  } finally {
    frame.remove();
  }
});
