import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import base from "./base.css?inline";
import drillPaper from "./boot/261-study-desk-drill-paper.css?inline";
import devices from "./learning-devices.css?inline";
import explore from "./learning-explore.css?inline";
import inline from "./learning-inline.css?inline";
import library from "./learning-library.css?inline";
import practice from "./learning-practice.css?inline";
import stage from "./learning-stage.css?inline";
import skin from "./skin-theme.css?inline";
import desk from "./study-desk-core.css?inline";
import views from "./study-desk-views.css?inline";

let style: HTMLStyleElement | undefined;
let fixture: HTMLElement | undefined;

afterEach(() => {
  style?.remove();
  fixture?.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-theme-mode");
  document.documentElement.removeAttribute("data-theme");
});

function setup(width: number) {
  document.documentElement.setAttribute("data-laolao-mode", "learning");
  style = document.createElement("style");
  // Learning devices precedes inline/explore in the native boot registry.
  style.textContent = [
    base,
    skin,
    desk,
    library,
    devices,
    practice,
    inline,
    explore,
    views,
    stage,
    drillPaper,
  ].join("\n");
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

it.each([820, 1366])(
  "keeps the real learning guide/device type hierarchy at %dpx",
  async (width) => {
    await page.viewport(width, 800);
    setup(width);
    // skin-theme is staged, not imported by the current native registry.
    style!.textContent = style!.textContent!.replace(skin, "");
    const root = fixture!.querySelector(".pld-root")!;
    root.insertAdjacentHTML(
      "beforeend",
      '<button class="pinkie-il-button pld-bit" aria-pressed="true">1</button>',
    );
    fixture!.querySelector(".pld-guide-copy")!.insertAdjacentHTML("afterbegin", "<h3>说明</h3>");
    expect(computed(".pld-guide-copy h3").fontSize).toBe("16.5px");
    expect(computed(".pld-guide-copy h3").lineHeight).toBe("24.75px");
    expect(computed(".pld-bit").fontSize).toBe("15px");
    expect(computed(".pld-bit").fontFamily).toContain("monospace");
  },
);

it("honors reduced motion on the actual ink page and drill press selectors", async () => {
  await page.viewport(820, 800);
  setup(820);
  const studyDesk = fixture!.querySelector("#pinkie-study-desk")!;
  studyDesk.classList.add("pk-ink");
  studyDesk.insertAdjacentHTML(
    "beforeend",
    '<div class="view in"><div class="flashcard flipped"></div><button class="pk-press">1</button></div>',
  );
  const actual = style!.textContent!;
  style!.textContent = actual.replaceAll("(prefers-reduced-motion: reduce)", "not all");
  expect(computed(".view.in").animationName).toBe("pk-page");
  expect(computed(".flashcard.flipped").animationName).toBe("pk-page");
  expect(computed(".pk-press").animationName).toBe("pk-drill-press");
  studyDesk.setAttribute("data-reduced", "true");
  for (const selector of [".view.in", ".flashcard.flipped", ".pk-press"]) {
    expect(computed(selector).animationName).toBe("none");
    expect(computed(selector).transitionProperty).toBe("none");
  }
  studyDesk.removeAttribute("data-reduced");
  style!.textContent = actual.replaceAll("(prefers-reduced-motion: reduce)", "all");
  for (const selector of [".view.in", ".flashcard.flipped", ".pk-press"]) {
    expect(computed(selector).animationName).toBe("none");
    expect(computed(selector).transitionProperty).toBe("none");
  }
});

it.each(["data-theme-mode", "data-theme"])(
  "keeps the live fallback stage night palette with %s alone",
  async (attr) => {
    await page.viewport(820, 800);
    setup(820);
    fixture!.insertAdjacentHTML(
      "beforeend",
      '<div class="laolao-learning-stage"><div class="laolao-learning-stage__body"><h3 class="laolao-learning-stage__question">问题</h3><div class="laolao-learning-option is-selected"><span class="laolao-learning-option__text">选项</span></div><button class="laolao-learning-button laolao-learning-button--primary">确认</button><div class="laolao-learning-result is-correct">正确</div></div></div>',
    );
    // Disable transitions only for instant computed-style sampling; style contents stay intact.
    style!.textContent = style!.textContent!.replaceAll(
      "(prefers-reduced-motion: no-preference)",
      "not all",
    );
    expect(computed(".laolao-learning-stage").color).toBe("rgb(63, 49, 89)");
    document.documentElement.setAttribute(attr, "dark");
    expect(computed(".laolao-learning-stage").color).toBe("rgb(236, 226, 242)");
    expect(computed(".laolao-learning-stage").backgroundImage).toContain("rgba(42, 32, 50, 0.96)");
    expect(computed(".laolao-learning-stage__question").color).toBe("rgb(247, 238, 251)");
    expect(computed(".laolao-learning-option__text").color).toBe("rgb(228, 217, 234)");
    expect(computed(".laolao-learning-button--primary").backgroundColor).toBe("rgb(255, 156, 198)");
    expect(computed(".laolao-learning-result.is-correct").color).toBe("rgb(143, 224, 192)");
  },
);

it.each(["day", "night"])(
  "keeps the bookshelf remove button's existing %s paper ink",
  async (theme) => {
    await page.viewport(820, 800);
    setup(820);
    const wrapper = fixture!.querySelector("#pinkie-study-desk")!;
    wrapper.classList.add("pk-ink");
    wrapper.setAttribute("data-theme", theme);
    wrapper.insertAdjacentHTML(
      "beforeend",
      '<div class="pinkie-library"><article class="pinkie-library__card"><div class="pinkie-library__cover"></div><div>synthetic title</div><button class="pinkie-library__remove">×</button></article></div>',
    );
    const remove = computed(".pinkie-library__remove");
    expect(remove.fontSize).toBe("17px");
    expect(remove.padding).toBe("0px");
    expect(remove.color).toBe(theme === "night" ? "rgb(142, 130, 148)" : "rgb(114, 101, 119)");
  },
);

// The later host theme still dims every disabled button. Answer feedback is
// not an unavailable action and must remain legible without the legacy desk.
it("keeps answered options opaque even when the protected host theme loads last", async () => {
  await page.viewport(820, 800);
  setup(820);
  fixture!
    .querySelector("#pinkie-study-desk")!
    .insertAdjacentHTML(
      "beforeend",
      '<button class="opt answered ok" disabled>answered</button><button class="opt" disabled>other option</button>',
    );
  fixture!.insertAdjacentHTML(
    "beforeend",
    '<button class="outside-disabled" disabled>outside</button>',
  );
  style!.textContent += `\n:where(button, .btn)[disabled], :where(button, .btn)[aria-disabled="true"] { opacity: 0.44 !important; filter: grayscale(0.18) saturate(0.72) !important; cursor: not-allowed !important; transform: none !important; box-shadow: none !important; }`;
  expect(computed(".opt.answered").opacity).toBe("1");
  expect(computed(".opt.answered").filter).toBe("none");
  expect(computed(".outside-disabled").opacity).toBe("0.44");
  expect(computed(".opt:not(.answered)").opacity).toBe("0.44");
});

it.each(["day", "night"])(
  "uses library muted ink for the actual icon child (%s)",
  async (theme) => {
    await page.viewport(820, 800);
    setup(820);
    const wrapper = fixture!.querySelector("#pinkie-study-desk")!;
    wrapper.classList.add("pk-ink");
    wrapper.setAttribute("data-theme", theme);
    wrapper.insertAdjacentHTML(
      "beforeend",
      '<div class="pinkie-library"><button class="pinkie-library__remove"><svg class="desk-icon" viewBox="0 0 16 16"><path d="M0 0L16 16"/></svg></button></div>',
    );
    const control = wrapper.querySelector<HTMLElement>(".pinkie-library__remove")!;
    const reference = document.createElement("span");
    reference.style.color = "var(--lib-muted)";
    control.parentElement!.append(reference);
    expect(getComputedStyle(control).color).toBe(getComputedStyle(reference).color);
    expect(getComputedStyle(control).padding).toBe("0px");
  },
);
