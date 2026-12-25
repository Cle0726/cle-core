import { expect, it } from "vitest";
/// <reference types="vite/client" />
import { page } from "vitest/browser";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const controlStyles =
  baseStyles +
  Object.keys(bootStyles)
    .toSorted()
    .map((file) => bootStyles[file])
    .join("\n");
const transition = "transform, background-color, border-color, box-shadow, color, filter, opacity";
const durations = "0.16s, 0.16s, 0.16s, 0.22s, 0.16s, 0.16s, 0.16s";

it.each([false, true])("classic composer motion with reduced-motion=%s", async (reduced) => {
  const root = document.documentElement;
  const oldMode = root.getAttribute("data-laolao-mode");
  root.dataset.laolaoMode = "chat";
  const style = document.createElement("style");
  style.textContent = reduced
    ? controlStyles
        .replaceAll("(prefers-reduced-motion: reduce)", "all")
        .replaceAll("(prefers-reduced-motion: no-preference)", "not all")
    : controlStyles;
  document.head.append(style);
  const fixture = document.createElement("div");
  fixture.innerHTML = `<div class="agent-chat__input" style="position:static;display:flex;gap:20px;padding:20px">
    <button class="chat-send-btn" data-testid="send" style="position:static">送</button>
    <button class="chat-send-btn chat-send-btn--stop" data-testid="stop" style="position:static">停</button>
    <button class="agent-chat__suggestion" data-testid="suggestion">建议</button>
    </div><div class="laolao-footer-overflow" data-testid="footer" style="position:static">菜单</div>
    <details class="laolao-context-viewer" open><summary>上下文</summary><div class="laolao-context-viewer__popover" data-testid="popover" style="position:static">详情</div></details>
    <openclaw-router-outlet><section data-testid="outlet">页面</section></openclaw-router-outlet>`;
  document.body.append(fixture);
  try {
    const read = (id: string) => getComputedStyle(fixture.querySelector(`[data-testid="${id}"]`)!);
    for (const id of ["send", "stop", "suggestion"]) {
      const css = read(id);
      if (!reduced) {
        expect(css.transitionProperty, id).toBe(transition);
        expect(css.transitionDuration, id).toBe(durations);
        expect(css.transitionTimingFunction.split("),")[0] + ")", id).toBe(
          "cubic-bezier(0.34, 1.32, 0.64, 1)",
        );
      }
      const element = fixture.querySelector(`[data-testid="${id}"]`)!;
      // Wait for the existing entrance to finish; measure actual pointer-down press.
      for (const animation of element.getAnimations()) {
        if (animation.effect?.getComputedTiming().endTime !== Infinity) {
          animation.finish();
        }
      }
      const held = new Promise<string>((resolve) => {
        element.addEventListener(
          "pointerdown",
          () => setTimeout(() => resolve(getComputedStyle(element).transform), 260),
          { once: true },
        );
      });
      await page.getByTestId(id).click({ delay: 400 });
      expect(await held, id).toBe(reduced ? "none" : "matrix(0.97, 0, 0, 0.97, 0, 1)");
    }
    for (const id of ["footer", "popover", "outlet"]) {
      expect(read(id).animationName, id).toBe(
        reduced ? "none" : id === "outlet" ? "laolao-motion-page-in" : "laolao-motion-pop-in",
      );
    }
  } finally {
    fixture.remove();
    style.remove();
    if (oldMode === null) {
      root.removeAttribute("data-laolao-mode");
    } else {
      root.setAttribute("data-laolao-mode", oldMode);
    }
  }
});

