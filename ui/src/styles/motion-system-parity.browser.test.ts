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
