// Control UI tests cover the splash-recap pure exports and controller
// lifecycles, plus hygiene invariants for the module group and its CSS.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applySplashModeHandoff, splitSplashTitleIntoLetters } from "./handoff-bootstrap.ts";
import {
  bumpImmersionEnergy,
  createImmersionController,
  createImmersionEnergyState,
  type CreateImmersionControllerOptions,
  currentImmersionMode,
  decayImmersionEnergy,
  isImmersionOff,
} from "./immersion.ts";

const moduleDir = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Shared DOM/env builders
// ---------------------------------------------------------------------------

function buildSplashDom(): void {
  document.body.innerHTML = `
    <div id="laolao-splash">
      <div class="laolao-splash__content">
        <p class="laolao-splash__eyebrow"></p>
        <h1 class="laolao-splash__title">Loading</h1>
      </div>
      <div role="progressbar"></div>
      <div id="laolao-splash-fill"></div>
      <p id="laolao-splash-message"></p>
      <span id="laolao-splash-percentage"></span>
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Hygiene: no DOM mutation observer, no global window bag, anywhere in the
// five non-test splash-recap modules.
// ---------------------------------------------------------------------------

describe("splash-recap module hygiene", () => {
  const forbiddenDomObserver = ["Mutation", "Observer"].join("");
  const forbiddenGlobalWindowBag = ["window.", "__"].join("");
  const moduleFiles = [
    "handoff-bootstrap.ts",
    "immersion.ts",
    "splash.ts",
    "splash-fx.ts",
    "recap.ts",
  ];

  it.each(moduleFiles)("%s never uses a DOM mutation observer or a global window bag", (file) => {
    const source = readFileSync(join(moduleDir, file), "utf8");
    expect(source).not.toContain(forbiddenDomObserver);
    expect(source).not.toContain(forbiddenGlobalWindowBag);
  });
});

// ---------------------------------------------------------------------------
// CSS invariants
// ---------------------------------------------------------------------------

describe("splash-recap.css invariants", () => {
  function findCss(): string {
    const candidates = [
      resolvePath(process.cwd(), "ui/src/styles/splash-recap.css"),
      resolvePath(process.cwd(), "src/styles/splash-recap.css"),
    ];
    const found = candidates.find((candidate) => existsSync(candidate));
    if (!found) {
      throw new Error(`splash-recap.css not found at any of: ${candidates.join(", ")}`);
    }
    return found;
  }

  it("is non-empty, avoids light-dark()/!important, and balances braces", () => {
    const cssPath = findCss();
    const css = readFileSync(cssPath, "utf8");
    expect(css.length).toBeGreaterThan(0);
    expect(css).not.toContain("light-dark(");
    expect(css).not.toContain("!important");
    const openCount = (css.match(/\{/g) ?? []).length;
    const closeCount = (css.match(/\}/g) ?? []).length;
    expect(openCount).toBe(closeCount);
  });
});

// ---------------------------------------------------------------------------
// handoff-bootstrap: splash title pre-processing
// ---------------------------------------------------------------------------

describe("handoff-bootstrap title pre-processing", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function buildTitleDom(text: string): HTMLElement {
    document.body.innerHTML = `
      <div id="laolao-splash">
        <h1 class="laolao-splash__title">${text}</h1>
      </div>
    `;
    return document.querySelector<HTMLElement>(".laolao-splash__title")!;
  }

  it("splits the title into one aria-hidden span per character", () => {
    const title = buildTitleDom("Hi!");
    splitSplashTitleIntoLetters({ document });
    expect(title.getAttribute("aria-label")).toBe("Hi!");
    expect(title.children).toHaveLength(3);
    expect(Array.from(title.children).map((el) => el.textContent)).toEqual(["H", "i", "!"]);
    expect(title.children[0]?.getAttribute("aria-hidden")).toBe("true");
  });

  it("does nothing when the title is already split", () => {
    const title = buildTitleDom("Hi");
    splitSplashTitleIntoLetters({ document });
    const firstPassHtml = title.innerHTML;
    splitSplashTitleIntoLetters({ document });
    expect(title.innerHTML).toBe(firstPassHtml);
  });

  it("does nothing when the user prefers reduced motion", () => {
    const title = buildTitleDom("Hi");
    splitSplashTitleIntoLetters({
      document,
      matchMedia: () => ({ matches: true }) as MediaQueryList,
    });
    expect(title.children).toHaveLength(0);
  });

  it("does nothing when the title text is empty", () => {
    const title = buildTitleDom("");
    splitSplashTitleIntoLetters({ document });
    expect(title.children).toHaveLength(0);
  });
});

describe("handoff-bootstrap mode-switch progress restore", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("restores the carried progress bar and waiting phrase for a handoff mode", () => {
    buildSplashDom();
    const progress = vi.fn();
    applySplashModeHandoff({
      document,
      sessionStorage: { getItem: () => JSON.stringify({ mode: "learning", progress: 80 }) },
      motion: { progress },
    });
    expect(document.getElementById("laolao-splash-message")?.textContent).toBe("学习小屋正在亮灯…");
    expect(document.querySelector(".laolao-splash__title")?.textContent).toBe("学习模式");
    expect(progress).toHaveBeenCalledWith(
      document.getElementById("laolao-splash-fill"),
      document.getElementById("laolao-splash-percentage"),
      document.querySelector('[role="progressbar"]'),
      80,
    );
  });

  it("does nothing when there is no carried handoff payload", () => {
    buildSplashDom();
    const progress = vi.fn();
    applySplashModeHandoff({
      document,
      sessionStorage: { getItem: () => null },
      motion: { progress },
    });
    expect(progress).not.toHaveBeenCalled();
    expect(document.getElementById("laolao-splash")?.dataset.handoffBootstrapped).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// immersion: toggle, energy persistence, listener cleanup
// ---------------------------------------------------------------------------

describe("immersion toggle, energy persistence, and listener cleanup", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("data-r2-off");
    document.documentElement.removeAttribute("data-laolao-plain-composer");
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  it("toggles off for reduced motion or an explicit opt-out attribute", () => {
    const matchMedia = (matches: boolean) => () => ({ matches }) as MediaQueryList;
    expect(
      isImmersionOff({ documentElement: document.documentElement, matchMedia: matchMedia(true) }),
    ).toBe(true);
    document.documentElement.setAttribute("data-r2-off", "");
    expect(
      isImmersionOff({ documentElement: document.documentElement, matchMedia: matchMedia(false) }),
    ).toBe(true);
    document.documentElement.removeAttribute("data-r2-off");
    expect(
      isImmersionOff({ documentElement: document.documentElement, matchMedia: matchMedia(false) }),
    ).toBe(false);
  });

  it("falls back to chat mode for an unrecognized or missing mode attribute", () => {
    expect(currentImmersionMode(document.documentElement)).toBe("chat");
    document.documentElement.setAttribute("data-laolao-mode", "learning");
    expect(currentImmersionMode(document.documentElement)).toBe("learning");
    document.documentElement.setAttribute("data-laolao-mode", "not-a-mode");
    expect(currentImmersionMode(document.documentElement)).toBe("chat");
  });

  it("decays energy toward zero and reports when decay should keep driving", () => {
    const state = createImmersionEnergyState();
    expect(state.energy).toBe(0);
    bumpImmersionEnergy(state, 0.5);
    expect(state.energy).toBe(0.5);
    bumpImmersionEnergy(state, 10);
    expect(state.energy).toBe(1);
    expect(decayImmersionEnergy(state)).toBe(true);
    expect(state.energy).toBeLessThan(1);
    state.energy = 0.001;
    expect(decayImmersionEnergy(state)).toBe(false);
    expect(state.energy).toBe(0);
  });

  function createControllerOptions(): CreateImmersionControllerOptions {
    return {
      document,
      matchMedia: () => ({ matches: false }) as MediaQueryList,
      requestAnimationFrame: () => 1,
    };
  }

  it("attach wires the documented listeners and detach removes every one of them", () => {
    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");
    const controller = createImmersionController(createControllerOptions());
    controller.attach();
    const addedTypes = addSpy.mock.calls.map((call) => call[0]);
    expect(addedTypes).toEqual(
      expect.arrayContaining([
        "pointermove",
        "input",
        "keydown",
        "pointerdown",
        "visibilitychange",
      ]),
    );
    controller.detach();
    const removedTypes = removeSpy.mock.calls.map((call) => call[0]);
    expect(removedTypes).toEqual(
      expect.arrayContaining([
        "pointermove",
        "input",
        "keydown",
        "pointerdown",
        "visibilitychange",
      ]),
    );
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it.each([
    { guard: "isComposing", isComposing: true, keyCode: 13 },
    { guard: "keyCode 229", isComposing: false, keyCode: 229 },
  ])(
    "ignores IME Enter ($guard), then animates the next ordinary Enter",
    ({ isComposing, keyCode }) => {
      const composer = document.createElement("div");
      composer.className = "agent-chat__composer-combobox";
      const textarea = document.createElement("textarea");
      textarea.value = "输入法合成的文字";
      composer.append(textarea);
      document.body.append(composer);

      const animate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
      Object.defineProperty(Element.prototype, "animate", {
        configurable: true,
        value: () => ({ finished: Promise.resolve() }),
      });
      const controller = createImmersionController(createControllerOptions());
      controller.attach();
      try {
        const confirmed = new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          isComposing,
        });
        Object.defineProperty(confirmed, "keyCode", { value: keyCode });
        textarea.dispatchEvent(confirmed);
        expect(document.body.querySelector(".r3-ghost")).toBeNull();
        expect(controller.energy).toBe(0);

        textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(document.body.querySelector(".r3-ghost")?.textContent).toBe(textarea.value);
        expect(controller.energy).toBe(0.6);
      } finally {
        controller.detach();
        composer.remove();
        document.body.querySelector(".r3-ghost")?.remove();
        if (animate) {
          Object.defineProperty(Element.prototype, "animate", animate);
        } else {
          Reflect.deleteProperty(Element.prototype, "animate");
        }
      }
    },
  );

  it("tick is safe to call before attach and does not throw when nothing is running", () => {
    const controller = createImmersionController(createControllerOptions());
    expect(() => controller.tick(0)).not.toThrow();
    expect(controller.pointer).toBeNull();
    expect(controller.energy).toBe(0);
  });
});
