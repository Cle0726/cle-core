/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import stageStyles from "./cle-stage.css?inline";
import nightStyles from "./skin-night.css?inline";

// The retained Product process-card sheet follows the native bundle in head.
// Match the legacy box declarations that actually won in the measured page.
const retainedProcessCard = `
.pinkie-process {
  margin: 0 0 4px;
  border-radius: 18px;
  background: linear-gradient(135deg, rgba(255,253,254,.74), rgba(255,247,251,.52));
  border: 1px solid rgba(255,255,255,.64);
  box-shadow: inset 0 0 0 1px rgba(217,89,143,.10), 0 6px 20px rgba(111,45,74,.045);
}
.pinkie-process[data-live="1"] { box-shadow: inset 0 0 0 1px rgba(233,79,145,.26), 0 6px 22px rgba(233,79,145,.08); }
`;

const expectedBox = {
  backgroundImage: "none",
  border: "0px",
  boxShadow: "none",
  margin: "2px 0px",
  radius: "0px",
};

function mount(dark: boolean) {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const view = frame.contentWindow!;
  doc.documentElement.setAttribute("data-theme-mode", dark ? "dark" : "light");
  if (dark) {
    doc.documentElement.setAttribute("data-pinkie-night", "1");
  }
  const style = doc.createElement("style");
  style.textContent = stageStyles + nightStyles + retainedProcessCard;
  doc.head.append(style);
  doc.body.innerHTML = `
    <div class="chat-thread-inner">
      <details class="pinkie-process" data-live="1">
        <summary class="pinkie-process__summary">Working</summary>
      </details>
    </div>`;
  const box = () => {
    const css = view.getComputedStyle(doc.querySelector(".pinkie-process")!);
    return {
      backgroundImage: css.backgroundImage,
      border: css.borderTopWidth,
      boxShadow: css.boxShadow,
      margin: css.margin,
      radius: css.borderRadius,
    };
  };
  return { frame, doc, box };
}

describe("native CLE stage owns its unboxed row with retained Product cascade", () => {
  it.each([false, true])("retains the unboxed process with night=%s", (dark) => {
    const { frame, box } = mount(dark);
    try {
      expect(box()).toEqual(expectedBox);
    } finally {
      frame.remove();
    }
  });

  it.each([false, true])(
    "does not override a still-active legacy owner with night=%s",
    async (dark) => {
      const { frame, doc, box } = mount(dark);
      try {
        const link = doc.createElement("link");
        link.rel = "stylesheet";
        link.href = `data:text/css,${encodeURIComponent(".pinkie-process{margin:7px;}")}#/laolao-cle-stage.css`;
        await new Promise<void>((resolve, reject) => {
          link.addEventListener("load", () => resolve(), { once: true });
          link.addEventListener("error", reject, { once: true });
          doc.head.append(link);
        });
        const legacy = box();
        expect(legacy.margin).toBe("7px");
        expect(legacy.border).toBe("1px");
        expect(legacy.backgroundImage).not.toBe("none");
        expect(legacy.boxShadow).not.toBe("none");
        expect(legacy.radius).toBe("18px");
        // Disabling a linked sheet removes its CSS from the cascade but does not
        // remove its link. Native styles must take over just as after retirement.
        link.disabled = true;
        expect(box()).toEqual(expectedBox);
        link.disabled = false;
        expect(box()).toEqual(legacy);
        link.remove();
        expect(box()).toEqual(expectedBox);
      } finally {
        frame.remove();
      }
    },
  );
});

it("updates static ink and retained labels when only the head owner changes", () => {
  const { frame, doc } = mount(false);
  try {
    doc.querySelector("summary")!.innerHTML =
      '<span class="cle-glyph--static"><svg></svg></span>' +
      '<span class="cle-status"><span>working</span></span>';
    const check = (native: boolean) => {
      const style = (selector: string) =>
        frame.contentWindow!.getComputedStyle(doc.querySelector(selector)!);
      expect(style(".cle-glyph--static svg").display).toBe(native ? "block" : "inline");
      expect(style(".cle-status > span").textOverflow).toBe(native ? "ellipsis" : "clip");
    };
    check(true);
    const owner = doc.createElement("link");
    owner.rel = "stylesheet";
    owner.href = "data:text/css,#laolao-cle-stage.css";
    doc.head.append(owner);
    check(false);
    owner.setAttribute("disabled", "");
    check(true);
    owner.removeAttribute("disabled");
    check(false);
    owner.remove();
    check(true);
  } finally {
    frame.remove();
  }
});

it("styles the classless process label from retained Product JS without styling message prose", () => {
  const { frame, doc } = mount(false);
  try {
    const summary = doc.querySelector("summary")!;
    summary.innerHTML =
      '<span class="cle-status"><b>完成</b><span><em>2 个步骤 · 用时 3 分钟</em></span><i></i></span>';
    const paragraph = doc.createElement("p");
    paragraph.innerHTML = "<em>正文</em>";
    doc.body.append(paragraph);
    const computed = (selector: string) =>
      frame.contentWindow!.getComputedStyle(doc.querySelector(selector)!);
    expect(computed(".cle-status em").fontStyle).toBe("normal");
    expect(computed(".cle-status > span").textOverflow).toBe("ellipsis");
    expect(computed("p em").fontStyle).toBe("italic");
    const label = summary.querySelector(".cle-status > span")!;
    label.setAttribute("data-mono", "");
    const reference = doc.createElement("b");
    reference.style.color = "var(--cle-cmd)";
    doc.body.append(reference);
    expect(computed(".cle-status > span").color).toBe(
      frame.contentWindow!.getComputedStyle(reference).color,
    );
  } finally {
    frame.remove();
  }
});
