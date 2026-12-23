/* @vitest-environment node */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { JSDOM, VirtualConsole } from "jsdom";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildMarkdownPreviewIife } from "../../../../scripts/build-markdown-preview-iife.mjs";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const require = createRequire(import.meta.url);
const TOKEN = "0123abcd-4567-89ab-cdef-0123456789ab";
const katexSource = readFileSync(require.resolve("katex/dist/katex.min.js"), "utf8");
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
// Same defense used by MaterialMarkdownDocument.content when embedding JS.
const inline = (source: string) => source.replace(/<\/script/gi, "<\\/script");
let directory = "";
let artifact = "";
const documents: JSDOM[] = [];

beforeAll(async () => {
  directory = mkdtempSync(path.join(tmpdir(), "cle-core-markdown-iife-"));
  const generatedPath = path.join(directory, "markdown-preview.iife.js");
  await buildMarkdownPreviewIife(generatedPath);
  artifact = readFileSync(generatedPath, "utf8");
  // Ordinary unit runs have no dist prerequisite. A post-ui:build run exercises
  // the actual packaged path, not a substitute, and detects stale output.
  if (process.env.CLE_CORE_VERIFY_MARKDOWN_PREVIEW_DIST === "1") {
    const actual = readFileSync(
      path.join(repoRoot, "dist/control-ui/markdown-preview.iife.js"),
      "utf8",
    );
    expect(actual).toBe(artifact);
    artifact = actual;
  }
});

afterEach(() => {
  for (const document of documents.splice(0)) {
    document.window.close();
  }
});
afterAll(() => {
  if (directory) {
    rmSync(directory, { recursive: true, force: true });
  }
});

type FixtureOptions = {
  enhanced?: boolean;
  token?: string;
  math?: boolean;
  fail?: boolean;
  owner?: boolean;
};

function renderFixture(text: string, options: FixtureOptions = {}) {
  const enhanced = options.enhanced === true;
  const token = options.token ?? (enhanced ? TOKEN : "");
  const math = enhanced && options.math !== false ? inline(katexSource) : "";
  const external = vi.fn(() => {
    throw new Error("Offline standalone fixture must not request a dependency");
  });
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => errors.push(error));
  // Swift's actual DOM structure: escaped source nested in the target, followed
  // by one classic script: optional local KaTeX, two flags, and the renderer.
  const dom = new JSDOM(
    '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
      '<article class="markdown-body" id="pinkie-markdown-document"><pre id="pinkie-markdown-source">' +
      escape(text) +
      '</pre></article><script nonce="synthetic-nonce">' +
      math +
      ";window.__pinkieMarkdownEnhanced=" +
      enhanced +
      ";window.__pinkieMarkdownAssetToken=" +
      JSON.stringify(token) +
      ";" +
      inline(artifact) +
      "</script>" +
      '<script nonce="synthetic-nonce">window.fixtureSynchronous={readyState:document.readyState,rendered:document.getElementById("pinkie-markdown-document").dataset.rendered,api:typeof window.__pinkieMarkdownPreview?.render};</script></body></html>',
    {
      runScripts: "dangerously",
      url: "https://offline.invalid/material-preview-fixture",
      virtualConsole,
      beforeParse(win) {
        Object.defineProperty(win, "fetch", { value: external, configurable: true });
        Object.defineProperty(win, "XMLHttpRequest", { value: external, configurable: true });
        if (options.fail) {
          const descriptor = Object.getOwnPropertyDescriptor(win.Element.prototype, "innerHTML")!;
          Object.defineProperty(win.Element.prototype, "innerHTML", {
            ...descriptor,
            set(this: Element, value: string) {
              if (this.id === "pinkie-markdown-document") {
                throw new Error("fixture target rejected HTML");
              }
              descriptor.set?.call(this, value);
            },
          });
        }
        if (options.owner) {
          Object.defineProperty(win, "__pinkieMarkdownPreview", {
            value: { render: () => "legacy fixture" },
            configurable: true,
          });
        }
      },
    },
  );
  documents.push(dom);
  const target = dom.window.document.getElementById("pinkie-markdown-document")!;
  const globals = dom.window as unknown as {
    __pinkieMarkdownPreview: { render: (markdown: string) => string };
    fixtureSynchronous: { readyState: string; rendered?: string; api: string };
    fixtureXss?: boolean;
  };
  return { target, globals, external, errors };
}

