// K6: super-pinkie's ui/injections/laolao-markdown-preview.js (the material-preview
// document's Markdown renderer) ported into cle-core.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMarkdownPreview,
  previewImageSource,
  renderMarkdownPreviewDocument,
  type PreviewMathRenderer,
} from "./markdown-preview.ts";

const TOKEN = "0123abcd-4567-89ab-cdef-0123456789ab";

const html = (markup: string) => {
  const box = document.createElement("div");
  box.innerHTML = markup;
  return box;
};

describe("createMarkdownPreview: base rendering", () => {
  const preview = createMarkdownPreview();

  it("renders Markdown with soft breaks as <br> and bare URLs as links", () => {
    const out = html(preview.render("第一行\n第二行 https://example.com"));
    expect(out.querySelector("p br")).not.toBeNull();
    expect(out.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
  });

  it("escapes raw HTML instead of rendering it", () => {
    const out = preview.render('<b>x</b><img src=x onerror="alert(1)">');
    expect(out).toContain("&lt;b&gt;");
    expect(html(out).querySelector("b, img")).toBeNull();
  });

  it("accepts strong text whose punctuation sits next to Han characters", () => {
    const out = html(preview.render("按照**【四步法】**复盘"));
    expect(out.querySelector("strong")?.textContent).toBe("【四步法】");
    expect(out.textContent).not.toContain("**");
  });

  it("renders task lists as read-only checkboxes", () => {
    const out = html(preview.render("- [x] 完成\n- [ ] 待办"));
    const boxes = [...out.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box) => box.checked)).toEqual([true, false]);
    expect(boxes.every((box) => box.disabled)).toBe(true);
  });

  it("renders GFM tables", () => {
    const out = html(preview.render("| a | b |\n|---|---|\n| 1 | 2 |"));
    expect(out.querySelectorAll("table td")).toHaveLength(2);
  });

  it("drops tags and attributes outside the allowlist", () => {
    const out = html(preview.render("text $x$"));
    expect(out.querySelector("span")).toBeNull();
    expect(out.textContent?.trim()).toBe("text $x$");
  });

  it("never produces javascript: links", () => {
    const out = html(preview.render("[x](javascript:alert(1))"));
    expect(out.querySelector("a[href^='javascript']")).toBeNull();
  });

  it("stays isolated from hooks installed on the shared DOMPurify instance", async () => {
    const shared = (await import("dompurify")).default;
    const hook = vi.fn();
    shared.addHook("afterSanitizeAttributes", hook);
    try {
      createMarkdownPreview().render("[a](https://example.com)");
      expect(hook).not.toHaveBeenCalled();
    } finally {
      shared.removeHook("afterSanitizeAttributes");
    }
  });
});

