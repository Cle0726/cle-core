import { nothing, render } from "lit";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { renderRunStatusBar } from "./run-status-bar.ts";
import { describeRunStatus } from "./run-status-describe.ts";
import runCss from "../../styles/chat/run-status.css?raw";

it.each(["light", "dark"])(
  "restores the narrow run-status trigger after body Escape in %s",
  async (theme) => {
    const html = document.documentElement;
    const mode = html.getAttribute("data-laolao-mode");
    const oldTheme = html.getAttribute("data-theme-mode");
    const style = document.createElement("style");
    style.textContent = runCss.replace(/^@import[^;]+;/gm, "");
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    shell.style.cssText = "position:relative;width:390px;margin-top:200px";
    const container = document.createElement("div");
    container.className = "pinkie-run-native-container";
    shell.append(container);
    document.head.append(style);
    document.body.append(shell);
    html.setAttribute("data-laolao-mode", "chat");
    html.setAttribute("data-theme-mode", theme);
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const action = vi.fn();
    try {
      render(renderRunStatusBar(view, action), container);
      const section = container.querySelector<HTMLElement>(".pk-run")!;
      const dot = container.querySelector<HTMLButtonElement>(".pk-run__dot")!;
      const body = section.querySelector<HTMLElement>(".pk-run__body")!;
      expect(container.getBoundingClientRect().width).toBe(390);
      expect(section.getAttribute("aria-label")).toBe("碧琪的进度");
      expect(getComputedStyle(dot).display).toBe("grid");
      await page.getByRole("button", { name: "看看碧琪在做什么", exact: true }).click();
      expect(dot.getAttribute("aria-expanded")).toBe("true");
      expect(getComputedStyle(body).visibility).toBe("visible");
      dot.blur();
      expect(document.activeElement).toBe(document.body);
      await userEvent.keyboard("{Escape}");
      expect(dot.getAttribute("aria-expanded")).toBe("false");
      expect(getComputedStyle(body).visibility).toBe("hidden");
      expect(document.activeElement).toBe(dot);
      expect(action).not.toHaveBeenCalled();
    } finally {
      render(nothing, container);
      style.remove();
      shell.remove();
      for (const [name, value] of [
        ["data-laolao-mode", mode],
        ["data-theme-mode", oldTheme],
      ]) {
        if (value === null) {
          html.removeAttribute(name!);
        } else {
          html.setAttribute(name!, value!);
        }
      }
    }
  },
);
