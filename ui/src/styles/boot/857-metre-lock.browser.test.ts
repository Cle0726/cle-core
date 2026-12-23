import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import css from "./857-metre-lock.css?raw";

// Styling-only inert dialog fixture. No lock controller, credential field,
// authorization, gateway, or actual protected operation is invoked here.
describe("Metre lock dialog retains legacy spacing", () => {
  let style: HTMLStyleElement;
  let dialog: HTMLElement;
  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    dialog = document.createElement("section");
    dialog.className = "laolao-metre-lock-dialog";
    dialog.innerHTML = `<h2 class="laolao-metre-lock-dialog__title">Fixture</h2>
      <div class="laolao-metre-lock-dialog__form"><div class="laolao-metre-lock-dialog__input"></div>
      <p class="laolao-metre-lock-dialog__error"></p>
      <div class="laolao-metre-lock-dialog__actions"><span>Fixture</span></div></div>`;
    document.body.append(dialog);
  });
  afterEach(() => {
    style.remove();
    dialog.remove();
    document.documentElement.removeAttribute("data-pinkie-night");
  });
  it.each([
    [390, false],
    [760, true],
  ] as const)(
    "stable error slot and title/actions margins at %dpx, night=%s",
    async (width, night) => {
      await page.viewport(width, 500);
      document.documentElement.toggleAttribute("data-pinkie-night", night);
      const title = dialog.querySelector<HTMLElement>(".laolao-metre-lock-dialog__title")!;
      const error = dialog.querySelector<HTMLElement>(".laolao-metre-lock-dialog__error")!;
      const actions = dialog.querySelector<HTMLElement>(".laolao-metre-lock-dialog__actions")!;
      expect(getComputedStyle(title).margin).toBe("0px");
      expect(getComputedStyle(error).display).not.toBe("none");
      expect(error.getBoundingClientRect().height).toBeGreaterThanOrEqual(18);
      expect(getComputedStyle(actions).marginTop).toBe("4px");
      const bottom = actions.getBoundingClientRect().top;
      error.textContent = "Fixture";
      expect(actions.getBoundingClientRect().top).toBeCloseTo(bottom, 0);
    },
  );
});
