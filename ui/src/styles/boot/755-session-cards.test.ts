// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "755-session-cards.css"), "utf8");

describe("K6-26 755-session-cards boot stylesheet", () => {
  let style: HTMLStyleElement;
  let host: HTMLDivElement;
  let prevStartupHome: string | null;
  let prevNight: string | null;
  let prevThemeMode: string | null;

  beforeEach(() => {
    prevStartupHome = document.documentElement.getAttribute("data-laolao-startup-home");
    prevNight = document.documentElement.getAttribute("data-pinkie-night");
    prevThemeMode = document.documentElement.getAttribute("data-theme-mode");
    document.documentElement.removeAttribute("data-laolao-startup-home");
    document.documentElement.removeAttribute("data-pinkie-night");
    document.documentElement.removeAttribute("data-theme-mode");
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    host = document.createElement("div");
    document.body.append(host);
  });

  afterEach(() => {
    host.remove();
    style.remove();
    const restore = (attr: string, value: string | null) => {
      if (value === null) {
        document.documentElement.removeAttribute(attr);
      } else {
        document.documentElement.setAttribute(attr, value);
      }
    };
    restore("data-laolao-startup-home", prevStartupHome);
    restore("data-pinkie-night", prevNight);
    restore("data-theme-mode", prevThemeMode);
  });

  it("hides decision banner on startup home and styles pending vs handled cards", () => {
    const banner = document.createElement("button");
    banner.className = "pinkie-session-decisions";
    const pending = document.createElement("div");
    pending.className = "pinkie-session-card";
    pending.dataset.state = "pending";
    const handled = document.createElement("div");
    handled.className = "pinkie-session-card";
    handled.dataset.state = "started";
    host.append(banner, pending, handled);

    expect(getComputedStyle(banner).display).toBe("block");
    expect(getComputedStyle(pending).borderRadius).toBe("12px");
    expect(getComputedStyle(handled).borderRadius).toBe("8px");

    document.documentElement.setAttribute("data-laolao-startup-home", "1");
    expect(getComputedStyle(banner).display).toBe("none");
  });

  it("hides composer containers on read-only panes without !important", () => {
    const pane = document.createElement("openclaw-chat-pane");
    pane.setAttribute("data-pinkie-session-readonly", "");
    const input = document.createElement("div");
    input.className = "agent-chat__input";
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    const composer = document.createElement("div");
    composer.className = "chat-composer";
    pane.append(input, shell, composer);
    host.append(pane);

    expect(getComputedStyle(input).display).toBe("none");
    expect(getComputedStyle(shell).display).toBe("none");
    expect(getComputedStyle(composer).display).toBe("none");
    for (const element of [input, shell, composer]) {
      const computed = getComputedStyle(element);
      expect(computed.visibility).toBe("hidden");
      expect(computed.pointerEvents).toBe("none");
      expect(computed.blockSize).toBe("0px");
      expect(computed.maxBlockSize).toBe("0px");
      expect(computed.overflow).toBe("clip");
    }

    pane.removeAttribute("data-pinkie-session-readonly");
    expect(getComputedStyle(input).display).not.toBe("none");
    expect(getComputedStyle(input).visibility).not.toBe("hidden");
    expect(getComputedStyle(input).pointerEvents).not.toBe("none");
  });

  it("sets dark fork-action background under both data-pinkie-night and data-theme-mode=dark", () => {
    const group = document.createElement("div");
    group.className = "chat-group assistant";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    bubble.dataset.messageId = "m1";
    const fork = document.createElement("button");
    fork.className = "pinkie-fork-action";
    bubble.append(fork);
    group.append(bubble);
    host.append(group);

    expect(getComputedStyle(bubble).position).toBe("relative");
    expect(getComputedStyle(fork).getPropertyValue("--pinkie-card-action-bg").trim()).toBe("");

    document.documentElement.setAttribute("data-theme-mode", "dark");
    expect(getComputedStyle(fork).getPropertyValue("--pinkie-card-action-bg").trim()).toBe(
      "#30232d",
    );

    document.documentElement.removeAttribute("data-theme-mode");
    document.documentElement.setAttribute("data-pinkie-night", "1");
    expect(getComputedStyle(fork).getPropertyValue("--pinkie-card-action-bg").trim()).toBe(
      "#30232d",
    );
  });

  it("obeys UI red lines: no !important, no :host-context, no light-dark()", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
    expect(stripped).not.toMatch(/\b(claude|openai|anthropic|codex)\b/i);
  });
});
