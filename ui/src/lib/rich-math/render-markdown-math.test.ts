// K6-19d on-demand KaTeX loader tests (super-pinkie #174 "Supersedes"): zero
// import without a formula, singleton load-on-demand with data-pk-done,
// per-node parse-error isolation, and an XSS payload blocked by trust:false.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const katexImportSpy = vi.fn();

vi.mock("katex", async (importOriginal) => {
  katexImportSpy();
  return importOriginal();
});
vi.mock("katex/dist/katex.min.css", () => ({}));

function mathNode(tex: string, display = false): HTMLElement {
  const node = document.createElement(display ? "div" : "span");
  node.className = display ? "pk-math pk-math--block" : "pk-math";
  node.textContent = tex;
  return node;
}

describe("renderMarkdownMath on-demand KaTeX loader", () => {
  beforeEach(() => {
    vi.resetModules();
    katexImportSpy.mockClear();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("never imports katex when no .pk-math placeholder is pending", async () => {
    const { renderMarkdownMath } = await import("./render-markdown-math.ts");
    const root = document.createElement("div");
    root.innerHTML = "<p>no formulas here</p>";
    renderMarkdownMath(root);
    await Promise.resolve();
    await Promise.resolve();
    expect(katexImportSpy).not.toHaveBeenCalled();
  });

  it("renders a pending formula via the on-demand import and marks it done", async () => {
    const { renderMarkdownMath } = await import("./render-markdown-math.ts");
    const root = document.createElement("div");
    document.body.append(root);
    const node = mathNode("x^2");
    root.append(node);

    renderMarkdownMath(root);

    await vi.waitFor(() => {
      expect(node.hasAttribute("data-pk-done")).toBe(true);
    });
    expect(katexImportSpy).toHaveBeenCalledTimes(1);
    expect(node.classList.contains("is-error")).toBe(false);
    expect(node.getAttribute("data-pk-tex")).toBe("x^2");
    expect(node.innerHTML).toContain("katex");

    // A second placeholder reuses the already-warm singleton: no re-import.
    const second = mathNode("y^2");
    root.append(second);
    renderMarkdownMath(root);
    expect(second.hasAttribute("data-pk-done")).toBe(true);
    expect(katexImportSpy).toHaveBeenCalledTimes(1);
  });

  it("isolates a parse failure: marks is-error, restores the original text, never throws", async () => {
    const { renderMarkdownMath } = await import("./render-markdown-math.ts");
    const root = document.createElement("div");
    document.body.append(root);
    const bad = mathNode("\\frac{a}");
    const good = mathNode("b+1");
    root.append(bad, good);

    expect(() => renderMarkdownMath(root)).not.toThrow();

    await vi.waitFor(() => {
      expect(bad.hasAttribute("data-pk-done")).toBe(true);
      expect(good.hasAttribute("data-pk-done")).toBe(true);
    });
    expect(bad.classList.contains("is-error")).toBe(true);
    expect(bad.textContent).toBe("\\frac{a}");
    // A failure on one node must not block typesetting of the next one.
    expect(good.classList.contains("is-error")).toBe(false);
    expect(good.innerHTML).toContain("katex");
  });

  it("blocks a \\href XSS payload because KaTeX is configured with trust:false", async () => {
    const { renderMarkdownMath } = await import("./render-markdown-math.ts");
    const root = document.createElement("div");
    document.body.append(root);
    const node = mathNode("\\href{javascript:alert(1)}{click}");
    root.append(node);

    renderMarkdownMath(root);

    await vi.waitFor(() => {
      expect(node.hasAttribute("data-pk-done")).toBe(true);
    });
    // trust:false means \href never becomes a real anchor: no element in the
    // typeset output carries an href/src attribute at all. (KaTeX's MathML
    // output does echo the raw TeX as inert annotation text for a11y/copy —
    // that literal text is not executable and is not the thing being guarded.)
    expect(node.querySelector("[href], [src]")).toBeNull();
    expect(node.querySelector("a")).toBeNull();
  });
});
