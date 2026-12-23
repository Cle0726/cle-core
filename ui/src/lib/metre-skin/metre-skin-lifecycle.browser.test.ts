import { expect, it } from "vitest";
import { createMetreSkin } from "./metre-skin.ts";

it("restores only the current Metre owner's real stylesheet links on disposal", () => {
  const root = document.documentElement;
  const previousMode = root.getAttribute("data-laolao-mode");
  const links: HTMLLinkElement[] = [];
  const link = (name: string) => {
    const node = document.createElement("link");
    node.rel = "stylesheet";
    // The fragment identifies the legacy stylesheet without any network request.
    node.href = `data:text/css,/* fixture */#/laolao-${name}.css`;
    document.head.append(node);
    links.push(node);
    return node;
  };
  const owned = link("redesign");
  const external = link("night");
  external.disabled = true;
  external.dataset.metreOff = "1";
  const transition = link("mode-transition-fx");
  const externalKeep = link("mode-transition-fx");
  externalKeep.dataset.metreKeep = "1";
  root.setAttribute("data-laolao-mode", "metre");
  const skin = createMetreSkin({
    doc: document,
    win: window,
    now: () => Date.now(),
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
    requestAnimationFrame: (callback) => globalThis.requestAnimationFrame(callback),
  });
  try {
    skin.start();
    expect(owned.disabled).toBe(true);
    expect(transition.disabled).toBe(true);
    window.dispatchEvent(
      new CustomEvent("laolao:mode-transition-start", { detail: { mode: "chat" } }),
    );
    expect(transition.disabled).toBe(false);
    expect(transition.dataset.metreKeep).toBe("1");
    skin.dispose();
    expect(owned.disabled).toBe(false);
    expect(owned.hasAttribute("data-metre-off")).toBe(false);
    expect(transition.hasAttribute("data-metre-keep")).toBe(false);
    expect(external.disabled).toBe(true);
    expect(external.dataset.metreOff).toBe("1");
    expect(externalKeep.dataset.metreKeep).toBe("1");
  } finally {
    skin.dispose();
    links.forEach((node) => node.remove());
    if (previousMode === null) {
      root.removeAttribute("data-laolao-mode");
    } else {
      root.setAttribute("data-laolao-mode", previousMode);
    }
  }
});
