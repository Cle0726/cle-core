// K6-4d guardrail: timeline tool rows must not pick up the public-progress
// skin's card chrome on .chat-tool-msg-collapse (its inset top highlight drew a
// half outline over each step at night once laolao-tool-stream.css, which used
// to reset it, was migrated away).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(import.meta.dirname, "..", "boot", "834-tool-stream.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");
const skinCss = readFileSync(join(import.meta.dirname, "..", "skin-theme.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const timelineRender = readFileSync(
  join(import.meta.dirname, "..", "..", "pages", "chat", "components", "chat-timeline-render.ts"),
  "utf8",
);

const STACKED_GROUP = ".pinkie-process .chat-group--timeline-step.chat-group--timeline-tools";
const RESET_SELECTOR =
  ".chat-group--timeline-step.chat-group--timeline-tools .chat-tool-msg-collapse";

function ruleBody(source: string, selector: string): string | undefined {
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1].split(",").map((part) => part.replace(/\s+/g, " ").trim());
    if (selectors.includes(selector)) {
      return match[2];
    }
  }
  return undefined;
}

// Class/attribute/pseudo-class count is enough here: none of these selectors
// use ids or :is()/:not().
function classWeight(selector: string): number {
  return (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length;
}

describe("timeline tool row collapse reset", () => {
  const body = ruleBody(css, RESET_SELECTOR);

  it("clears the skin's border, radius, background and inset highlight", () => {
    expect(body).toBeDefined();
    expect(body).toMatch(/box-shadow:\s*none/);
    expect(body).toMatch(/border:\s*0/);
    expect(body).toMatch(/border-radius:\s*0/);
    expect(body).toMatch(/background:\s*transparent/);
  });

  it("wins by specificity, not !important", () => {
    expect(body).not.toMatch(/!important/);
    const skinSelector = ".pinkie-public-progress .chat-tool-msg-collapse";
    const skinBody = ruleBody(skinCss, skinSelector);
    expect(skinBody).toMatch(/box-shadow:\s*inset/);
    expect(classWeight(RESET_SELECTOR)).toBeGreaterThan(classWeight(skinSelector));
  });

  it("stacks the run summary over its detail without changing unrelated groups", () => {
    const stack = ruleBody(css, STACKED_GROUP);
    expect(stack).toMatch(/display:\s*block\s*;/);
    expect(stack).not.toMatch(/!important/);
  });

  it("targets classes the timeline renderer actually puts on the tool group", () => {
    expect(timelineRender).toContain(
      'class="chat-group tool chat-group--timeline-step chat-group--timeline-tools"',
    );
  });
});
