// K6-26 metre-display guardrails: the lane rules and scope decisions are enforced as tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "metre-display.css"), "utf8");
// Strip /* ... */ comments before asserting on actual rules: the file's header
// comment documents, by name, the source blocks that were deliberately NOT
// ported (e.g. mentions ".is-media" and "pk-mq-born" as prose explaining why
// they're absent) — matching against raw `css` would make those exclusion
// checks fail on the documentation that justifies them, not on real CSS.
const code = css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("metre display patches", () => {
  it("never uses !important (cle-core overrides by specificity)", () => {
    expect(code).not.toMatch(/!important/);
  });

  it("scopes every selector to Metre mode, leaving the other five modes untouched", () => {
    const selectorLines = code
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.endsWith("{"));
    expect(selectorLines.length).toBeGreaterThan(0);
    for (const line of selectorLines) {
      expect(line.startsWith('html[data-laolao-mode="metre"]')).toBe(true);
    }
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

  it("does not duplicate the wide-table rule (B-M1), already covered in skin-redesign.css", () => {
    expect(code).not.toMatch(/table:has\(/);
  });

  it("does not duplicate the image-viewer colors (B-I2), already migrated into image-viewer.css", () => {
    expect(code).not.toContain("laolao-image-viewer");
  });

  it("does not port the attachment-card breakpoint (B-A1): source assumed a grid container and an .is-media class neither of which exist on cle-core's actual flex-column .chat-assistant-attachments / data-laolao-material-kind markup", () => {
    expect(code).not.toContain("chat-assistant-attachments");
    expect(code).not.toContain("is-media");
  });

  it("does not port the queue-appear animation: it exists only to give an external injection script an animationstart hook that cle-core has no listener for", () => {
    expect(code).not.toContain("pk-mq-born");
    expect(code).not.toContain("chat-queue");
  });

  it("does not port T3#5/T3#6: .pinkie-msg-row / .pinkie-msg-edit / [data-pinkie-editing] do not exist anywhere in cle-core's own message action row or edit flow", () => {
    expect(code).not.toContain("pinkie-msg-row");
    expect(code).not.toContain("pinkie-msg-edit");
    expect(code).not.toContain("data-pinkie-editing");
  });

  it("carries no brand word", () => {
    expect(code).not.toMatch(/碧琪|OpenClaw|C\.le\./);
  });
});
