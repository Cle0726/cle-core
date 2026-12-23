import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { installMetreInteraction } from "./metre-interaction-boot.ts";
import css from "../../styles/boot/026-metre-interaction.css?inline";

it("keeps the stylesheet inert under legacy ownership and uses it in the native keyboard path", async () => {
  const root = document.documentElement;
  const previousMode = root.getAttribute("data-laolao-mode");
  const owner = window as NonNullable<Parameters<typeof installMetreInteraction>[0]>;
  const previousPinkie = owner.Pinkie;
  const key = "synthetic-metre-browser-width";
  const style = document.createElement("style");
  const legacy = document.createElement("script");
  const panel = document.createElement("section");
  const grip = document.createElement("div");
  const button = document.createElement("button");
  let handle: ReturnType<typeof installMetreInteraction> = null;
  try {
    root.dataset.laolaoMode = "metre";
    style.textContent = css;
    document.head.append(style);
    // Executable tag, intentionally without a real network resource or side effect.
    legacy.src = "data:text/javascript,void%200#laolao-metre-interaction.js";
    document.head.append(legacy);
    panel.id = "pk-metre-board";
    panel.className = "pk-metre-board is-docked";
    panel.style.width = "500px";
    grip.className = "pk-metre-board__grip";
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-label", "测试总谱分隔条");
    button.className = "pk-metre-board__btn";
    button.textContent = "测试";
    panel.append(grip, button);
    document.body.append(panel);
    expect(installMetreInteraction(owner)).toBeNull();
    expect(getComputedStyle(root).getPropertyValue("--metre-key-ink")).toBe("");
    expect(getComputedStyle(button).minHeight).not.toBe("32px");

    legacy.remove();
    handle = installMetreInteraction(owner);
    if (!handle) {
      throw new Error("Expected to install native Metre interaction");
    }
    expect(getComputedStyle(root).getPropertyValue("--metre-key-ink").trim()).toBe("#345582");
    expect(getComputedStyle(button).minHeight).toBe("32px");

    let width = 0;
    const splitter = handle.api.splitter(grip, panel, {
      key,
      min: 320,
      get: () => width,
      set: (next) => {
        width = next;
        panel.style.width = `${next || 500}px`;
        splitter.update(next || 500, 650);
      },
    });
    splitter.update(500, 650);
    grip.focus();
    expect(document.activeElement).toBe(grip);
    await userEvent.keyboard("{ArrowLeft}");
    expect(panel.style.width).toBe("516px");
    expect(grip.getAttribute("aria-valuenow")).toBe("516");
    expect(localStorage.getItem(key)).toBe("516");
    await userEvent.keyboard("{Enter}");
    expect(panel.style.width).toBe("500px");
    expect(localStorage.getItem(key)).toBeNull();

    handle.dispose();
    expect(getComputedStyle(root).getPropertyValue("--metre-key-ink")).toBe("");
    expect(getComputedStyle(button).minHeight).not.toBe("32px");
  } finally {
    handle?.dispose();
    legacy.remove();
    panel.remove();
    style.remove();
    localStorage.removeItem(key);
    if (previousPinkie === undefined) {
      delete owner.Pinkie;
    } else {
      owner.Pinkie = previousPinkie;
    }
    if (previousMode === null) {
      root.removeAttribute("data-laolao-mode");
    } else {
      root.setAttribute("data-laolao-mode", previousMode);
    }
  }
});
