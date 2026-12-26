import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nothing, render } from "lit";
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

  it("hides native and legacy status stickers in Metre without hiding the status text", () => {
    const style = document.createElement("style");
    style.textContent = readFileSync(
      resolve(import.meta.dirname, "../../styles/chat/metre-cat.css"),
      "utf8",
    );
    document.head.append(style);
    const root = document.createElement("div");
    document.body.append(root);
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "???" }, startedAt: 1000 },
    });
    render(renderRunStatusBar(view, vi.fn()), root);
    const legacyFace = document.createElement("img");
    legacyFace.className = "pk-run__face";
    root.append(legacyFace);
    try {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      for (const face of root.querySelectorAll<HTMLElement>(".pk-run__face, .pk-run__dot-face")) {
        expect(getComputedStyle(face).display).toBe("none");
      }
      expect(
        getComputedStyle(root.querySelector<HTMLElement>('[role="status"]')!).display,
      ).not.toBe("none");
      document.documentElement.setAttribute("data-laolao-mode", "chat");
      expect(getComputedStyle(root.querySelector<HTMLElement>(".pk-run__face")!).display).not.toBe(
        "none",
      );
    } finally {
      document.documentElement.removeAttribute("data-laolao-mode");
      root.remove();
      style.remove();
    }
  });

  it("uses the legacy non-Metre names and keeps Metre neutral", () => {
    const root = document.createElement("div");
    const mode = document.documentElement.getAttribute("data-laolao-mode");
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    try {
      document.documentElement.setAttribute("data-laolao-mode", "project");
      render(renderRunStatusBar(view, vi.fn()), root);
      expect(root.querySelector(".pk-run")?.getAttribute("aria-label")).toBe("碧琪的进度");
      expect(root.querySelector(".pk-run__dot")?.getAttribute("aria-label")).toBe(
        "看看碧琪在做什么",
      );
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      render(renderRunStatusBar(view, vi.fn()), root);
      expect(root.querySelector(".pk-run")?.getAttribute("aria-label")).toBe("运行进度");
      expect(root.querySelector(".pk-run__dot")?.getAttribute("aria-label")).toBe("看看在做什么");
    } finally {
      if (mode === null) {
        document.documentElement.removeAttribute("data-laolao-mode");
      } else {
        document.documentElement.setAttribute("data-laolao-mode", mode);
      }
      render(nothing, root);
    }
  });

  it("closes from body focus, restores the opener and preserves unrelated focus", () => {
    const root = document.createElement("div");
    const outside = document.createElement("button");
    document.body.append(root, outside);
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const action = vi.fn();
    const escape = (element: HTMLElement, options: KeyboardEventInit = {}) =>
      element.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
          ...options,
        }),
      );
    try {
      render(renderRunStatusBar(view, action), root);
      const section = root.querySelector(".pk-run")!;
      const dot = root.querySelector<HTMLButtonElement>(".pk-run__dot")!;
      dot.focus();
      dot.click();
      expect(section.classList.contains("is-open")).toBe(true);
      expect(dot.getAttribute("aria-expanded")).toBe("true");
      dot.blur();
      expect(document.activeElement).toBe(document.body);
      escape(document.body, { isComposing: true });
      const imeFallback = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
      Object.defineProperty(imeFallback, "keyCode", { value: 229 });
      document.body.dispatchEvent(imeFallback);
      const consumed = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      consumed.preventDefault();
      document.body.dispatchEvent(consumed);
      expect(section.classList.contains("is-open")).toBe(true);
      escape(document.body);
      expect(section.classList.contains("is-open")).toBe(false);
      expect(dot.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(dot);

      dot.click();
      outside.focus();
      escape(outside);
      expect(section.classList.contains("is-open")).toBe(false);
      expect(document.activeElement).toBe(outside);
      expect(action).not.toHaveBeenCalled();
    } finally {
      render(nothing, root);
      outside.remove();
      root.remove();
    }
  });

  it("does not duplicate document handlers on rerender, and releases them on unmount", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    try {
      render(renderRunStatusBar(view, vi.fn()), root);
      const dot = root.querySelector<HTMLButtonElement>(".pk-run__dot")!;
      dot.click();
      render(renderRunStatusBar({ ...view, text: "稍等" }, vi.fn()), root);
      expect(root.querySelector(".pk-run__dot")).toBe(dot);
      expect(dot.getAttribute("aria-expanded")).toBe("true");
      expect(root.querySelector(".pk-run")?.classList.contains("is-open")).toBe(true);
      const added = add.mock.calls.filter(([name]) => name === "keydown");
      expect(added).toHaveLength(1);
      render(nothing, root);
      const removed = remove.mock.calls.filter(([name]) => name === "keydown");
      expect(removed.some(([, handler]) => handler === added[0][1])).toBe(true);
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).not.toBe(dot);
    } finally {
      render(nothing, root);
      add.mockRestore();
      remove.mockRestore();
      root.remove();
    }
  });

  it("keeps only the latest narrow disclosure open across two panes", () => {
    const first = document.createElement("div");
    const second = document.createElement("div");
    document.body.append(first, second);
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    try {
      render(renderRunStatusBar(view, vi.fn()), first);
      render(renderRunStatusBar(view, vi.fn()), second);
      const a = first.querySelector<HTMLButtonElement>(".pk-run__dot")!;
      const b = second.querySelector<HTMLButtonElement>(".pk-run__dot")!;
      a.click();
      b.click();
      expect(a.getAttribute("aria-expanded")).toBe("false");
      expect(b.getAttribute("aria-expanded")).toBe("true");
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(b.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(b);
    } finally {
      render(nothing, first);
      render(nothing, second);
      first.remove();
      second.remove();
    }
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
