import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("keeps completed exam targets as opaque as active targets", () => {
  const style = document.createElement("style");
  const here = dirname(fileURLToPath(import.meta.url));
  style.textContent = readFileSync(resolve(here, "../../styles/study-game-hud.css"), "utf8");
  const desk = document.createElement("div");
  desk.id = "pinkie-study-desk";
  const card = document.createElement("button");
  card.className = "pkg-target";
  desk.append(card);
  document.head.append(style);
  document.body.append(desk);
  try {
    expect(getComputedStyle(card).display).toBe("flex");
    for (const phase of ["build", "after"]) {
      card.dataset.phase = phase;
      expect(Number(getComputedStyle(card).opacity || "1"), phase).toBe(1);
    }
  } finally {
    desk.remove();
    style.remove();
  }
});
