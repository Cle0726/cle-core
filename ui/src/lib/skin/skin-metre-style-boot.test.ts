/* @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreSkinStyles, type MetreSkinStylesController } from "./skin-metre-style-boot.ts";
import metreCss from "../../styles/skin-metre.css?inline";

const marker = 'style[data-cle-skin="metre"]';
let controller: MetreSkinStylesController | null = null;

function install() {
  controller = installMetreSkinStyles(window);
  expect(controller).not.toBeNull();
  return controller!;
}

function addSheet(href = "/laolao-metre-skin.css?v=1"): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.append(link);
  return link;
}

function fallback(): HTMLStyleElement | null {
  return document.querySelector<HTMLStyleElement>(marker);
}

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

afterEach(() => {
  controller?.dispose();
  controller = null;
  document.head.querySelectorAll("link").forEach((link) => link.remove());
  document.documentElement.removeAttribute("data-laolao-mode");
  vi.unstubAllGlobals();
});

describe("Metre native stylesheet ownership", () => {
  it("parks inactive rules and cancels parking on a quick return to Metre", () => {
    vi.useFakeTimers();
    try {
      const root = document.documentElement;
      root.dataset.laolaoMode = "chat";
      const owner = install();
      const sheet = fallback()!;
      expect(sheet.media).toBe("not all");
      root.dataset.laolaoMode = "metre";
      owner.sync();
      expect(sheet.media).toBe("");
      root.dataset.laolaoMode = "chat";
      owner.sync();
      expect(sheet.media).toBe("");
      root.dataset.laolaoMode = "metre";
      owner.sync();
      vi.advanceTimersByTime(3000);
      expect(sheet.media).toBe("");
      root.dataset.laolaoMode = "thinking";
      owner.sync();
      vi.advanceTimersByTime(3000);
      expect(sheet.media).toBe("not all");
      expect(fallback()).toBe(sheet);
    } finally {
      vi.useRealTimers();
    }
  });

  it("installs one full native sheet after the native entry and repeats idempotently", () => {
    const prelude = addSheet("/laolao-page-tools.css");
    const bundled = addSheet("/assets/index-a_bc-12.css?v=1");
    const product = addSheet("/laolao-theme.css");
    const first = install();
    expect(install()).toBe(first);
    const style = fallback();
    expect(style?.textContent).toBe(metreCss);
    expect(document.querySelectorAll(marker)).toHaveLength(1);
    expect(bundled.previousElementSibling).toBe(prelude);
    expect(style?.previousElementSibling).toBe(bundled);
    expect(style?.nextElementSibling).toBe(product);
  });

  it("yields to an active legacy sheet without modifying its link or mode state", () => {
    const old = addSheet("/subpath/laolao-metre-skin.css?v=abc#style");
    document.documentElement.dataset.laolaoMode = "chat";
    const original = old.outerHTML;
    install();
    expect(fallback()).toBeNull();
    document.documentElement.dataset.laolaoMode = "metre";
    window.dispatchEvent(new CustomEvent("laolao:modechange"));
    expect(fallback()).toBeNull();
    expect(old.outerHTML).toBe(original);
  });

  it("uses native CSS when legacy is disabled and yields when enabled again", () => {
    const old = addSheet();
    old.disabled = true;
    install();
    expect(fallback()).not.toBeNull();
    expect(old.disabled).toBe(true);
    old.disabled = false;
    window.dispatchEvent(new CustomEvent("laolao:modechange"));
    expect(fallback()).toBeNull();
    expect(old.disabled).toBe(false);
  });

  it("checks a stylesheet's disabled flag after its link load event", () => {
    const old = addSheet();
    const dummy = document.createElement("style");
    dummy.textContent = "body { color: black; }";
    document.head.append(dummy);
    const sheet = dummy.sheet!;
    Object.defineProperty(old, "sheet", { value: sheet });
    try {
      sheet.disabled = true;
      install();
      expect(fallback()).not.toBeNull();
      sheet.disabled = false;
      old.dispatchEvent(new Event("load"));
      expect(fallback()).toBeNull();
      sheet.disabled = true;
      old.dispatchEvent(new Event("load"));
      expect(fallback()).not.toBeNull();
    } finally {
      dummy.remove();
    }
  });

  it("rechecks a conditional legacy sheet when the viewport changes", () => {
    let matches = false;
    vi.stubGlobal("matchMedia", () => ({ matches }) as MediaQueryList);
    const old = addSheet();
    old.media = "(min-width: 901px)";
    install();
    expect(fallback()).not.toBeNull();
    matches = true;
    window.dispatchEvent(new Event("resize"));
    expect(fallback()).toBeNull();
    matches = false;
    window.dispatchEvent(new Event("resize"));
    expect(fallback()).not.toBeNull();
  });

  it("reacts to parked and unparked legacy links without changing their attributes", async () => {
    const old = addSheet();
    install();
    expect(fallback()).toBeNull();
    old.setAttribute("data-pinkie-parked", "1");
    await flush();
    expect(fallback()).not.toBeNull();
    expect(old.getAttribute("data-pinkie-parked")).toBe("1");
    old.removeAttribute("data-pinkie-parked");
    await flush();
    expect(fallback()).toBeNull();
  });

  it("does not consider parked media or a lookalike href an active Metre stylesheet", () => {
    addSheet("/something.css?name=laolao-metre-skin.css");
    addSheet("/other-laolao-metre-skin.css");
    const old = addSheet();
    old.media = "not all";
    install();
    expect(fallback()).not.toBeNull();
    old.media = "all";
    window.dispatchEvent(new Event("resize"));
    expect(fallback()).toBeNull();
  });

  it("reacts to late insertion, href changes and removal without a duplicate native sheet", async () => {
    install();
    expect(fallback()).not.toBeNull();
    const old = addSheet("/unrelated.css");
    await flush();
    expect(fallback()).not.toBeNull();
    old.href = "/laolao-metre-skin.css";
    await flush();
    expect(fallback()).toBeNull();
    old.remove();
    await flush();
    expect(document.querySelectorAll(marker)).toHaveLength(1);
  });

  it("disconnects on disposal, ignores stale controllers and can reinstall once", async () => {
    const first = install();
    first.dispose();
    expect(fallback()).toBeNull();
    const old = addSheet();
    old.setAttribute("data-pinkie-parked", "");
    window.dispatchEvent(new CustomEvent("laolao:modechange"));
    first.sync();
    await flush();
    expect(fallback()).toBeNull();
    const second = install();
    expect(second).not.toBe(first);
    first.dispose();
    expect(install()).toBe(second);
    expect(document.querySelectorAll(marker)).toHaveLength(1);
  });

  it("does not require a document when no page is available", () => {
    expect(installMetreSkinStyles({} as Window)).toBeNull();
  });

  it("partitions mode-scoped bundled rules without parking negated non-metre selectors", () => {
    const root = document.documentElement;
    root.dataset.laolaoMode = "chat";
    const nativeLink = addSheet("/assets/index-a_bc-12.css?v=1");
    const backing = document.createElement("style");
    backing.textContent = [
      'html[data-laolao-mode="metre"] .metre-only { color: red; }',
      'html[data-laolao-mode="learning"] .learn-only { color: blue; }',
      'html:not([data-laolao-mode="metre"]) .chat-keep { color: green; }',
      ".shared-rule { display: block; }",
    ].join("\n");
    document.head.append(backing);
    Object.defineProperty(nativeLink, "sheet", { value: backing.sheet, configurable: true });
    try {
      const owner = install();
      const parkedMetre = document.querySelector<HTMLStyleElement>(
        'style[data-cle-skin-parked="metre"]',
      );
      const parkedLearning = document.querySelector<HTMLStyleElement>(
        'style[data-cle-skin-parked="learning"]',
      );
      expect(parkedMetre).not.toBeNull();
      expect(parkedLearning).not.toBeNull();
      expect(parkedMetre?.media).toBe("not all");
      expect(parkedLearning?.media).toBe("not all");
      expect(parkedMetre?.textContent).toContain(".metre-only");
      expect(parkedMetre?.textContent).not.toContain(".chat-keep");
      expect(parkedLearning?.textContent).toContain(".learn-only");

      const remainingCss = [...(backing.sheet?.cssRules ?? [])]
        .map((rule) => rule.cssText)
        .join("\n");
      expect(remainingCss).toContain(".chat-keep");
      expect(remainingCss).toContain(".shared-rule");
      expect(remainingCss).not.toContain(".metre-only");
      expect(remainingCss).not.toContain(".learn-only");

      root.dataset.laolaoModePending = "learning";
      owner.sync();
      expect(parkedLearning?.media).toBe("");
      expect(parkedMetre?.media).toBe("not all");

      delete root.dataset.laolaoModePending;
      root.dataset.laolaoMode = "metre";
      owner.sync();
      expect(parkedMetre?.media).toBe("");
    } finally {
      backing.remove();
      document.documentElement.removeAttribute("data-laolao-mode-pending");
    }
  });
});
