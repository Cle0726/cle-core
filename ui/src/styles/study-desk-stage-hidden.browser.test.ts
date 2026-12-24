import { afterEach, expect, it } from "vitest";
import desk from "./study-desk-core.css?inline";
import stage from "./study-game-stage.css?inline";

let fixture: HTMLDivElement | undefined;
let style: HTMLStyleElement | undefined;

afterEach(() => {
  style?.remove();
  fixture?.remove();
});

it.each(["day", "night"])(
  "keeps inactive battle hearts and encounter banner hidden in %s, without blocking reveal",
  (theme) => {
    style = document.createElement("style");
    // In the actual build the game stage boot sheet follows styles.css.
    style.textContent = `${desk}\n${stage}`;
    document.head.append(style);
    fixture = document.createElement("div");
    fixture.id = "pinkie-study-desk";
    fixture.className = "pk-ink";
    fixture.dataset.theme = theme;
    fixture.innerHTML = `
      <div class="pkq-band">
        <div class="pkq-plate is-hero">
          <span class="pkq-plate__row"><b>日常碧琪</b><small>气势</small></span>
          <div class="pkq-hearts" role="img" hidden></div>
          <div class="pkq-gauge"><i></i></div>
        </div>
        <div class="pkq-banner" hidden><small>训练</small><b>遭遇</b></div>
      </div>`;
    document.body.append(fixture);
    const hearts = fixture.querySelector<HTMLElement>(".pkq-hearts")!;
    const banner = fixture.querySelector<HTMLElement>(".pkq-banner")!;
    const plate = fixture.querySelector<HTMLElement>(".pkq-plate")!;
    const display = (el: HTMLElement) => getComputedStyle(el).display;
    expect(display(hearts)).toBe("none");
    expect(display(banner)).toBe("none");
    const collapsedHeight = plate.getBoundingClientRect().height;
    hearts.hidden = false;
    banner.hidden = false;
    expect(display(hearts)).toBe("flex");
    expect(display(banner)).toBe("grid");
    expect(plate.getBoundingClientRect().height).toBeGreaterThan(collapsedHeight);
    // Repeated hide restores the original HUD geometry rather than leaving
    // an empty heart row or a dark banner across the stage.
    hearts.hidden = true;
    banner.hidden = true;
    expect(plate.getBoundingClientRect().height).toBe(collapsedHeight);
    expect(display(hearts)).toBe("none");
    expect(display(banner)).toBe("none");
    // Coexistence with the old Product rule changes neither geometry nor hide.
    const legacyRule = style.sheet!.insertRule(
      "#pinkie-study-desk [hidden] {}",
      style.sheet!.cssRules.length,
    );
    (style.sheet!.cssRules[legacyRule] as CSSStyleRule).style.setProperty(
      "display",
      "none",
      "important",
    );
    expect(plate.getBoundingClientRect().height).toBe(collapsedHeight);
    hearts.hidden = false;
    banner.hidden = false;
    expect(display(hearts)).toBe("flex");
    expect(display(banner)).toBe("grid");
  },
);
