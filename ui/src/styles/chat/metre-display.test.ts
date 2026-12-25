// K6-26 metre-display guardrails: the lane rules and scope decisions are enforced as tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "metre-display.css"), "utf8");
// Strip /* ... */ comments: the header names blocks in prose (e.g. the image viewer that is
// deliberately not ported), and the checks below are about real rules only.
const code = css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("metre display patches", () => {
  it("never uses !important (cle-core overrides by specificity)", () => {
    expect(code).not.toMatch(/!important/);
  });

  it("scopes every style rule to Metre mode, leaving the other five modes untouched", () => {
    const selectorLines = code
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.endsWith("{"))
      // @media / @keyframes preludes and keyframe steps are not style rules.
      .filter((line) => !line.startsWith("@") && !/^(?:from|to|\d+%)\s*\{$/.test(line));
    expect(selectorLines.length).toBeGreaterThan(0);
    for (const line of selectorLines) {
      expect(line.startsWith('html[data-laolao-mode="metre"]'), line).toBe(true);
    }
  });

  it("ports the wide-table minimum column widths (B-M1) for tables with >= 4 columns", () => {
    expect(code).toContain(
      ".chat-group.assistant .chat-text table tr > :is(th, td):is(:where(:first-child):nth-last-child(n+4), :where(:first-child:nth-last-child(n+4)) ~ :nth-child(n)) {",
    );
    expect(code).toMatch(/:nth-child\(n\)\) \{\s*min-width: 84px;/);
    expect(code).toMatch(/:nth-child\(n\)\):nth-child\(n\+3\) \{\s*min-width: 196px;/);
    expect(code).toMatch(/overscroll-behavior-x: contain/);
  });

  it("ports the thumbnail minimum box and crop (B-I3/B-I4) with metre-variable fallbacks", () => {
    expect(code).toContain(".chat-thread .chat-message-image");
    expect(code).toMatch(/min-width:\s*120px/);
    expect(code).toMatch(/min-height:\s*64px/);
    expect(code).toMatch(/object-fit:\s*cover/);
    expect(code).toMatch(/var\(--metre-line,\s*var\(--border\)\)/);
  });

  it("ports the broken-image placeholder (B-I6) scoped to ::after on a failed load", () => {
    expect(code).toContain(".chat-thread .chat-message-image::after");
    expect(code).toContain('content: "图片打不开"');
    expect(code).toMatch(/var\(--metre-line-strong,\s*var\(--border-strong\)\)/);
  });

  it("ports the one-card-per-row attachment rule (B-A1) inside the 920px breakpoint only", () => {
    const media = /@media \(max-width: 920px\) \{([\s\S]*?)\n\}/.exec(code);
    expect(media?.[1]).toContain(".chat-assistant-attachments:has(> .laolao-delivery-card)");
    expect(media?.[1]).toContain(":not(:has(> .laolao-delivery-card.is-media))");
    expect(media?.[1]).toMatch(/grid-template-columns: minmax\(0, 1fr\)/);
  });

  it("keeps the pk-mq-born queue hook laolao-metre-queue.js listens for", () => {
    expect(code).toMatch(/:is\(\.chat-queue, \.chat-queue__item\) \{\s*animation: pk-mq-born 1ms;/);
    expect(code).toMatch(/@keyframes pk-mq-born \{/);
  });

  it("ports T3#5 copy-key dedupe and T3#6 footer room / key row / edit box", () => {
    expect(code).toContain(
      ".chat-group-footer-actions:has(.pinkie-msg-row) > openclaw-tooltip > .chat-copy-btn {\n  display: none;",
    );
    expect(code).toMatch(
      /\.chat-group\.user:has\(\.pinkie-msg-row\) \.chat-group-footer \{\s*padding-right: 62px;/,
    );
    expect(code).toMatch(/\.chat-bubble > \.pinkie-msg-row \{\s*z-index: 1;/);
    expect(code).toMatch(/\.chat-bubble\[data-pinkie-editing\] \{[^}]*width: min\(520px, 100%\)/);
    expect(code).toMatch(/\[data-pinkie-editing\] \.pinkie-msg-edit \{\s*min-width: 0;/);
  });

  it("does not duplicate the image-viewer colors (B-I2), already migrated into image-viewer.css", () => {
    expect(code).not.toContain("laolao-image-viewer");
  });

  it("carries no brand word", () => {
    expect(code).not.toMatch(/碧琪|OpenClaw|C\.le\./);
  });
});
