import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExploreView } from "./explore-view.ts";
import { installLearningExplore } from "./learning-explore-boot.ts";

const LEGACY_KEY = "__pinkieLearningExplore";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.resolve(repoRoot, rel), "utf8");

function makeView(visual: Record<string, unknown>): ExploreView {
  const element = document.createElement("div");
  const body = document.createElement("div");
  element.append(body);
  document.body.append(element);
  const view: ExploreView = {
    body,
    element,
    data: { visual: visual as never },
    ref: { sessionKey: "agent:learning:main", id: "act-1" },
    loaded: true,
    visible: true,
    expanded: true,
    disposed: false,
    scheduleDraw: () => view.draw?.(),
    enqueue: () => {},
    flush: async () => true,
    say: () => {},
  };
  return view;
}

const host = {
  button: (text: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.addEventListener("click", () => void onClick());
    return b;
  },
  preserve: (_el: Element, fn: () => void) => fn(),
  uid: () => "u1",
  call: async () => ({}),
};

const ohm = {
  kind: "concept_lab",
  title: "欧姆定律",
  definition: {
    concept: "ohm",
    vars: [
      { key: "U", label: "U", unit: "V", min: 0, max: 36 },
      { key: "R", label: "R", unit: "Ω", min: 1, max: 1000 },
    ],
  },
  state: { values: { U: 12, R: 100 } },
};

describe("installLearningExplore", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("publishes the injection's API on Pinkie.learning.explore without writing the legacy global", () => {
    const target: Record<string, unknown> = { document };
    const bridge = installLearningExplore(target as never);
    expect((target.Pinkie as { learning: { explore: unknown } }).learning.explore).toBe(bridge);
    for (const key of ["render", "cleanup", "fmt", "wave"] as const) {
      expect(typeof bridge![key]).toBe("function");
    }
    expect(bridge!.kinds).toContain("sequence_lab");
    expect(Object.keys(bridge!.CONCEPTS)).toHaveLength(15);
    expect(target[LEGACY_KEY]).toBeUndefined();
  });

  it("redraws a figure through the page ResizeObserver when its width changes", () => {
    const observers: Array<{ cb: () => void; observe: ReturnType<typeof vi.fn> }> = [];
    class FakeResizeObserver {
      observe = vi.fn();
      disconnect = vi.fn();
      constructor(public cb: () => void) {
        observers.push(this);
      }
    }
    const bridge = installLearningExplore({
      document,
      ResizeObserver: FakeResizeObserver,
    } as never)!;
    const view = makeView(ohm);
    const draw = vi.fn();
    bridge.render(view, host);
    expect(observers).toHaveLength(1);
    const figure = view.body.querySelector(".pil-figure")!;
    expect(observers[0].observe).toHaveBeenCalledWith(figure);
    view.scheduleDraw = draw;
    Object.defineProperty(figure, "clientWidth", { configurable: true, value: 640 });
    observers[0].cb();
    observers[0].cb();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(view.resize).toBeDefined();
  });

  it("draws once without ResizeObserver, and drives auto-play on the page timer", () => {
    vi.useFakeTimers();
    const bridge = installLearningExplore({ document, ResizeObserver: undefined } as never)!;
    const concept = makeView(ohm);
    bridge.render(concept, host);
    expect(concept.body.querySelector("svg.pil-svg")).not.toBeNull();
    expect(concept.resize).toBeUndefined();

    const seq = makeView({
      kind: "sequence_lab",
      title: "DNS",
      definition: {
        actors: ["主机", "DNS"],
        messages: [
          { from: 0, to: 1, label: "查询" },
          { from: 1, to: 0, label: "应答" },
        ],
      },
      state: { step: 0, seeds: {} },
    });
    bridge.render(seq, host);
    [...seq.body.querySelectorAll("button")].find((b) => b.textContent === "自动播放")!.click();
    vi.advanceTimersByTime(1300);
    expect((seq.data.visual.state as { step: number }).step).toBe(1);
    vi.advanceTimersByTime(1300);
    expect((seq.data.visual.state as { step: number }).step).toBe(2);
    bridge.cleanup(seq);
    expect(seq.stopTimer).toBeNull();
  });

  it("is inert while the legacy injection owns the global, and never takes a filled slot", () => {
    const legacy = { render: () => {} };
    const target: Record<string, unknown> = { document, [LEGACY_KEY]: legacy };
    expect(installLearningExplore(target as never)).toBeNull();
    expect(target.Pinkie).toBeUndefined();

    const practice = { render: () => {} };
    const pinkie = { learning: { practice } };
    const shared = installLearningExplore({ document, Pinkie: pinkie } as never)!;
    expect(pinkie.learning.practice).toBe(practice);
    expect(installLearningExplore({ document, Pinkie: pinkie } as never)).toBeNull();
    shared.dispose();
    expect(Object.hasOwn(pinkie.learning, "explore")).toBe(false);
    expect(installLearningExplore({ document, Pinkie: 1 } as never)).toBeNull();
    expect(installLearningExplore({ document, Pinkie: { learning: "x" } } as never)).toBeNull();
    expect(installLearningExplore({ document: undefined } as never)).toBeNull();
  });
});

describe("learning-explore wiring", () => {
  const code = read("ui/src/styles/learning-explore.css").replace(/\/\*[\s\S]*?\*\//g, "");

  it("moves the explore styles out of the unimported learning-suite.css", () => {
    expect(code).toContain(".pil-figure");
    expect(code).toContain("@keyframes pil-flow");
    expect(read("ui/src/styles/learning-suite.css")).not.toMatch(/\.pil-/);
    expect(read("ui/src/styles/boot/240-learning-explore.css")).toContain(
      '@import "../learning-explore.css";',
    );
  });

  it("follows the K6 CSS rules and stops the current flow for reduced motion", () => {
    expect(code).not.toMatch(new RegExp(["!", "important"].join("")));
    expect(code).not.toMatch(/light-dark\(/);
    expect(code).not.toMatch(/:host-context/);
    // Pinkie night is [data-pinkie-night] (night-mode-boot.ts), not always data-theme-mode="dark".
    expect(code.replace(/\s+/g, " ")).toContain(
      'html:is([data-pinkie-night], [data-theme-mode="dark"]) .pinkie-learning-inline {',
    );
    expect(code).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^}]*\{\s*animation: none;/);
    expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
  });

  it("is installed from its boot module", () => {
    const main = read("ui/src/boot/970-learning-explore.ts");
    expect(main).toContain(
      'import { installLearningExplore } from "../lib/learning-suite/learning-explore-boot.ts";',
    );
    expect(main).toMatch(/^\s*installLearningExplore\(\);$/m);
  });
});
