/* @vitest-environment jsdom */

// K6-4d guardrail: timeline tool rows must not pick up the public-progress
// skin's card chrome on .chat-tool-msg-collapse (its inset top highlight drew a
// half outline over each step at night once laolao-tool-stream.css, which used
// to reset it, was migrated away).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { renderToolCard } from "../../pages/chat/components/chat-tool-cards.ts";

// This fixture mounts tool chrome, not mathematical text. Keep the unrelated
// lazy math renderer out of this stylesheet integration test.
vi.mock("../../lib/rich-math/render-markdown-math.ts", () => ({
  hasPendingMath: () => false,
  renderMarkdownMath: vi.fn(),
}));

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

describe("mounted tool cards with the native boot stylesheet", () => {
  function mountToolRows(
    assertRows: (host: HTMLElement) => void,
    extraTools: readonly string[] = [],
    stylesheet = css,
  ): void {
    const style = document.createElement("style");
    style.textContent = stylesheet;
    const host = document.createElement("div");
    document.head.append(style);
    document.body.append(host);
    try {
      render(
        [
          renderToolCard(
            { id: "read-card", name: "read", args: { path: "README.md" } },
            {
              expanded: false,
              onToggleExpanded: vi.fn(),
            },
          ),
          renderToolCard(
            { id: "running-card", name: "exec", args: {} },
            {
              expanded: false,
              toolRowLive: true,
              onToggleExpanded: vi.fn(),
            },
          ),
          ...extraTools.map((name) =>
            renderToolCard(
              { id: "fixture-" + name, name, args: {} },
              { expanded: false, onToggleExpanded: vi.fn() },
            ),
          ),
        ],
        host,
      );
      assertRows(host);
    } finally {
      host.remove();
      style.remove();
    }
  }

  it("paints distinct visible read and execute markers", () => {
    mountToolRows((host) => {
      const read = host.querySelector(
        ".chat-tool-msg-summary[data-tool-kind=read] > .chat-tool-dot",
      );
      const exec = host.querySelector(
        ".chat-tool-msg-summary[data-tool-kind=exec] > .chat-tool-dot",
      );
      expect(read).not.toBeNull();
      expect(exec).not.toBeNull();
      expect(getComputedStyle(read!).width).toBe("7px");
      expect(getComputedStyle(read!).backgroundColor).toBe("rgb(79, 143, 206)");
      expect(getComputedStyle(exec!).backgroundColor).toBe("rgb(61, 155, 131)");
    });
  });

  it.each([
    ["write", "write", "rgb(154, 109, 215)"],
    ["edit", "edit", "rgb(217, 134, 61)"],
    ["process", "process", "rgb(107, 158, 79)"],
    ["web_fetch", "fetch", "rgb(90, 163, 201)"],
    ["browser", "browser", "rgb(125, 143, 224)"],
    ["cron", "cron", "rgb(176, 137, 61)"],
    ["image", "image", "rgb(207, 111, 183)"],
    ["memory", "memory", "rgb(162, 118, 172)"],
  ])("paints the mounted %s marker as %s", (tool, kind, color) => {
    mountToolRows(
      (host) => {
        const marker = host.querySelector(
          `.chat-tool-msg-summary[data-tool-kind="${kind}"] > .chat-tool-dot`,
        );
        expect(marker).not.toBeNull();
        expect(getComputedStyle(marker!).backgroundColor).toBe(color);
      },
      [tool],
    );
  });

  it("paints mounted search and uncategorized markers with different theme colors", () => {
    // jsdom preserves var() in the winning declaration but cannot resolve it
    // to a background color. Expand just the fixture theme values; the real
    // stylesheet still controls selector matching, cascade, and fallback.
    const themedCss = css
      .replaceAll("var(--accent)", "#b64071")
      .replaceAll("var(--muted)", "#807181");
    mountToolRows(
      (host) => {
        for (const [kind, color] of [
          ["search", "rgb(182, 64, 113)"],
          ["other", "rgb(128, 113, 129)"],
        ]) {
          const dot = host.querySelector(
            `.chat-tool-msg-summary[data-tool-kind="${kind}"] > .chat-tool-dot`,
          );
          expect(dot).not.toBeNull();
          expect(getComputedStyle(dot!).backgroundColor).toBe(color);
        }
      },
      ["web_search", "uncategorized_tool"],
      themedCss,
    );
  });

  it("styles only the mounted live badge as a padded, pulsing label", () => {
    mountToolRows((host) => {
      const badges = host.querySelectorAll(".chat-tool-live-badge");
      expect(badges).toHaveLength(1);
      const badge = badges.item(0);
      expect(badge.closest("[data-tool-kind]")?.getAttribute("data-tool-kind")).toBe("exec");
      const style = getComputedStyle(badge);
      expect(style.paddingLeft).toBe("7px");
      expect(style.fontWeight).toBe("600");
      expect(style.animation).toContain("chatToolLiveBadgePulse");
    });
  });
});
