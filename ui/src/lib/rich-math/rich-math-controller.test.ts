// K6-19d controller tests: load-once, validate-first, per-node isolation.
import { describe, expect, it, vi } from "vitest";
import { createRichMathController } from "./rich-math-controller.ts";

function mathNode(tex: string, classes: string[] = ["pk-math"], done?: string) {
  return {
    getAttribute: (name: string) => {
      if (name === "data-pk-tex") {
        return tex;
      }
      if (name === "data-pk-done") {
        return done ?? null;
      }
      return null;
    },
    classList: classes,
  };
}

function harness() {
  const initialize = vi.fn();
  const parse = vi.fn(async () => true);
  const render = vi.fn(async (id: string) => ({ svg: `<svg id="${id}"/>` }));
  const katexRender = vi.fn();
  const loadMermaid = vi.fn(async () => ({ initialize, parse, render }));
  const loadKatex = vi.fn(async () => ({ render: katexRender }));
  const onMermaidSvg = vi.fn();
  const onMathRendered = vi.fn();
  const controller = createRichMathController({
    loadMermaid,
    loadKatex,
    onMermaidSvg,
    onMathRendered,
  });
  return {
    controller,
    initialize,
    parse,
    render,
    katexRender,
    loadMermaid,
    loadKatex,
    onMermaidSvg,
    onMathRendered,
  };
}

describe("mermaid rendering", () => {
  it("loads the library once and renders a validated diagram", async () => {
    const h = harness();
    h.controller.setTheme("day");
    await h.controller.renderMermaid("graph TD;A-->B");
    expect(h.loadMermaid).toHaveBeenCalledTimes(1);
    expect(h.parse).toHaveBeenCalledWith("graph TD;A-->B");
    expect(h.render).toHaveBeenCalledWith("pk-mermaid-1", "graph TD;A-->B");
    expect(h.onMermaidSvg).toHaveBeenCalledWith('<svg id="pk-mermaid-1"/>', "pk-mermaid-1");
    expect(h.controller.getSnapshot().mermaidSeq).toBe(1);

    await h.controller.renderMermaid("graph TD;A-->C");
    expect(h.loadMermaid).toHaveBeenCalledTimes(1);
    expect(h.controller.getSnapshot().mermaidSeq).toBe(2);
  });

  it("initializes only for the current theme", async () => {
    const h = harness();
    await h.controller.renderMermaid("graph TD;A-->B");
    const dayOptions = h.initialize.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(dayOptions?.securityLevel).toBe("strict");
    expect((dayOptions?.themeVariables as Record<string, unknown>)?.darkMode).toBe(false);
    await h.controller.renderMermaid("graph TD;A-->C");
    expect(h.initialize).toHaveBeenCalledTimes(1);

    h.controller.setTheme("night");
    await h.controller.renderMermaid("graph TD;A-->B");
    expect(h.initialize).toHaveBeenCalledTimes(2);
    const options = h.initialize.mock.calls[1][0] as Record<string, unknown>;
    expect(options.securityLevel).toBe("strict");
    const vars = options.themeVariables as Record<string, unknown>;
    expect(vars.darkMode).toBe(true);
  });

  it("never emits an older-theme diagram when the theme changes during an asynchronous parse", async () => {
    const h = harness();
    h.controller.setTheme("day");
    let release: (() => void) | undefined;
    h.parse.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        }),
    );
    const drawing = h.controller.renderMermaid("graph TD;A-->B");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    h.controller.setTheme("night");
    release?.();
    await drawing;
    expect(h.initialize).toHaveBeenCalledTimes(2);
    expect((h.initialize.mock.calls[1][0].themeVariables as Record<string, unknown>).darkMode).toBe(
      true,
    );
    expect(h.onMermaidSvg).toHaveBeenCalledTimes(1);
    expect(h.render).toHaveBeenCalledTimes(1);
  });

  it("reports a parse failure without emitting an svg", async () => {
    const h = harness();
    h.parse.mockRejectedValueOnce(new Error("Parse error on line 1"));
    h.controller.setTheme("day");
    await h.controller.renderMermaid("bad;;;");
    expect(h.render).not.toHaveBeenCalled();
    expect(h.onMermaidSvg).not.toHaveBeenCalled();
    expect(h.controller.getSnapshot().error).toBe("Parse error on line 1");
  });

  it("ignores concurrent renders while busy", async () => {
    const h = harness();
    h.controller.setTheme("day");
    await h.controller.renderMermaid("graph TD;A-->B"); // warm the loader
    let release: (() => void) | undefined;
    const gate = new Promise<boolean>((resolve) => {
      release = () => resolve(true);
    });
    h.parse.mockImplementationOnce(() => gate);
    const first = h.controller.renderMermaid("graph TD;A-->C");
    // Second call must short-circuit because busy is true.
    await h.controller.renderMermaid("graph TD;A-->D");
    release?.();
    await first;
    expect(h.parse).toHaveBeenCalledTimes(2); // warm-up + one gated render
    expect(h.render).toHaveBeenCalledTimes(2);
  });
});

describe("math rendering", () => {
  it("loads katex once and renders display vs inline correctly", async () => {
    const h = harness();
    const nodes = [
      mathNode("x^2", ["pk-math"]),
      mathNode("\\sum_i", ["pk-math", "pk-math--block"]),
    ];
    await h.controller.renderMath(nodes);
    expect(h.loadKatex).toHaveBeenCalledTimes(1);
    expect(h.katexRender).toHaveBeenCalledTimes(2);
    const inlineOptions = h.katexRender.mock.calls[0][2] as Record<string, unknown>;
    const blockOptions = h.katexRender.mock.calls[1][2] as Record<string, unknown>;
    expect(inlineOptions.displayMode).toBe(false);
    expect(blockOptions.displayMode).toBe(true);
    expect(inlineOptions.trust).toBe(false);
    expect(h.onMathRendered).toHaveBeenCalledTimes(2);
  });

  it("uses textContent for an unmarked legacy formula and accepts the real DOM class list", async () => {
    const h = harness();
    const node = document.createElement("div");
    node.className = "pk-math pk-math--display";
    node.textContent = "x^2";
    await h.controller.renderMath([node]);
    expect(h.katexRender).toHaveBeenCalledWith(
      "x^2",
      node,
      expect.objectContaining({ displayMode: true, trust: false }),
    );
  });

  it("skips already-rendered nodes", async () => {
    const h = harness();
    await h.controller.renderMath([mathNode("x^2", ["pk-math"], "1")]);
    expect(h.katexRender).not.toHaveBeenCalled();
  });

  it("keeps going when one formula fails", async () => {
    const h = harness();
    h.katexRender.mockImplementationOnce(() => {
      throw new Error("KaTeX parse error");
    });
    await h.controller.renderMath([mathNode("bad{"), mathNode("ok")]);
    expect(h.katexRender).toHaveBeenCalledTimes(2);
    expect(h.onMathRendered).toHaveBeenCalledTimes(1);
  });
});
