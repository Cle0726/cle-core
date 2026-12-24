import { afterEach, expect, it } from "vitest";
import css from "./metre-engine.css?inline";

const mode = document.documentElement.getAttribute("data-laolao-mode");
const style = document.createElement("style");
const fixture = document.createElement("div");

afterEach(() => {
  style.remove();
  fixture.remove();
  if (mode === null) {
    document.documentElement.removeAttribute("data-laolao-mode");
  } else {
    document.documentElement.setAttribute("data-laolao-mode", mode);
  }
});

it.each([390, 820])("keeps Metre engine draft and account controls distinct at %spx", (width) => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  style.textContent = `${css}\n.metrescope, .metrescope * { box-sizing: border-box; }`;
  document.head.append(style);
  fixture.className = "metrescope";
  fixture.style.width = `${width}px`;
  const long = "SyntheticAccountWithoutBreakPoint".repeat(4);
  fixture.innerHTML = `
    <div class="pk-eng-dock">
      <div class="pk-eng-input">
        <textarea aria-label="draft" style="height:112px">one\ntwo\nthree\nfour</textarea>
        <div class="pk-eng-input__actions"><button class="pk-eng-send">Send</button></div>
      </div>
      <div class="pk-eng-controls">
        <div class="pk-eng-controls__left">
          <button class="pk-eng-chip"><span class="pk-eng-chip__name">${long}</span>
            <span class="pk-eng-chip__model">SyntheticModelVariant</span>
            <svg class="pk-eng-chip__caret"></svg></button>
          <button class="pk-eng-chip">Level</button>
        </div>
        <div class="pk-eng-controls__right"><button class="pk-eng-chip">Changes</button></div>
      </div>
    </div>
    <div class="pk-eng-menu" style="position:static;width:320px">
      <button class="pk-eng-menu__back">Back</button>
      <div class="pk-eng-menu__body">
        <button class="pk-eng-menu__item"><span class="pk-eng-menu__name">${long}</span>
          <span class="pk-eng-menu__sub">${long}</span></button>
        <div class="pk-eng-paste">
          <input class="pk-eng-input" aria-label="account" />
          <select class="pk-eng-input" aria-label="provider"><option>Provider</option></select>
        </div>
      </div>
    </div>`;
  document.body.append(fixture);

  const dock = fixture.querySelector<HTMLElement>(".pk-eng-dock > .pk-eng-input")!;
  const draft = dock.querySelector("textarea")!;
  const send = dock.querySelector("button")!;
  const account = fixture.querySelector<HTMLInputElement>("input")!;
  const provider = fixture.querySelector<HTMLSelectElement>("select")!;
  const back = fixture.querySelector<HTMLButtonElement>(".pk-eng-menu__back")!;
  const row = fixture.querySelector<HTMLButtonElement>(".pk-eng-menu__item")!;
  const sub = row.querySelector<HTMLElement>(".pk-eng-menu__sub")!;
  const chip = fixture.querySelector<HTMLButtonElement>(".pk-eng-controls__left > .pk-eng-chip")!;
  const chipName = chip.querySelector<HTMLElement>(".pk-eng-chip__name")!;
  const model = chip.querySelector<HTMLElement>(".pk-eng-chip__model")!;
  const controls = fixture.querySelector<HTMLElement>(".pk-eng-controls")!;

  expect.soft(dock.getBoundingClientRect().height).toBeGreaterThan(draft.offsetHeight);
  expect.soft(getComputedStyle(dock).borderRadius).toBe("20px");
  expect
    .soft(send.getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(dock.getBoundingClientRect().bottom);
  for (const input of [account, provider]) {
    expect.soft(input.getBoundingClientRect().height).toBe(30);
    expect.soft(getComputedStyle(input).borderRadius).toBe("8px");
  }
  expect.soft(getComputedStyle(back).flexShrink).toBe("0");
  expect.soft(getComputedStyle(back).alignSelf).toBe("flex-start");
  expect.soft(getComputedStyle(row).overflowWrap).toBe("anywhere");
  expect.soft(getComputedStyle(sub).overflowWrap).toBe("anywhere");
  expect.soft(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
  // The inline-grid flex item is blockified to grid by CSS layout.
  expect.soft(getComputedStyle(chip).display).toBe("grid");
  expect.soft(getComputedStyle(chip).gridTemplateColumns.split(" ")).toHaveLength(3);
  expect.soft(getComputedStyle(chipName).textOverflow).toBe("ellipsis");
  expect.soft(getComputedStyle(model).textOverflow).toBe("ellipsis");
  expect.soft(controls.scrollWidth).toBeLessThanOrEqual(controls.clientWidth + 1);
});
