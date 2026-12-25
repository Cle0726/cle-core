/* @vitest-environment jsdom */
import { existsSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

const file = __dirname + "/boot/826-pinkie-icons-foundation.css";
const css = existsSync(file) ? readFileSync(file, "utf8") : "";

function fixture(body: string) {
  const doc = document;
  const sheet = doc.createElement("style");
  sheet.dataset.iconFoundationFixture = "";
  sheet.textContent = css;
  doc.head.append(sheet);
  doc.body.innerHTML = body;
  return { doc, rules: Array.from(sheet.sheet?.cssRules ?? []) };
}

afterEach(() => {
  document.head.querySelector("style[data-icon-foundation-fixture]")?.remove();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
});

function controlsIn(rules: CSSRule[], media: string): CSSStyleRule[] {
  const group = rules.find(
    (r): r is CSSMediaRule =>
      r.type === CSSRule.MEDIA_RULE && (r as CSSMediaRule).conditionText === media,
  );
  return Array.from(group?.cssRules ?? []).filter(
    (rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE,
  );
}

function declaration(rules: CSSStyleRule[], svg: SVGElement, name: string): string | undefined {
  // CSSOM checks selectors against realistic markup; these attributes stand in for the browser pointer/keyboard states.
  return rules
    .findLast(
      (rule) =>
        svg.matches(
          rule.selectorText
            .replaceAll(":hover", "[data-hover]")
            .replaceAll(":focus-visible", "[data-focus-visible]")
            .replaceAll(":active", "[data-active]"),
        ) && rule.style.getPropertyValue(name),
    )
    ?.style.getPropertyValue(name);
}

describe("825 icons fallback", () => {
  it("gives enabled controls a spring response without touching arrows, nested SVGs, disabled controls or content", () => {
    const { doc, rules } = fixture(`
      <button data-hover><svg id="hover"><svg id="nested"></svg></svg><svg id="arrow" class="menu-chevron"></svg></button>
      <a data-focus-visible><svg id="focus"></svg></a>
      <button data-active><svg id="press"></svg></button>
      <button disabled data-hover><svg id="disabled"></svg></button>
      <div role="button" aria-disabled="true" data-active><svg id="aria-disabled"></svg></div>
      <article><svg id="article"></svg></article>`);
    const motion = controlsIn(rules, "(prefers-reduced-motion: no-preference)");
    const get = (id: string) => doc.querySelector<SVGElement>(`#${id}`)!;
    expect(declaration(motion, get("hover"), "transform")).toBe(
      "translateY(-1px) rotate(-6deg) scale(1.12)",
    );
    expect(declaration(motion, get("focus"), "transform")).toBe(
      "translateY(-1px) rotate(-6deg) scale(1.12)",
    );
    expect(declaration(motion, get("press"), "transform")).toMatch(/^scale\(0?\.86\)$/);
    expect(declaration(motion, get("hover"), "transition")).toContain("transform 0.3s");
    expect(declaration(motion, get("press"), "transition-duration")).toBe("0.08s");
    expect(declaration(motion, get("hover"), "transform-origin")).toBe("center");
    for (const id of ["nested", "arrow", "disabled", "aria-disabled", "article"]) {
      expect(declaration(motion, get(id), "transform"), id).toBeUndefined();
    }
    doc.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    expect(declaration(motion, get("hover"), "transition")).toBeUndefined();
    expect(declaration(motion, get("press"), "transform")).toBeUndefined();
  });

  it("staggers direct menu/listbox rows by position and caps the delay at the fifth item", () => {
    const { doc, rules } = fixture(`
      <div role="menu">${Array.from({ length: 6 }, (_, i) => `<div role="menuitemradio"><svg id="item-${i}"></svg></div>`).join("")}</div>
      <div role="listbox"><div role="option"><svg id="option"></svg></div></div>
      <div role="menu"><div><div role="menuitem"><svg id="non-direct"></svg></div></div></div>`);
    const motion = controlsIn(rules, "(prefers-reduced-motion: no-preference)");
    const get = (id: string) => doc.querySelector<SVGElement>(`#${id}`)!;
    expect(declaration(motion, get("item-0"), "animation")).toContain("pinkie-ic-in 0.42s");
    expect(declaration(motion, get("option"), "animation")).toContain("backwards");
    expect(declaration(motion, get("non-direct"), "animation")).toBeUndefined();
    for (const [i, delay] of ["0.04s", "0.08s", "0.12s", "0.16s", "0.16s"].entries()) {
      expect(declaration(motion, get(`item-${i + 1}`), "animation-delay")).toBe(delay);
    }
  });

  it("honors the legacy dark marker and resets ordinary control SVG motion with the exact legacy opt-out priorities", () => {
    const { doc, rules } = fixture(
      `<button><svg id="control"></svg><svg class="pinkie-ic"></svg></button><article><svg id="content"></svg></article>`,
    );
    const base = rules.filter((r): r is CSSStyleRule => r.type === CSSRule.STYLE_RULE);
    const control = doc.querySelector<SVGElement>("#control")!;
    const content = doc.querySelector<SVGElement>("#content")!;
    const mark = doc.querySelector<SVGElement>(".pinkie-ic")!;
    expect(declaration(base, mark, "--pk-mark")).toBeUndefined();
    doc.documentElement.setAttribute("data-pinkie-night", "1");
    expect(declaration(base, mark, "--pk-mark")).toBe("#f28ab8");
    const reduce = controlsIn(rules, "(prefers-reduced-motion: reduce)");
    expect(declaration(reduce, control, "animation")).toBe("none");
    expect(declaration(reduce, control, "transition")).toBe("none");
    expect(declaration(reduce, content, "animation")).toBeUndefined();
    doc.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    expect(declaration(base, control, "transform")).toBe("none");
    expect(declaration(base, content, "transform")).toBeUndefined();
    // Only the seven legacy reset declarations may override inline motion.
    // Never grant important priority to normal motion, content or unrelated UI.
    const priorities = (nodes: CSSRule[], media = ""): string[][] =>
      nodes.flatMap((rule) => {
        if (rule.type === CSSRule.MEDIA_RULE) {
          const group = rule as CSSMediaRule;
          return priorities(Array.from(group.cssRules), group.conditionText);
        }
        if (rule.type !== CSSRule.STYLE_RULE) {
          return [];
        }
        const styleRule = rule as CSSStyleRule;
        return Array.from(styleRule.style)
          .filter((name) => styleRule.style.getPropertyPriority(name) === "important")
          .map((name) => [
            media,
            styleRule.selectorText.replace(/\s+/g, " "),
            name,
            styleRule.style.getPropertyValue(name),
          ]);
      });
    expect(priorities(rules)).toEqual([
      ["", "html[data-pinkie-reduce-motion] .pinkie-ic *", "animation", "none"],
      ["", "html[data-pinkie-reduce-motion] .pinkie-ic *", "transition", "none"],
      [
        "",
        "html[data-pinkie-reduce-motion] :is(button, a, summary, label, [role]) svg",
        "animation",
        "none",
      ],
      [
        "",
        "html[data-pinkie-reduce-motion] :is(button, a, summary, label, [role]) svg",
        "transition",
        "none",
      ],
      [
        "",
        "html[data-pinkie-reduce-motion] :is(button, a, summary, label, [role]) svg",
        "transform",
        "none",
      ],
      [
        "(prefers-reduced-motion: reduce)",
        ".pinkie-ic *, :is(button, a, summary, label, [role]) svg",
        "animation",
        "none",
      ],
      [
        "(prefers-reduced-motion: reduce)",
        ".pinkie-ic *, :is(button, a, summary, label, [role]) svg",
        "transition",
        "none",
      ],
    ]);
    expect(css).not.toMatch(/light-dark\(/);
  });
});
