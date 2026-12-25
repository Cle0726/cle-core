// Render synthetic copy in the real panel. No handlers, catalog or requests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../pages/chat/components/side-by-side-panel.ts";
import type { SideBySidePanel } from "../../pages/chat/components/side-by-side-panel.ts";
import {
  SIDE_BY_SIDE_COPY,
  SIDE_BY_SIDE_WORDS,
  type SideBySideView,
} from "../../pages/chat/side-by-side-helpers.ts";

const css = readFileSync(join(import.meta.dirname, "858-side-by-side.css"), "utf8");

describe("side-by-side explanatory text", () => {
  let panel: SideBySidePanel;
  let style: HTMLStyleElement;

  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    // Use the browser-registered constructor, also when the Vitest worker reuses
    // its custom-element registry across files. The real panel is still mounted.
    panel = document.createElement("laolao-side-by-side-panel") as SideBySidePanel;
    document.body.append(panel);
  });

  afterEach(() => {
    panel.remove();
    style.remove();
  });

  async function show(view: SideBySideView) {
    panel.view = {
      key: "sample",
      metre: false,
      busy: false,
      question: "Question",
      texts: { left: "", right: "" },
      words: SIDE_BY_SIDE_WORDS.default,
      view,
    };
    await panel.updateComplete;
  }

  it("uses the legacy direct-section layout rather than an additional custom-element box", async () => {
    await show({ phase: "running" });
    expect(getComputedStyle(panel).display).toBe("contents");
    expect(panel.querySelector(":scope > .pinkie-sbs")?.getAttribute("data-phase")).toBe("running");
    await show({
      phase: "choosing",
      sides: { left: { status: "final" }, right: { status: "final" } },
    });
    expect(getComputedStyle(panel).display).toBe("contents");
    expect(panel.querySelector(":scope > .pinkie-sbs")?.getAttribute("data-phase")).toBe(
      "choosing",
    );
  });

  it("allows an unbroken failure reason to wrap inside its column", async () => {
    const error = "X".repeat(120);
    await show({
      phase: "choosing",
      sides: { left: { status: "error", error }, right: { status: "final" } },
    });
    const reason = panel.querySelector('[data-side="left"] > .pinkie-sbs__why')!;
    expect(reason.textContent?.trim()).toBe(SIDE_BY_SIDE_COPY.failurePrefix + error);
    expect(getComputedStyle(reason).overflowWrap).toBe("anywhere");
  });

  it("allows a long lost message to wrap within the panel", async () => {
    const message = "אב".repeat(90);
    await show({ phase: "lost", message });
    const lost = panel.querySelector(".pinkie-sbs__lost")!;
    expect(lost.textContent).toBe(message);
    expect(getComputedStyle(lost).overflowWrap).toBe("anywhere");
  });

  it("preserves the single-line question and does not target the buttons", async () => {
    await show({
      phase: "choosing",
      sides: { left: { status: "final" }, right: { status: "final" } },
    });
    const question = getComputedStyle(panel.querySelector(".pinkie-sbs__ask")!);
    expect(question.whiteSpace).toBe("nowrap");
    expect(question.textOverflow).toBe("ellipsis");
    expect(getComputedStyle(panel.querySelector(".pinkie-sbs__btn")!).overflowWrap).not.toBe(
      "anywhere",
    );
  });
});
