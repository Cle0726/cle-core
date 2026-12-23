import { afterEach, expect, it } from "vitest";
import desk from "../study-desk-core.css?inline";
import views from "../study-desk-views.css?inline";
import drillPaper from "./261-study-desk-drill-paper.css?inline";

let style: HTMLStyleElement | undefined;
let fixture: HTMLElement | undefined;

afterEach(() => {
  style?.remove();
  fixture?.remove();
});

it("restores the textured day drill page without altering night or other views", () => {
  style = document.createElement("style");
  style.textContent = [desk, views].join("\n");
  document.head.append(style);
  fixture = document.createElement("div");
  fixture.id = "pinkie-study-desk";
  fixture.className = "pk-ink";
  fixture.dataset.theme = "day";
  fixture.style.setProperty(
    "--paper-texture",
    'url("data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27/%3E")',
  );
  fixture.innerHTML =
    '<section class="view glass pk-drill"></section><section class="view glass"></section>';
  document.body.append(fixture);
  const drill = fixture.querySelector(".pk-drill")!;
  const reference = fixture.querySelector(".view:not(.pk-drill)")!;
  const background = (el: Element) => getComputedStyle(el).background;
  const daylight = background(reference);
  expect(daylight).toContain("data:image/svg+xml");
  fixture.dataset.theme = "night";
  const nightDrill = background(drill);
  const nightReference = background(reference);
  fixture.dataset.theme = "day";
  style.textContent += "\n" + drillPaper;
  expect(background(drill)).toBe(daylight);
  expect(background(reference)).toBe(daylight);
  fixture.dataset.theme = "night";
  expect(background(drill)).toBe(nightDrill);
  expect(background(reference)).toBe(nightReference);
});