it.each([
  ["day", false],
  ["night", false],
  ["day", true],
  ["night", true],
] as const)(
  "aligns ordinary composer and sidebar motion specificity (%s, reduced=%s)",
  (theme, reduced) => {
    const root = document.documentElement;
    const attrs = ["data-laolao-mode", "data-theme", "data-pinkie-night"];
    const previous = attrs.map((attribute) => [attribute, root.getAttribute(attribute)] as const);
    root.setAttribute("data-laolao-mode", "chat");
    root.setAttribute("data-theme", theme === "night" ? "dark" : "light");
    root.toggleAttribute("data-pinkie-night", theme === "night");
    const style = document.createElement("style");
    style.textContent = controlStyles
      .replaceAll("(prefers-reduced-motion: reduce)", reduced ? "all" : "not all")
      .replaceAll("(prefers-reduced-motion: no-preference)", reduced ? "not all" : "all");
    document.head.append(style);
    const fixture = document.createElement("div");
    fixture.innerHTML = `<div class="agent-chat__input">
    <button class="agent-chat__input-btn">工具</button>
    <button class="chat-settings-chip">选项</button>
    <button class="laolao-context-compact-btn">压缩</button>
    </div><div class="agent-chat__toolbar-right"><button class="laolao-web-gpt-collab">协同</button></div>
    <aside class="sidebar"><div class="sidebar-footer-bar"><button class="laolao-memory-entry">记忆</button></div></aside>`;
    document.body.append(fixture);
    try {
      for (const button of fixture.querySelectorAll("button")) {
        const css = getComputedStyle(button);
        if (reduced) {
          // A repeated single timing value and a seven-value list are equivalent
          // in CSSOM. Assert the real maximum duration, not its serialization.
          expect(
            Math.max(...css.transitionDuration.split(",").map((value) => Number.parseFloat(value))),
            button.className,
          ).toBeLessThanOrEqual(0.00001);
        } else {
          expect(css.transitionProperty, button.className).toBe(transition);
          expect(css.transitionDuration, button.className).toBe(durations);
          expect(css.transitionTimingFunction.split("),")[0] + ")", button.className).toBe(
            "cubic-bezier(0.34, 1.32, 0.64, 1)",
          );
        }
      }
    } finally {
      fixture.remove();
      style.remove();
      for (const [attribute, value] of previous) {
        if (value === null) {
          root.removeAttribute(attribute);
        } else {
          root.setAttribute(attribute, value);
        }
      }
    }
  },
);

it.each(["chat", "metre"] as const)(
  "retains sidebar and composer transition timing with later legacy sidebar styling (%s)",
  (mode) => {
    const root = document.documentElement;
    const priorMode = root.getAttribute("data-laolao-mode");
    root.setAttribute("data-laolao-mode", mode);
    const style = document.createElement("style");
    style.textContent = `${controlStyles}
      .laolao-row-btn { transition: opacity .15s ease, background .15s ease; }
      .laolao-row-btn:hover { opacity: 1; }`;
    document.head.append(style);
    const fixture = document.createElement("div");
    fixture.innerHTML = `<aside class="sidebar" style="position:static;display:flex;gap:30px;padding:20px">
      <button class="sidebar-brand__icon" data-testid="brand">图标</button>
      <button class="sidebar-session-sort" data-testid="sort">排序</button>
      <button class="sidebar-footer-icon" data-testid="footer-icon">菜单</button>
      <button class="laolao-row-btn" data-testid="row">操作</button>
      </aside><div class="agent-chat__input" style="position:static;display:flex;gap:30px;padding:20px">
      <button class="agent-chat__input-btn" data-testid="input">工具</button>
      <button class="chat-settings-chip" data-testid="settings">选项</button>
      <button class="agent-chat__suggestion" data-testid="suggestion">建议</button>
      <button class="laolao-context-compact-btn" data-testid="compact">上下文</button>
      </div>`;
    document.body.append(fixture);
    try {
      const row = fixture.querySelector(".laolao-row-btn")!;
      expect(getComputedStyle(row).transitionProperty).toBe(transition);
      expect(getComputedStyle(row).transitionDuration).toBe(durations);
      for (const id of ["input", "settings", "suggestion", "compact"]) {
        expect(
          getComputedStyle(fixture.querySelector(`[data-testid="${id}"]`)!).transitionProperty,
          id,
        ).toBe(transition);
      }
    } finally {
      fixture.remove();
      style.remove();
      if (priorMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", priorMode);
      }
    }
  },
);
