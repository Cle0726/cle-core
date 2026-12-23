// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = (name: string) => readFileSync(join(import.meta.dirname, name + ".css"), "utf8");

describe("chat fallback styles without Product injections", () => {
  let sheet: HTMLStyleElement;
  beforeEach(() => {
    sheet = document.createElement("style");
    sheet.textContent = [
      css("process-card"),
      css("tool-stream"),
      css("run-status").replace(/^@import[^;]+;/gm, ""),
    ].join("\n");
    document.head.append(sheet);
  });
  afterEach(() => {
    sheet.remove();
    document.body.replaceChildren();
  });

  it("keeps confetti noninteractive and renders the thinking and status slots", () => {
    document.body.innerHTML =
      '<div class="pinkie-confetti"></div><div class="pinkie-process__status"><div class="pinkie-status"></div></div><div class="pinkie-thinking-fallback"></div>';
    expect(getComputedStyle(document.querySelector(".pinkie-confetti")!).pointerEvents).toBe(
      "none",
    );
    expect(getComputedStyle(document.querySelector(".pinkie-thinking-fallback")!).order).toBe("3");
    expect(getComputedStyle(document.querySelector(".pinkie-status")!).display).toBe("inline-flex");
  });

  it("shows the native group count unless the late legacy owner supplies its own", () => {
    document.body.innerHTML =
      '<div class="chat-activity-group"><button class="chat-activity-group__summary"><span class="chat-activity-group__kinds">2</span></button><div class="chat-activity-group__body"></div></div>';
    const kinds = document.querySelector(".chat-activity-group__kinds")!;
    expect(getComputedStyle(kinds).display).not.toBe("none");
    const footer = document.createElement("div");
    footer.className = "laolao-tool-stream-footer laolao-tool-stream-footer--live";
    document.querySelector(".chat-activity-group__body")!.append(footer);
    expect(getComputedStyle(kinds).display).toBe("none");
    expect(getComputedStyle(footer).alignSelf).toBe("center");
  });

  it("keeps a legacy dot clickable but hides its panel from pointer and focus traversal until opened", () => {
    document.body.innerHTML =
      '<section class="pk-run is-shown" data-layout="dot"><button class="pk-run__dot"></button><div class="pk-run__body"></div></section>';
    const section = document.querySelector("section")!;
    const body = section.querySelector(".pk-run__body")!;
    expect(getComputedStyle(section.querySelector("button")!).pointerEvents).toBe("auto");
    expect(getComputedStyle(body).visibility).toBe("hidden");
    expect(getComputedStyle(body).pointerEvents).toBe("none");
    section.classList.add("is-open");
    expect(getComputedStyle(body).visibility).toBe("visible");
    expect(getComputedStyle(body).pointerEvents).toBe("auto");
  });
});
