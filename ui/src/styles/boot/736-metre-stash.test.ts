// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "736-metre-stash.css"), "utf8");

describe("K6 736-metre-stash boot stylesheet", () => {
  let style: HTMLStyleElement;
  let host: HTMLDivElement;
  let previousMode: string | null;
  let previousReduceMotion: string | null;

  beforeEach(() => {
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    previousReduceMotion = document.documentElement.getAttribute("data-pinkie-reduce-motion");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    host = document.createElement("div");
    document.body.append(host);
  });

  afterEach(() => {
    host.remove();
    style.remove();
    if (previousMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", previousMode);
    }
    if (previousReduceMotion === null) {
      document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    } else {
      document.documentElement.setAttribute("data-pinkie-reduce-motion", previousReduceMotion);
    }
  });

  it("styles the Rest container, button, badge, and menu in Metre mode and stays inert outside Metre", () => {
    const combobox = document.createElement("div");
    combobox.className = "agent-chat__composer-combobox";
    const box = document.createElement("span");
    box.className = "pk-stash";
    const btn = document.createElement("button");
    btn.className = "pk-stash__btn";
    const count = document.createElement("button");
    count.className = "pk-stash__count";
    box.append(btn, count);
    combobox.append(box);
    const menu = document.createElement("div");
    menu.className = "pk-stash-menu";
    host.append(combobox, menu);

    expect(getComputedStyle(box).position).toBe("absolute");
    expect(getComputedStyle(box).width).toBe("34px");
    expect(getComputedStyle(btn).display).toBe("inline-flex");
    expect(getComputedStyle(count).position).toBe("absolute");
    expect(getComputedStyle(menu).position).toBe("fixed");

    count.hidden = true;
    expect(getComputedStyle(count).display).toBe("none");

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(getComputedStyle(box).position).not.toBe("absolute");
    expect(getComputedStyle(menu).position).not.toBe("fixed");
  });

  it("keeps typed text clear of the Rest key, and the key clear of a second send key", () => {
    const key = css.match(
      /> \.pk-stash \{[^}]*?right: var\(--pk-stash-right, (\d+)px\);[^}]*?width: (\d+)px;/,
    );
    const right = Number(key?.[1]);
    const clear = Number(key?.[2]) + 4;
    const inset = `var(--pk-stash-right, ${right}px) - ${clear}px)`;
    // Chat page: the box pads --metre-composer-text-end on the right; home pads 8px.
    expect(css).toContain(`width: calc(100% + var(--metre-composer-text-end, 52px) - ${inset}`);
    expect(css).toContain(`width: calc(100% + 8px - ${inset}`);
    // While replying with typed text there is a second send key at the right edge.
    expect(css).toMatch(
      /:has\(\.chat-send-btn--stop\):has\(button\.chat-send-btn:not\(\.chat-send-btn--stop\)\)\s+\.agent-chat__composer-combobox \{\s+--pk-stash-right: 98px;/,
    );
  });

  it("disables menu entrance animation when data-pinkie-reduce-motion is set", () => {
    const menu = document.createElement("div");
    menu.className = "pk-stash-menu";
    host.append(menu);

    document.documentElement.setAttribute("data-pinkie-reduce-motion", "1");
    expect(getComputedStyle(menu).animation).toBe("none");
  });

  it("obeys UI red lines: no !important, no :host-context, no light-dark(), no third-party brand names", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
    expect(stripped).not.toMatch(/\b(openclaw|claude|openai|anthropic|codex)\b/i);
  });
});
