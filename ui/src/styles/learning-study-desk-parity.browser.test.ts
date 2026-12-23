import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import base from "./base.css?inline";
import devices from "./learning-devices.css?inline";
import explore from "./learning-explore.css?inline";
import inline from "./learning-inline.css?inline";
import library from "./learning-library.css?inline";
import practice from "./learning-practice.css?inline";
import skin from "./skin-theme.css?inline";
import desk from "./study-desk-core.css?inline";
import views from "./study-desk-views.css?inline";

let style: HTMLStyleElement | undefined;
let fixture: HTMLElement | undefined;

afterEach(() => {
  style?.remove();
  fixture?.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
});

function setup(width: number) {
  document.documentElement.setAttribute("data-laolao-mode", "learning");
  style = document.createElement("style");
  // Learning devices precedes inline/explore in the native boot registry.
  style.textContent = [base, skin, desk, library, devices, practice, inline, explore, views].join(
    "\n",
  );
  document.head.append(style);
  fixture = document.createElement("div");
  fixture.style.cssText = `width:${width}px;max-width:100%;`;
  fixture.innerHTML = `
    <div class="chat-group"><div class="chat-bubble"><div class="chat-text">
      <section class="pinkie-learning-inline"><div class="pinkie-il-body">
        <div class="pld-root"><label class="pld-control"><span>字段</span></label></div>
        <div class="pld-guide"><div class="pld-guide-copy"><p>说明</p></div></div>
        <div class="pil-x"><p class="pil-hint">提示</p><div class="pil-detail"><p>细节</p></div></div>
        <p class="fixture-paragraph">普通正文</p>
      </div></section>
    </div></div></div>
    <div class="pinkie-reader__body">
      <div class="pinkie-reader__content">
        <div class="pinkie-reader__pdf" style="width:100%">PDF</div>
      </div>
    </div>
    <div class="pinkie-reader__content fixture-prose">非 PDF 正文</div>
    <dialog class="pinkie-practice-dialog" open></dialog>
    <div id="pinkie-study-desk"><div class="pk-drill-top">
      <div class="pk-drill-progress"></div><div class="pk-combo"><b>0</b><span>连对</span></div>
    </div></div>`;
  document.body.append(fixture);
}

const computed = (selector: string) => getComputedStyle(fixture!.querySelector(selector)!);
const margins = (selector: string) => {
  const css = computed(selector);
  return [css.marginTop, css.marginBottom];
};

it.each([820, 1366])("keeps native learning typography and PDF fitting at %dpx", async (width) => {
  await page.viewport(width, 800);
  setup(width);
  expect(computed(".pld-control").fontSize).toBe("11px");
  expect(computed(".pld-control").lineHeight).toBe("18.15px");
  expect(margins(".pld-guide-copy p")).toEqual(["6px", "6px"]);
  expect(margins(".pil-hint")).toEqual(["0px", "0px"]);
  expect(margins(".pil-detail p")).toEqual(["0px", "0px"]);
  expect(margins(".fixture-paragraph")).toEqual(["8px", "8px"]);
  expect(computed(".pinkie-reader__body .pinkie-reader__content").maxWidth).toBe("none");
  expect(computed(".fixture-prose").maxWidth).toBe("640px");
  const pdf = fixture!.querySelector<HTMLElement>(".pinkie-reader__pdf")!;
  const body = fixture!.querySelector<HTMLElement>(".pinkie-reader__body")!;
  expect(pdf.getBoundingClientRect().width).toBeGreaterThan(640);
  expect(pdf.getBoundingClientRect().width).toBeLessThanOrEqual(body.clientWidth);
  const dialog = fixture!.querySelector<HTMLDialogElement>("dialog")!;
  expect(Number.parseFloat(computed("dialog").maxHeight)).toBe(window.innerHeight - 48);
  dialog.style.setProperty("--pinkie-practice-top", "40px");
  expect(Number.parseFloat(computed("dialog").maxHeight)).toBe(window.innerHeight - 40 - 48);
  expect(computed(".pk-combo").minWidth).toBe("0px");
  expect(computed(".pk-drill-progress").minWidth).toBe("0px");
});

it("preserves the global reduced-motion fallback while the desk disables motion exactly", async () => {
  await page.viewport(820, 800);
  setup(820);
  const outside = document.createElement("span");
  outside.className = "fixture-motion";
  fixture!.append(outside);
  const inside = outside.cloneNode() as HTMLElement;
  fixture!.querySelector("#pinkie-study-desk")!.append(inside);
  const motion = `
    .fixture-motion, .fixture-motion::before {
      content: "";
      animation: parity-motion 2s infinite;
      transition: opacity 4s;
    }
    @keyframes parity-motion { from {opacity:0} to {opacity:1} }
  `;
  // Use the identical CSS with the media gate turned on/off for this browser
  // fixture. The actual prefers-reduced-motion media query is used in production.
  const actual = style!.textContent!;
  style!.textContent = actual.replaceAll("(prefers-reduced-motion: reduce)", "not all") + motion;
  const durations = (element: Element, pseudo?: string) => {
    const css = getComputedStyle(element, pseudo);
    return [Number.parseFloat(css.animationDuration), Number.parseFloat(css.transitionDuration)];
  };
  for (const element of [inside, outside]) {
    expect(durations(element)).toEqual([2, 4]);
    expect(durations(element, "::before")).toEqual([2, 4]);
  }
  style!.textContent = actual.replaceAll("(prefers-reduced-motion: reduce)", "all") + motion;
  for (const pseudo of [undefined, "::before"]) {
    expect(durations(inside, pseudo)).toEqual([0, 0]);
    expect(getComputedStyle(inside, pseudo).animationName).toBe("none");
    expect(getComputedStyle(inside, pseudo).transitionProperty).toBe("none");
    expect(durations(outside, pseudo)).toEqual([0.00001, 0.00001]);
  }
});