describe("previewImageSource", () => {
  it("keeps clekk-material: and inline raster data URLs in either mode", () => {
    expect(previewImageSource("clekk-material://preview/a.png")).toBe(
      "clekk-material://preview/a.png",
    );
    expect(previewImageSource("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(previewImageSource("data:image/svg+xml;base64,AAAA")).toBe("");
  });

  it("drops relative paths unless enhanced mode has a valid asset token", () => {
    expect(previewImageSource("pics/a.png")).toBe("");
    expect(previewImageSource("pics/a.png", { enhanced: true })).toBe("");
    expect(previewImageSource("pics/a.png", { enhanced: true, assetToken: "nope" })).toBe("");
  });

  it("maps a relative path onto the native relative-asset handler", () => {
    expect(previewImageSource("pics/%E5%9B%BE 1.png", { enhanced: true, assetToken: TOKEN })).toBe(
      `clekk-material://relative/${TOKEN}/${encodeURIComponent("pics/图 1.png")}`,
    );
  });

  it.each([
    "https://example.com/a.png",
    "file:///etc/passwd",
    "/abs/a.png",
    "\\\\server\\a.png",
    "#frag",
    "~/a.png",
    "a%00.png",
    "%E0%A4%A",
    "",
  ])("rejects %j in enhanced mode", (src) => {
    expect(previewImageSource(src, { enhanced: true, assetToken: TOKEN })).toBe("");
  });
});

describe("createMarkdownPreview: images", () => {
  it("renders an unusable image as its escaped alt text, defaulting to 图片", () => {
    const preview = createMarkdownPreview();
    expect(html(preview.render("![<猫>](pics/a.png)")).textContent?.trim()).toBe("<猫>");
    expect(html(preview.render("![](pics/a.png)")).textContent?.trim()).toBe("图片");
    expect(html(preview.render("![x](pics/a.png)")).querySelector("img")).toBeNull();
  });

  it("keeps inline data images", () => {
    const img = html(
      createMarkdownPreview().render("![x](data:image/png;base64,AAAA)"),
    ).querySelector("img");
    expect(img?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(img?.getAttribute("alt")).toBe("x");
  });

  it.each([false, true])("preserves approved native images in enhanced=%s", (enhanced) => {
    const preview = createMarkdownPreview({ enhanced });
    const out = html(preview.render("![图](clekk-material://preview/asset/photo.png)"));
    expect(out.querySelector("img")?.getAttribute("src")).toBe(
      "clekk-material://preview/asset/photo.png",
    );
    expect(
      html(preview.render("![图](https://example.com/image.png)")).querySelector("img"),
    ).toBeNull();
    expect(
      html(preview.render("![图](data:image/svg+xml;base64,AAAA)")).querySelector("img"),
    ).toBeNull();
  });

  it("lets enhanced-mode relative images through the sanitizer", () => {
    const preview = createMarkdownPreview({ enhanced: true, assetToken: TOKEN });
    const img = html(preview.render("![图](pics/a.png)")).querySelector("img");
    expect(img?.getAttribute("src")).toBe(
      `clekk-material://relative/${TOKEN}/${encodeURIComponent("pics/a.png")}`,
    );
  });
});

describe("createMarkdownPreview: enhanced math", () => {
  const preview = createMarkdownPreview({ enhanced: true, assetToken: TOKEN });
  const math = (text: string) => [
    ...html(preview.render(text)).querySelectorAll<HTMLElement>(".pinkie-preview-math"),
  ];

  it("turns $…$ into an inline placeholder carrying the TeX", () => {
    const [node] = math("面积 $\\pi r^2$ 平方米");
    expect(node.dataset.tex).toBe("\\pi r^2");
    expect(node.dataset.display).toBe("0");
    expect(node.classList.contains("pinkie-preview-math--display")).toBe(false);
  });

  it("turns $$…$$ into a display placeholder", () => {
    const [node] = math("$$\\int_0^1 x\\,dx$$");
    expect(node.dataset.display).toBe("1");
    expect(node.classList.contains("pinkie-preview-math--display")).toBe(true);
  });

  it.each([
    ["prices", "$5 到 $10"],
    ["leading space", "$ x$"],
    ["trailing space", "$x $"],
    ["digit after the closing dollar", "$x$1"],
    ["unclosed", "$x"],
    ["code span", "`$x$`"],
  ])("leaves %s as text", (_label, text) => {
    expect(math(text)).toHaveLength(0);
  });

  it("skips escaped dollars when looking for the closing delimiter", () => {
    const [node] = math("$a\\$b$");
    expect(node.dataset.tex).toBe("a\\$b");
  });

  it("does not parse math outside enhanced mode", () => {
    expect(html(createMarkdownPreview().render("$x$")).textContent?.trim()).toBe("$x$");
  });
});

describe("renderMarkdownPreviewDocument", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  function documentFor(text: string) {
    document.body.innerHTML =
      '<article class="markdown-body" id="pinkie-markdown-document"><pre id="pinkie-markdown-source"></pre></article>';
    const source = document.getElementById("pinkie-markdown-source")!;
    source.textContent = text;
    return { source, target: document.getElementById("pinkie-markdown-document")! };
  }

  it("renders the source into the target, wraps tables and hardens links", () => {
    const { source, target } = documentFor("| a |\n|---|\n| 1 |\n\n[站点](https://example.com)");
    renderMarkdownPreviewDocument(source, target, createMarkdownPreview());
    expect(target.querySelector("#pinkie-markdown-source")).toBeNull();
    expect(target.querySelector(".markdown-table > table")).not.toBeNull();
    expect(target.querySelector("a")?.rel).toBe("noopener noreferrer");
    expect(target.dataset.rendered).toBe("markdown");
  });

  it("restores only the three trusted GFM text-align values after sanitizing the table", () => {
    const { source, target } = documentFor("| 左 | 中 | 右 |\n|:---|:---:|---:|\n| 1 | 2 | 3 |");
    const preview = createMarkdownPreview();
    expect(html(preview.render(source.textContent!)).querySelector("[style]")).toBeNull();
    renderMarkdownPreviewDocument(source, target, preview);
    expect(
      [...target.querySelectorAll<HTMLElement>("th,td")].map((cell) => cell.style.textAlign),
    ).toEqual(["left", "center", "right", "left", "center", "right"]);
  });

  it("hands each math placeholder to the math renderer with the preview's KaTeX options", () => {
    const { source, target } = documentFor("$x$ 和 $$y$$");
    const render = vi.fn<PreviewMathRenderer["render"]>();
    renderMarkdownPreviewDocument(source, target, createMarkdownPreview({ enhanced: true }), {
      render,
    });
    expect(render).toHaveBeenCalledTimes(2);
    expect(render.mock.calls.map((call) => [call[0], call[2].displayMode])).toEqual([
      ["x", false],
      ["y", true],
    ]);
    expect(render.mock.calls[0][2]).toEqual({
      displayMode: false,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "htmlAndMathml",
    });
    expect(render.mock.calls[0][1].classList.contains("pinkie-preview-math")).toBe(true);
  });

  it("falls back to the TeX source when there is no math renderer or it throws", () => {
    const { source, target } = documentFor("$x$ 和 $$y$$");
    renderMarkdownPreviewDocument(source, target, createMarkdownPreview({ enhanced: true }));
    expect(
      [...target.querySelectorAll(".pinkie-preview-math")].map((node) => node.textContent),
    ).toEqual(["$x$", "$$y$$"]);

    const again = documentFor("$z$");
    renderMarkdownPreviewDocument(
      again.source,
      again.target,
      createMarkdownPreview({ enhanced: true }),
      {
        render: () => {
          throw new Error("bad tex");
        },
      },
    );
    expect(again.target.querySelector(".pinkie-preview-math")?.textContent).toBe("$z$");
    expect(again.target.dataset.rendered).toBe("markdown");
  });

  it("shows the plain source when rendering fails", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { source, target } = documentFor("# 标题");
    renderMarkdownPreviewDocument(source, target, {
      render: () => {
        throw new Error("boom");
      },
    });
    expect(target.textContent).toBe("# 标题");
    expect(target.classList.contains("markdown-plain")).toBe(true);
    expect(target.dataset.rendered).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("Markdown preview unavailable", expect.any(Error));
  });
});