describe("the self-contained Markdown preview IIFE", () => {
  it("is one classic inline script, without static or dynamic module imports", () => {
    expect(artifact).toMatch(/^\(\(\)=>\{/u);
    expect(() => new Script(artifact)).not.toThrow();
    expect(artifact).not.toMatch(/\bimport\s*\(/u);
    expect(artifact).not.toMatch(/<\/script/i);
  });

  it("synchronously renders the Swift document, CJK punctuation emphasis, soft breaks, tables and links", () => {
    const fixture = renderFixture(
      "# 预览标题\n\n按照**【四步法】**复盘\n第二行\n\n| A | B |\n|:---|---:|\n| 一 | 二 |\n\n[链接](https://example.invalid)\n\n- [x] 完成",
    );
    const { target, globals, external, errors } = fixture;
    expect(globals.fixtureSynchronous).toEqual({
      readyState: "loading",
      rendered: "markdown",
      api: "function",
    });
    expect(target.dataset.rendered).toBe("markdown");
    expect(target.querySelector("h1")?.textContent).toBe("预览标题");
    expect(target.querySelector("strong")?.textContent).toBe("【四步法】");
    expect(target.querySelector("p br")).not.toBeNull();
    expect(target.querySelectorAll(".markdown-table > table td")).toHaveLength(2);
    expect((target.querySelector("th") as HTMLElement).style.textAlign).toBe("left");
    expect((target.querySelectorAll("th")[1] as HTMLElement).style.textAlign).toBe("right");
    expect(target.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(target.querySelector("a")?.getAttribute("href")).toBe("https://example.invalid");
    const check = target.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(check?.checked).toBe(true);
    expect(check?.disabled).toBe(true);
    expect(globals["__pinkieMarkdownPreview"].render("**公用接口**")).toContain(
      "<strong>公用接口</strong>",
    );
    expect(external).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });

  it("keeps safe native and raster images in base mode but not remote, relative or SVG data sources", () => {
    const { target, errors, external } = renderFixture(
      [
        "![native](clekk-material://preview/asset/photo.png)",
        "![raster](data:image/png;base64,AAAA)",
        "![relative](pics/a.png)",
        "![remote](https://example.invalid/p.png)",
        "![svg](data:image/svg+xml;base64,AAAA)",
      ].join("\n\n"),
    );
    expect([...target.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "clekk-material://preview/asset/photo.png",
      "data:image/png;base64,AAAA",
    ]);
    expect(target.textContent).toContain("relative");
    expect(external).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });

  it("uses Swift's global KaTeX and token to render real inline, display and multiline formulas and relative assets", () => {
    const { target, globals, errors, external } = renderFixture(
      "面积 $\\pi r^2$\n\n$$\n\\frac{1}{2}\n$$\n\n![相对](<pics/示例 a.png>)",
      { enhanced: true },
    );
    expect(globals.fixtureSynchronous.rendered).toBe("markdown");
    expect(
      target.querySelector(".pinkie-preview-math:not(.pinkie-preview-math--display) .katex"),
    ).not.toBeNull();
    expect(target.querySelector(".pinkie-preview-math--display .katex-display")).not.toBeNull();
    expect(target.querySelector("img")?.getAttribute("src")).toBe(
      `clekk-material://relative/${TOKEN}/${encodeURIComponent("pics/示例 a.png")}`,
    );
    expect(external).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });

  it("renders plain formula source if the host has no KaTeX and rejects invalid tokens", () => {
    const { target, errors } = renderFixture("$a+b$\n\n$$x^2$$\n\n![bad](pics/a.png)", {
      enhanced: true,
      token: "invalid",
      math: false,
    });
    expect(target.querySelector(".pinkie-preview-math")?.textContent).toBe("$a+b$");
    expect(target.querySelector(".pinkie-preview-math--display")?.textContent).toBe("$$x^2$$");
    expect(target.querySelector("img")).toBeNull();
    expect(errors).toEqual([]);
    const base = renderFixture("$x$");
    expect(base.target.querySelector(".pinkie-preview-math")).toBeNull();
    expect(base.target.textContent).toContain("$x$");
  });

  it("never execution-enables synthetic XSS markup, handlers or unsafe protocols", () => {
    const payload = [
      "<script>window.fixtureXss=true</script>",
      '<img src=x onerror="window.fixtureXss=true">',
      '<a href="javascript:window.fixtureXss=true">x</a>',
      "[link](javascript:alert(1))",
      "![bad](javascript:alert(1))",
      "![escaped](javascript%3Aalert%281%29)",
      "![svg](data:image/svg+xml;base64,AAAA)",
      "[encoded](jav&#x61;script:alert(1))",
    ].join("\n\n");
    const { target, globals, errors, external } = renderFixture(payload, { enhanced: true });
    expect(
      target.querySelector(
        "script,[onerror],[onclick],a[href^='javascript:'],img[src^='javascript:'],img[src^='data:image/svg']",
      ),
    ).toBeNull();
    expect(target.textContent).toContain("<script>window.fixtureXss=true</script>");
    expect(globals.fixtureXss).toBeUndefined();
    expect(errors).toEqual([]);
    expect(external).not.toHaveBeenCalled();
  });

  it("falls back to plain text after a rendering exception and does not take over an existing owner", () => {
    const failure = renderFixture("**原文** <b>fixture</b>", { fail: true });
    expect(failure.target.classList.contains("markdown-plain")).toBe(true);
    expect(failure.target.textContent).toBe("**原文** <b>fixture</b>");
    expect(failure.target.dataset.rendered).toBeUndefined();
    expect(failure.errors).toEqual([]);
    const legacy = renderFixture("**未接管**", { owner: true });
    expect(legacy.globals["__pinkieMarkdownPreview"].render("fixture")).toBe("legacy fixture");
    expect(legacy.target.querySelector("#pinkie-markdown-source")?.textContent).toBe("**未接管**");
    expect(legacy.target.dataset.rendered).toBeUndefined();
  });
});
