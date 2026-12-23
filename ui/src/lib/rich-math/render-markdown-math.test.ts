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

  it("reuses the original TeX marker instead of partially rendered legacy text", async () => {
    const { renderMarkdownMath } = await import("./render-markdown-math.ts");
    const root = document.createElement("div");
    document.body.append(root);
    const node = mathNode("stale partial rendering");
    node.setAttribute("data-pk-tex", "x^2");
    root.append(node);
    renderMarkdownMath(root);
    await vi.waitFor(() => expect(node.hasAttribute("data-pk-done")).toBe(true));
    expect(node.getAttribute("data-pk-tex")).toBe("x^2");
    expect(node.querySelector("annotation")?.textContent).toBe("x^2");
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

  it("renders ordinary formulas even when the optional chemistry extension fails to load", async () => {
    vi.doMock("katex/contrib/mhchem", () => {
      throw new Error("fixture chemistry module unavailable");
    });
    try {
      const { loadKatex } = await import("./render-markdown-math.ts");
      const katex = await loadKatex();
      const node = mathNode("x^2");
      katex.render("x^2", node);
      expect(node.querySelector(".katex")).not.toBeNull();
    } finally {
      vi.doUnmock("katex/contrib/mhchem");
    }
  });

  it("does not poison the singleton or discard readable formulas on required asset failure", async () => {
    vi.doMock("katex/dist/katex.min.css", () => {
      throw new Error("fixture required asset unavailable");
    });
    try {
      const { loadKatex, renderMarkdownMath, hasPendingMath } =
        await import("./render-markdown-math.ts");
      const root = document.createElement("div");
      document.body.append(root);
      const node = mathNode("x^2");
      root.append(node);
      const first = loadKatex();
      // Markdown callers use this fire-and-forget form; its rejection must be
      // consumed internally so the host does not get an unhandledrejection.
      renderMarkdownMath(root);
      await expect(first).rejects.toThrow();
      expect(hasPendingMath(root)).toBe(true);
      expect(node.textContent).toBe("x^2");
      expect(node.hasAttribute("data-pk-done")).toBe(false);
      const next = loadKatex();
      await expect(next).rejects.toThrow();
      expect(next).not.toBe(first);
    } finally {
      vi.doMock("katex/dist/katex.min.css", () => ({}));
    }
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

describe("markdownCache does not freeze an un-typeset KaTeX placeholder (katex-cache-fix)", () => {
  beforeEach(() => {
    vi.resetModules();
    katexImportSpy.mockClear();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("re-renders fully typeset output once KaTeX warms up, instead of serving a stale cached placeholder", async () => {
    // Both modules must come from this test's fresh module registry so the
    // markdownCache (in markdown.ts) and the katexApi singleton (in
    // render-markdown-math.ts) are reset together, exactly like a real
    // cold app start.
    const { toSanitizedMarkdownHtml } = await import("../../components/markdown.ts");
    const { renderMarkdownMath, hasPendingMath } = await import("./render-markdown-math.ts");
    const text = "能量 $E=mc^2$ 结尾";

    // 1) KaTeX is cold: the first render must return the raw, un-typeset
    //    .pk-math placeholder -- and (the fix) must not cache it, or it
    //    would be served forever even after KaTeX finishes loading.
    const first = toSanitizedMarkdownHtml(text);
    expect(first).toContain('class="pk-math"');
    expect(first).not.toContain("data-pk-done");

    // 2) Warm up KaTeX for real (the same singleton loader markdown.ts
    //    uses internally) via a throwaway node attached to the live
    //    document -- the same "live document re-scan" path the loader
    //    itself relies on once the on-demand import resolves.
    const warmupHost = document.createElement("div");
    document.body.append(warmupHost);
    const warmupNode = document.createElement("span");
    warmupNode.className = "pk-math";
    warmupNode.textContent = "1";
    warmupHost.append(warmupNode);
    renderMarkdownMath(warmupHost);
    await vi.waitFor(() => {
      expect(hasPendingMath(warmupHost)).toBe(false);
    });

    // 3) Re-rendering the SAME text must now come back fully typeset.
    //    Before the fix, step 1's un-typeset HTML would still be sitting in
    //    markdownCache and this would be a stale cache hit identical to
    //    `first` (no "data-pk-done").
    const second = toSanitizedMarkdownHtml(text);
    expect(second).toContain("data-pk-done");
    expect(second).not.toBe(first);

    // 4) A further render of the same, now fully-typeset text is a
    //    legitimate cache hit: identical output, so the fix doesn't
    //    regress the normal caching behavior.
    const third = toSanitizedMarkdownHtml(text);
    expect(third).toBe(second);
  });
});
