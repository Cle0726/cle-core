import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nothing, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderRunStatusBar } from "./run-status-bar.ts";
import { describeRunStatus, layoutFor } from "./run-status-describe.ts";
import { createRunStatusRuntime } from "./run-status-runtime.ts";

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
  let savedMode: string | null = null;
  beforeEach(() => {
    savedMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  });
  afterEach(() => {
    if (savedMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", savedMode);
    }
  });

  it("hides the floating bar and its empty wrapper in non-Metre modes", () => {
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    const wrapper = document.createElement("div");
    wrapper.className = "pinkie-run-native-container";
    shell.append(wrapper);
    document.body.append(shell);
    try {
      for (const mode of [null, "chat", "project", "thinking", "learning", "unrestricted"]) {
        if (mode === null) {
          document.documentElement.removeAttribute("data-laolao-mode");
        } else {
          document.documentElement.setAttribute("data-laolao-mode", mode);
        }
        render(renderRunStatusBar(view, vi.fn()), wrapper);
        expect(wrapper.querySelector(".pk-run")).toBeNull();
        expect(wrapper.hidden).toBe(true);
      }
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      render(renderRunStatusBar(view, vi.fn()), wrapper);
      expect(wrapper.hidden).toBe(false);
      expect(wrapper.querySelector(".pinkie-run-native")).not.toBeNull();
    } finally {
      render(nothing, wrapper);
      shell.remove();
    }
  });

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

  it.each(["legacy-first", "native-first", "unknown-slot"] as const)(
    "keeps one visual owner and the native status model for %s",
    async (order) => {
      const key = "__pinkieRunStatus";
      const host = window as Window & { [key]?: unknown };
      const previous = host[key];
      delete host[key];
      // Only the real Product API shape claims the visual bar. An unrelated
      // value in the compatibility slot must not erase native progress.
      const legacy = {
        state: null,
        describe: describeRunStatus,
        layoutFor,
        refresh: vi.fn(async () => {}),
        render: vi.fn(),
        verifyAlive: vi.fn(async () => {}),
      };
      const occupied = { refresh: vi.fn() };
      if (order === "legacy-first") {
        host[key] = legacy;
      } else if (order === "unknown-slot") {
        host[key] = occupied;
      }
      const emit = vi.fn();
      const action = vi.fn();
      const runtime = createRunStatusRuntime({
        request: async (method) => (method === "pinkie.run.status" ? { active: true } : null),
        onChange: () => {},
        isActive: () => true,
        emit,
      });
      const root = document.createElement("div");
      document.body.append(root);
      try {
        await runtime.selectSession("agent:main:one");
        runtime.event(
          {
            event: "agent",
            payload: {
              sessionKey: "agent:main:one",
              stream: "lifecycle",
              data: { phase: "start" },
            },
          },
          1000,
        );
        runtime.event(
          { event: "exec.approval.requested", payload: { sessionKey: "agent:main:one" } },
          1000,
        );
        // The composer uses visible to suppress its generic progress
        // fallback. A foreign owner hides only the native bar, not its model.
        const view = runtime.view(2000);
        expect(view.visible).toBe(true);
        expect(view.kind).toBe("ask");
        expect(runtime.backstage().status?.active).toBe(true);
        render(renderRunStatusBar(view, action), root);
        runtime.tick(2000);
        if (order === "legacy-first") {
          expect(root.querySelector(".pinkie-run-native")).toBeNull();
          expect(host[key]).toBe(legacy);
          expect(emit.mock.calls.filter(([name]) => name === "pinkie:run-view")).toHaveLength(0);
        } else {
          expect(root.querySelectorAll(".pinkie-run-native")).toHaveLength(1);
          expect(emit.mock.calls.filter(([name]) => name === "pinkie:run-view")).toHaveLength(1);
          if (order === "unknown-slot") {
            expect(host[key]).toBe(occupied);
            return;
          }
          const native = host[key];
          expect(native).toBeDefined();
          expect(native).not.toBe(legacy);
          // The retained script's original early guard sees this bridge.
          if (!host[key]) {
            host[key] = legacy;
          }
          expect(host[key]).toBe(native);
          const dot = root.querySelector<HTMLButtonElement>(".pk-run__dot")!;
          dot.click();
          expect(dot.getAttribute("aria-expanded")).toBe("true");
          // If a different owner deliberately replaces the bridge, release
          // the native disclosure as well, without touching that new owner.
          host[key] = legacy;
          emit.mockClear();
          render(renderRunStatusBar(runtime.view(2000), action), root);
          runtime.tick(2000);
          expect(root.querySelector(".pinkie-run-native")).toBeNull();
          expect(dot.getAttribute("aria-expanded")).toBe("false");
          expect(emit.mock.calls.filter(([name]) => name === "pinkie:run-view")).toHaveLength(0);
          const escape = new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          });
          document.body.dispatchEvent(escape);
          expect(escape.defaultPrevented).toBe(false);
          expect(host[key]).toBe(legacy);
        }
      } finally {
        render(nothing, root);
        root.remove();
        runtime.dispose();
        if (previous === undefined) {
          delete host[key];
        } else {
          host[key] = previous;
        }
      }
    },
  );

  it("owns only the empty private composer wrapper while the retained presentation is active", () => {
    const key = "__pinkieRunStatus";
    const host = window as Window & { [key]?: unknown };
    const previous = host[key];
    const legacy = {
      state: null,
      describe: describeRunStatus,
      layoutFor,
      refresh: vi.fn(async () => {}),
      render: vi.fn(),
      verifyAlive: vi.fn(async () => {}),
    };
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    const wrapper = document.createElement("div");
    wrapper.className = "pinkie-run-native-container";
    const unrelated = document.createElement("div");
    shell.append(wrapper, unrelated);
    document.body.append(shell);
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    try {
      host[key] = legacy;
      render(renderRunStatusBar(view, vi.fn()), wrapper);
      render(renderRunStatusBar(view, vi.fn()), unrelated);
      expect(wrapper.hidden).toBe(true);
      expect(wrapper.querySelector(".pk-run")).toBeNull();
      expect(unrelated.hidden).toBe(false);
      // An opaque slot is not a visual owner; native content and its wrapper
      // come back without replacing the authoritatively occupied global.
      host[key] = { refresh: vi.fn() };
      render(renderRunStatusBar(view, vi.fn()), wrapper);
      expect(wrapper.hidden).toBe(false);
      expect(wrapper.querySelector(".pinkie-run-native")).not.toBeNull();
      host[key] = legacy;
      render(renderRunStatusBar(view, vi.fn()), wrapper);
      expect(wrapper.hidden).toBe(true);
      render(nothing, wrapper);
      expect(wrapper.hidden).toBe(false);
      // Never unhide a wrapper already hidden by its caller.
      wrapper.hidden = true;
      render(renderRunStatusBar(view, vi.fn()), wrapper);
      delete host[key];
      render(renderRunStatusBar(view, vi.fn()), wrapper);
      expect(wrapper.hidden).toBe(true);
    } finally {
      render(nothing, wrapper);
      render(nothing, unrelated);
      shell.remove();
      if (previous === undefined) {
        delete host[key];
      } else {
        host[key] = previous;
      }
    }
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
      expect(getComputedStyle(legacyFace).display).not.toBe("none");
    } finally {
      root.remove();
      style.remove();
    }
  });

  it("uses Metre neutral aria labels and suppresses the bar outside Metre", () => {
    const root = document.createElement("div");
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    try {
      document.documentElement.setAttribute("data-laolao-mode", "project");
      render(renderRunStatusBar(view, vi.fn()), root);
      expect(root.querySelector(".pk-run")).toBeNull();
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      render(renderRunStatusBar(view, vi.fn()), root);
      expect(root.querySelector(".pk-run")?.getAttribute("aria-label")).toBe("运行进度");
      expect(root.querySelector(".pk-run__dot")?.getAttribute("aria-label")).toBe("看看在做什么");
    } finally {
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
