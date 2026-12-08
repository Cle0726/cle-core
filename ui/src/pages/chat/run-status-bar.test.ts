import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { renderRunStatusBar } from "./run-status-bar.ts";
import { describeRunStatus } from "./run-status-describe.ts";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Returns the bodies of every `{...}` block whose opening is matched by `opener` (which must end at `{`).
function blockBodies(css: string, opener: RegExp): string[] {
  const bodies: string[] = [];
  for (const match of css.matchAll(opener)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    let depth = 0;
    for (let i = open; i < css.length; i++) {
      if (css[i] === "{") {
        depth++;
      } else if (css[i] === "}" && --depth === 0) {
        bodies.push(css.slice(open + 1, i));
        break;
      }
    }
  }
  return bodies;
}

function ruleBodies(css: string, selector: string): string[] {
  return blockBodies(css, new RegExp(`(?:^|[\\s,}])${escapeRegExp(selector)}\\s*\\{`, "g"));
}

describe("run status bar", () => {
  it("renders the described state and only calls an action on user input", () => {
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const action = vi.fn();
    const root = document.createElement("div");
    render(renderRunStatusBar(view, action), root);
    expect(root.querySelector('[role="status"]')?.textContent).toContain("继续？");
    expect(action).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-act="answer"]')?.click();
    expect(action).toHaveBeenCalledWith("answer");
  });

  it("does not render an invisible view", () => {
    const root = document.createElement("div");
    render(renderRunStatusBar(describeRunStatus({ now: 2000 }), vi.fn()), root);
    expect(root.querySelector(".pk-run")).toBeNull();
  });

  it("hides a sticker image instead of leaving a broken-image box when it fails to load", () => {
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const root = document.createElement("div");
    render(renderRunStatusBar(view, vi.fn()), root);
    const dotFace = root.querySelector<HTMLImageElement>(".pk-run__dot-face");
    const face = root.querySelector<HTMLImageElement>(".pk-run__face");
    expect(dotFace).not.toBeNull();
    expect(face).not.toBeNull();
    expect(dotFace?.style.display).not.toBe("none");
    expect(face?.style.display).not.toBe("none");
    dotFace?.dispatchEvent(new Event("error"));
    face?.dispatchEvent(new Event("error"));
    expect(dotFace?.style.display).toBe("none");
    expect(face?.style.display).toBe("none");
  });

  it("lets pointer events pass through the composer overlay except on its interactive parts", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../../styles/chat/run-status.css"),
      "utf8",
    );
    expect(ruleBodies(css, ".agent-chat__composer-shell .pinkie-run-native").join("\n")).toContain(
      "pointer-events: none;",
    );
    expect(
      ruleBodies(
        css,
        ".agent-chat__composer-shell .pinkie-run-native > .pinkie-run-native__details",
      ).join("\n"),
    ).toContain("pointer-events: none;");
    expect(ruleBodies(css, ".pinkie-run-native .pk-run__body").join("\n")).toContain(
      "pointer-events: auto;",
    );
    const containerDot = blockBodies(css, /@container[^{]*\{/g)
      .flatMap((body) => ruleBodies(body, ".pinkie-run-native .pk-run__dot"))
      .join("\n");
    expect(containerDot).toContain("pointer-events: auto;");
    expect(css).not.toMatch(/!\s*important/i);
  });
});
