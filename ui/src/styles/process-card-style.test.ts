// Check fallback card geometry on an isolated CSSOM, never a production page.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "chat/process-card.css"), "utf8");
const sheet = new CSSStyleSheet();
sheet.replaceSync(css);
const rules = [...sheet.cssRules].filter(
  (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
);

function ruleFor(element: Element, prop: string) {
  return rules.find(
    (rule) => Boolean(rule.style.getPropertyValue(prop)) && element.matches(rule.selectorText),
  );
}

it("restores the process group and row geometry without targeting ordinary chat groups", () => {
  const doc = new DOMParser().parseFromString(
    '<div class="chat-group chat-group--process"><div class="chat-group-messages"><details class="pinkie-process"><div class="chat-group chat-group--timeline-step"></div></details></div></div><div class="chat-group ordinary"></div>',
    "text/html",
  );
  const group = doc.querySelector(".chat-group--process")!;
  const step = doc.querySelector(".chat-group--timeline-step")!;
  expect(ruleFor(group, "margin")?.style.margin).toBe("0px 16px 6px 4px");
  expect(ruleFor(group, "padding-left")?.style.paddingLeft).toBe("46px");
  expect(ruleFor(step, "animation")?.style.animation).toBe("none");
  expect(ruleFor(doc.querySelector(".ordinary")!, "padding-left")).toBeUndefined();
});

it("adds the scoped assistant row dot and preserves special-purpose bubbles", () => {
  const doc = new DOMParser().parseFromString(
    '<details class="pinkie-process"><div class="chat-group assistant chat-group--timeline-step"><div class="chat-group-messages"><div class="chat-bubble ordinary"></div><div class="chat-bubble chat-bubble--tool-shell"></div><div class="chat-bubble chat-reading-indicator"></div><div class="chat-bubble chat-bubble--workspace-conflict"></div></div></div><details class="chat-timeline-overflow"></details></details>',
    "text/html",
  );
  const ordinary = doc.querySelector(".ordinary")!;
  expect(ruleFor(ordinary, "padding")?.style.padding).toBe("3px 0px 3px 18px");
  const dot = rules.find(
    (rule) =>
      rule.selectorText.endsWith("::before") &&
      ordinary.matches(rule.selectorText.replace(/::before$/, "")),
  );
  expect(dot?.style.background).toBe("rgb(243, 195, 216)");
  for (const special of doc.querySelectorAll(".chat-bubble:not(.ordinary)")) {
    expect(ruleFor(special, "padding")).toBeUndefined();
  }
  expect(ruleFor(doc.querySelector(".chat-timeline-overflow")!, "margin")?.style.margin).toBe(
    "2px 0px 4px",
  );
});
