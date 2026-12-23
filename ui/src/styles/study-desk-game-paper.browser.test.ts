import { afterEach, expect, it } from "vitest";
import desk from "./study-desk-core.css?inline";
import hud from "./study-game-hud.css?inline";

let style: HTMLStyleElement | undefined;
let fixture: HTMLElement | undefined;

afterEach(() => {
  style?.remove();
  fixture?.remove();
});

it("keeps the game paper in sync with the star color despite a later v1 glass transition", () => {
  style = document.createElement("style");
  // The Product still loads the v1 desk sheet after native styles. Its
  // glass transition must not restore a paint-heavy day-to-night crossfade.
  style.textContent = `${hud}\n${desk}\n#pinkie-study-desk .glass {
    transition: background 0.4s, border-color 0.4s;
  }`;
  document.head.append(style);
  fixture = document.createElement("div");
  fixture.id = "pinkie-study-desk";
  fixture.className = "pk-ink";
  fixture.dataset.theme = "day";
  fixture.innerHTML = `<section class="view glass pkg-camp" data-view="today">
    <div class="pkg-purse"><span class="pkg-glyph" data-kind="stars">★</span></div>
  </section>`;
  document.body.append(fixture);
  const paper = fixture.querySelector(".view")!;
  const star = fixture.querySelector(".pkg-glyph")!;
  expect(getComputedStyle(paper).backgroundColor).toBe("rgb(250, 246, 241)");
  expect(getComputedStyle(paper).transitionProperty).toBe("transform, opacity");
  expect(getComputedStyle(star).color).toBe("rgb(148, 100, 20)");

  fixture.dataset.theme = "night";
  expect(getComputedStyle(paper).backgroundColor).toBe("rgb(28, 22, 32)");
  expect(getComputedStyle(star).color).toBe("rgb(242, 193, 78)");
  fixture.dataset.theme = "day";
  expect(getComputedStyle(paper).backgroundColor).toBe("rgb(250, 246, 241)");
});
