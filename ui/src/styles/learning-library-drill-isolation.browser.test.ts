import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { DRILL_FIXTURES } from "../lib/study-desk-views/drill.js";
import { createDeskKit, createStudyDeskController } from "../lib/study-desk/index.js";
import base from "./base.css?inline";
import drillPaper from "./boot/261-study-desk-drill-paper.css?inline";
import library from "./learning-library.css?inline";
import deskCore from "./study-desk-core.css?inline";
import deskViews from "./study-desk-views.css?inline";

let controller: ReturnType<typeof createStudyDeskController> | undefined;
const styles: HTMLStyleElement[] = [];
const attributes = [
  "data-laolao-mode",
  "data-pinkie-desk-preview",
  "data-theme-mode",
  "data-pinkie-night",
] as const;
const previous = new Map<string, string | null>();

afterEach(() => {
  controller?.destroy();
  controller = undefined;
  for (const style of styles.splice(0)) {
    style.remove();
  }
  for (const [name, value] of previous) {
    if (value == null) {
      document.documentElement.removeAttribute(name);
    } else {
      document.documentElement.setAttribute(name, value);
    }
  }
  previous.clear();
});

function addStyle(css: string) {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  styles.push(style);
  return style;
}

// Compare the mounted native drill in the same browser document. Comparing
// two cold pages would additionally compare the arena compositor's startup
// state, even if both pages used exactly the same stylesheets.
function snapshot(root: HTMLElement) {
  return [root, ...root.querySelectorAll<HTMLElement>("*")]
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    })
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        element,
        geometry: [rect.x, rect.y, rect.width, rect.height],
        styles: [null, "::before", "::after"].map((pseudo) => {
          const css = getComputedStyle(element, pseudo);
          return [
            css.display,
            css.visibility,
            css.opacity,
            css.color,
            css.background,
            css.border,
            css.boxShadow,
            css.font,
            css.lineHeight,
            css.letterSpacing,
            css.padding,
            css.margin,
            css.transform,
            css.filter,
            css.content,
          ];
        }),
      };
    });
}

it.each(["light", "dark"])(
  "keeps the 820px native drill independent of bookshelf and reader CSS in %s",
  async (theme) => {
    await page.viewport(820, 840);
    const root = document.documentElement;
    for (const name of attributes) {
      previous.set(name, root.getAttribute(name));
    }
    root.dataset.laolaoMode = "learning";
    root.dataset.pinkieDeskPreview = "1";
    root.dataset.themeMode = theme;
    root.toggleAttribute("data-pinkie-night", theme === "dark");
    addStyle([base, deskCore, deskViews, drillPaper].join("\n"));
    const libraryStyle = addStyle(library);
    controller = createStudyDeskController({
      getSessionKey: () => "agent:learning:fixture",
      deskKit: () => createDeskKit(),
      gwRequest: async () => ({}),
      motion: { reduced: true },
      randomId: () => "33333333-3333-4333-8333-333333333333",
    });
    controller.reconcile();
    controller.go("drill", {
      demo: true,
      auto: false,
      items: [structuredClone(DRILL_FIXTURES.choice)],
    });
    await vi.waitFor(() => expect(document.querySelector(".pk-drill .pk-choice")).not.toBeNull());
    const desk = document.querySelector<HTMLElement>("#pinkie-study-desk")!;
    expect(desk.querySelector(".pk-drill .pk-drill-stem")?.textContent).toContain("do-while");
    expect(
      desk.querySelector(".pinkie-library, .pinkie-reader, .pinkie-library-layout"),
    ).toBeNull();
    const withLibrary = snapshot(desk);
    expect(withLibrary.length).toBeGreaterThan(20);
    expect(libraryStyle.sheet?.cssRules.length).toBeGreaterThan(0);
    libraryStyle.sheet!.disabled = true;
    expect(snapshot(desk)).toEqual(withLibrary);
    libraryStyle.sheet!.disabled = false;
    expect(snapshot(desk)).toEqual(withLibrary);
    // Negative control: the same snapshot catches an actual drill-specific
    // rule, so equality is not just a comparison of an empty fixture.
    const index = libraryStyle.sheet!.insertRule(
      "#pinkie-study-desk .pk-drill-stem { font-size: 61px; }",
    );
    expect(snapshot(desk)).not.toEqual(withLibrary);
    libraryStyle.sheet!.deleteRule(index);
    expect(snapshot(desk)).toEqual(withLibrary);
  },
);
