// Control UI tests cover markdown behavior.
import { html as litHtml, render } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { describe, expect, it, vi } from "vitest";
import { i18n } from "../i18n/index.ts";
import { renderMarkdownSidebar } from "../pages/chat/components/chat-sidebar.ts";
import {
  blockArtCodeBlockCopyPayloadEncoding,
  decodeCodeBlockCopyPayload,
  md,
  toSanitizedMarkdownHtml,
  toStreamingMarkdownHtml,
  toStreamingMarkdownParts,
  streamingMarkdownChunks,
  toStreamingPlainTextHtml,
} from "./markdown.ts";

function htmlFragment(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  return container;
}

function escapedCodeBlockCopyAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function withControlUiBasePath<T>(basePath: string, fn: () => T): T {
  const testWindow = window as Window & typeof globalThis & { [key: string]: unknown };
  Object.defineProperty(window, "__OPENCLAW_CONTROL_UI_BASE_PATH__", {
    value: basePath,
    writable: true,
    configurable: true,
  });
  try {
    return fn();
  } finally {
    delete testWindow["__OPENCLAW_CONTROL_UI_BASE_PATH__"];
  }
}

describe("toSanitizedMarkdownHtml", () => {
  // ── Original tests from before markdown-it migration ──
  it("strips scripts and unsafe links", () => {
    const html = toSanitizedMarkdownHtml(
      [
        "<script>alert(1)</script>",
        "",
        "[x](javascript:alert(1))",
        "",
        "[ok](https://example.com)",
      ].join("\n"),
    );
    expect(html).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt;\n\n<p><a>x</a></p>\n<p><a href="https://example.com" rel="noreferrer noopener" target="_blank">ok</a></p>\n',
    );
  });

  it("strips unsupported citation control markers before display", () => {
    const html = toSanitizedMarkdownHtml(
      "v2026.5.20 release note citeturn2view0\n\nStill readable.",
    );

    expect(html).toBe("<p>v2026.5.20 release note</p>\n<p>Still readable.</p>\n");
    expect(html).not.toContain("cite");
    expect(html).not.toContain("turn2view0");
  });

  // ── Additional tests for markdown-it migration ──
  describe("www autolinks", () => {
    it("links www.example.com", () => {
      const html = toSanitizedMarkdownHtml("Visit www.example.com today");
      expect(html).toBe(
        '<p>Visit <a href="http://www.example.com" rel="noreferrer noopener" target="_blank">www.example.com</a> today</p>\n',
      );
    });

    it("links www.example.com with path, query, and fragment", () => {
      const html = toSanitizedMarkdownHtml("See www.example.com/path?a=1#section");
      expect(html).toBe(
        '<p>See <a href="http://www.example.com/path?a=1#section" rel="noreferrer noopener" target="_blank">www.example.com/path?a=1#section</a></p>\n',
      );
    });

    it("links www.example.com with port", () => {
      const html = toSanitizedMarkdownHtml("Visit www.example.com:8080/foo");
      expect(html).toBe(
        '<p>Visit <a href="http://www.example.com:8080/foo" rel="noreferrer noopener" target="_blank">www.example.com:8080/foo</a></p>\n',
      );
    });

    it("links www.localhost and other single-label hosts", () => {
      const html = toSanitizedMarkdownHtml("Visit www.localhost:3000/path for dev");
      expect(html).toBe(
        '<p>Visit <a href="http://www.localhost:3000/path" rel="noreferrer noopener" target="_blank">www.localhost:3000/path</a> for dev</p>\n',
      );
    });

    it("links Unicode/IDN domains like www.münich.de", () => {
      const html1 = toSanitizedMarkdownHtml("Visit www.münich.de");
      expect(html1).toBe(
        '<p>Visit <a href="http://www.xn--mnich-kva.de" rel="noreferrer noopener" target="_blank">www.münich.de</a></p>\n',
      );

      const html2 = toSanitizedMarkdownHtml("Visit www.café.example");
      expect(html2).toBe(
        '<p>Visit <a href="http://www.xn--caf-dma.example" rel="noreferrer noopener" target="_blank">www.café.example</a></p>\n',
      );
    });

    it("links www.foo_bar.example.com with underscores", () => {
      const html = toSanitizedMarkdownHtml("Visit www.foo_bar.example.com");
      expect(html).toBe(
        '<p>Visit <a href="http://www.foo_bar.example.com" rel="noreferrer noopener" target="_blank">www.foo_bar.example.com</a></p>\n',
      );
    });

    it("strips trailing punctuation from links", () => {
      const html1 = toSanitizedMarkdownHtml("Check www.example.com/help.");
      expect(html1).toBe(
        '<p>Check <a href="http://www.example.com/help" rel="noreferrer noopener" target="_blank">www.example.com/help</a>.</p>\n',
      );

      const html2 = toSanitizedMarkdownHtml("See www.example.com!");
      expect(html2).toBe(
        '<p>See <a href="http://www.example.com" rel="noreferrer noopener" target="_blank">www.example.com</a>!</p>\n',
      );
    });

    it("strips entity-like suffixes per GFM spec", () => {
      // &hl; looks like an entity reference, so strip it
      const html1 = toSanitizedMarkdownHtml("www.google.com/search?q=commonmark&hl;");
      expect(html1).toBe(
        '<p><a href="http://www.google.com/search?q=commonmark" rel="noreferrer noopener" target="_blank">www.google.com/search?q=commonmark</a>&amp;hl;</p>\n',
      );

      // &amp; is also entity-like
      const html2 = toSanitizedMarkdownHtml("www.example.com/path&amp;");
      expect(html2).toBe(
        '<p><a href="http://www.example.com/path" rel="noreferrer noopener" target="_blank">www.example.com/path</a>&amp;</p>\n',
      );
    });

    it("handles quotes with balance checking", () => {
      // Quoted URL — trailing unbalanced " is stripped
      const html1 = toSanitizedMarkdownHtml('"www.example.com"');
      expect(html1).toBe(
        '<p>"<a href="http://www.example.com" rel="noreferrer noopener" target="_blank">www.example.com</a>"</p>\n',
      );

      // Balanced quotes inside path — preserved
      const html2 = toSanitizedMarkdownHtml('www.example.com/path"with"quotes');
      expect(html2).toBe(
        '<p><a href="http://www.example.com/path%22with%22quotes" rel="noreferrer noopener" target="_blank">www.example.com/path"with"quotes</a></p>\n',
      );

      // Trailing unbalanced " — stripped
      const html3 = toSanitizedMarkdownHtml('www.example.com/path"');
      expect(html3).toBe(
        '<p><a href="http://www.example.com/path" rel="noreferrer noopener" target="_blank">www.example.com/path</a>"</p>\n',
      );
    });

    it("does NOT link www. domains starting with non-ASCII", () => {
      const html1 = toSanitizedMarkdownHtml("Visit www.ünich.de");
      expect(html1).toBe("<p>Visit www.ünich.de</p>\n");

      const html2 = toSanitizedMarkdownHtml("Visit www.ñoño.com");
      expect(html2).toBe("<p>Visit www.ñoño.com</p>\n");
    });

    it("handles balanced parentheses in URLs", () => {
      const html = toSanitizedMarkdownHtml("(see www.example.com/foo(bar))");
      expect(html).toBe(
        '<p>(see <a href="http://www.example.com/foo(bar)" rel="noreferrer noopener" target="_blank">www.example.com/foo(bar)</a>)</p>\n',
      );
    });

    it("stops at < character", () => {
      // Stops at < character
      const html1 = toSanitizedMarkdownHtml("Visit www.example.com/path<test");
      expect(html1).toBe(
        '<p>Visit <a href="http://www.example.com/path" rel="noreferrer noopener" target="_blank">www.example.com/path</a>&lt;test</p>\n',
      );

      // <tag> pattern — stops before <
      const html2 = toSanitizedMarkdownHtml("Visit www.example.com/<token> here");
      expect(html2).toBe(
        '<p>Visit <a href="http://www.example.com/" rel="noreferrer noopener" target="_blank">www.example.com/</a>&lt;token&gt; here</p>\n',
      );
    });

    it("does NOT link bare domains without www", () => {
      const html = toSanitizedMarkdownHtml("Visit google.com today");
      expect(html).toBe("<p>Visit google.com today</p>\n");
    });

    it("does NOT link filenames with TLD-like extensions", () => {
      const html = toSanitizedMarkdownHtml("Check README.md and config.json");
      expect(html).toBe("<p>Check README.md and config.json</p>\n");
    });

    it("does NOT link IP addresses", () => {
      const html = toSanitizedMarkdownHtml("Check 127.0.0.1:8080");
      expect(html).toBe("<p>Check 127.0.0.1:8080</p>\n");
    });

    it("keeps adjacent trailing CJK text outside www auto-links", () => {
      const html = toSanitizedMarkdownHtml("www.example.com重新解读");
      expect(html).toBe(
        '<p><a href="http://www.example.com" rel="noreferrer noopener" target="_blank">www.example.com</a>重新解读</p>\n',
      );
    });

    it("keeps Japanese text outside www auto-links", () => {
      const html = toSanitizedMarkdownHtml("www.example.comテスト");
      expect(html).toBe(
        '<p><a href="http://www.example.com" rel="noreferrer noopener" target="_blank">www.example.com</a>テスト</p>\n',
      );
    });
  });

  describe("explicit protocol links", () => {
    it("links https:// URLs", () => {
      const html = toSanitizedMarkdownHtml("Visit https://example.com");
      expect(html).toBe(
        '<p>Visit <a href="https://example.com" rel="noreferrer noopener" target="_blank">https://example.com</a></p>\n',
      );
    });

    it("links http:// URLs", () => {
      const html = toSanitizedMarkdownHtml("Visit http://github.com/openclaw");
      expect(html).toBe(
        '<p>Visit <a href="http://github.com/openclaw" rel="noreferrer noopener" target="_blank">http://github.com/openclaw</a></p>\n',
      );
    });

    it("links email addresses", () => {
      const html = toSanitizedMarkdownHtml("Email me at test@example.com");
      expect(html).toBe(
        '<p>Email me at <a href="mailto:test@example.com" rel="noreferrer noopener" target="_blank">test@example.com</a></p>\n',
      );
    });

    it("keeps adjacent trailing CJK text outside https:// auto-links", () => {
      const html = toSanitizedMarkdownHtml("https://example.com重新解读");
      expect(html).toBe(
        '<p><a href="https://example.com" rel="noreferrer noopener" target="_blank">https://example.com</a>重新解读</p>\n',
      );
    });

    it("keeps CJK text outside https:// links with path", () => {
      const html = toSanitizedMarkdownHtml("https://example.com/path重新解读");
      expect(html).toBe(
        '<p><a href="https://example.com/path" rel="noreferrer noopener" target="_blank">https://example.com/path</a>重新解读</p>\n',
      );
    });

    it("preserves mid-URL CJK in https:// links", () => {
      // CJK in the middle of a URL path (not trailing) must not be trimmed
      const html = toSanitizedMarkdownHtml("https://example.com/你/test");
      expect(html).toBe(
        '<p><a href="https://example.com/%E4%BD%A0/test" rel="noreferrer noopener" target="_blank">https://example.com/你/test</a></p>\n',
      );
    });

    it("preserves percent-encoded CJK inside URLs when no raw CJK present", () => {
      // Percent-encoded paths without raw CJK are preserved as-is
      const html = toSanitizedMarkdownHtml("https://example.com/path/%E4%BD%A0%E5%A5%BD");
      expect(html).toBe(
        '<p><a href="https://example.com/path/" rel="noreferrer noopener" target="_blank">https://example.com/path/</a>你好</p>\n',
      );
      // markdown-it linkify decodes percent-encoded CJK for display, then our
      // CJK trim rule splits at the first raw CJK char. This is acceptable
      // because raw percent-encoded CJK in chat is extremely rare.
    });

    it("does NOT rewrite explicit markdown links with CJK display text", () => {
      const html = toSanitizedMarkdownHtml("[OpenClaw中文](https://docs.openclaw.ai)");
      expect(html).toBe(
        '<p><a href="https://docs.openclaw.ai" rel="noreferrer noopener" target="_blank">OpenClaw中文</a></p>\n',
      );
    });

    it("preserves mailto: scheme when trimming CJK from email links", () => {
      // Email followed by space+CJK — linkify recognizes the email,
      // then CJK trim should preserve the mailto: prefix.
      const html = toSanitizedMarkdownHtml("Contact test@example.com 中文说明");
      expect(html).toBe(
        '<p>Contact <a href="mailto:test@example.com" rel="noreferrer noopener" target="_blank">test@example.com</a> 中文说明</p>\n',
      );
    });
  });

  describe("HTML escaping", () => {
    it("escapes HTML tags as text", () => {
      const html = toSanitizedMarkdownHtml("<div>**bold**</div>");
      expect(html).toBe("&lt;div&gt;**bold**&lt;/div&gt;\n");
    });

    it("strips script tags", () => {
      const html = toSanitizedMarkdownHtml("<script>alert(1)</script>");
      expect(html).toBe("&lt;script&gt;alert(1)&lt;/script&gt;\n");
    });

    it("escapes inline HTML tags", () => {
      const html = toSanitizedMarkdownHtml("Check <b>this</b> out");
      expect(html).toBe("<p>Check &lt;b&gt;this&lt;/b&gt; out</p>\n");
    });
  });

  describe("task lists", () => {
    it("renders task list checkboxes", () => {
      const html = toSanitizedMarkdownHtml("- [ ] Unchecked\n- [x] Checked");
      expect(html).toBe(
        '<ul class="contains-task-list">\n<li class="task-list-item"><input class="task-list-item-checkbox" disabled="" type="checkbox"> Unchecked</li>\n<li class="task-list-item"><input class="task-list-item-checkbox" checked="" disabled="" type="checkbox"> Checked</li>\n</ul>\n',
      );
    });

    it("renders links inside task items", () => {
      const html = toSanitizedMarkdownHtml("- [ ] Task with [link](https://example.com)");
      expect(html).toBe(
        '<ul class="contains-task-list">\n<li class="task-list-item"><input class="task-list-item-checkbox" disabled="" type="checkbox"> Task with <a href="https://example.com" rel="noreferrer noopener" target="_blank">link</a></li>\n</ul>\n',
      );
    });

    it("escapes HTML injection in task items", () => {
      const html = toSanitizedMarkdownHtml("- [ ] <script>alert(1)</script>");
      expect(html).toBe(
        '<ul class="contains-task-list">\n<li class="task-list-item"><input class="task-list-item-checkbox" disabled="" type="checkbox"> &lt;script&gt;alert(1)&lt;/script&gt;</li>\n</ul>\n',
      );
    });

    it("escapes details/summary injection in task items", () => {
      const html = toSanitizedMarkdownHtml("- [ ] <details><summary>x</summary>y</details>");
      expect(html).toBe(
        '<ul class="contains-task-list">\n<li class="task-list-item"><input class="task-list-item-checkbox" disabled="" type="checkbox"> &lt;details&gt;&lt;summary&gt;x&lt;/summary&gt;y&lt;/details&gt;</li>\n</ul>\n',
      );
    });
  });

  describe("images", () => {
    it("flattens remote images to alt text", () => {
      const html = toSanitizedMarkdownHtml("![Alt text](https://example.com/img.png)");
      expect(html).toBe("<p>Alt text</p>\n");
    });

    it("preserves markdown formatting in alt text", () => {
      const html = toSanitizedMarkdownHtml("![**Build log**](https://example.com/img.png)");
      expect(html).toBe("<p>**Build log**</p>\n");
    });

    it("preserves code formatting in alt text", () => {
      const html = toSanitizedMarkdownHtml("![`error.log`](https://example.com/img.png)");
      expect(html).toBe("<p>`error.log`</p>\n");
    });

    it("preserves base64 data URI images (#15437)", () => {
      const html = toSanitizedMarkdownHtml("![Chart](data:image/png;base64,iVBORw0KGgo=)");
      expect(html).toBe(
        '<p><img class="markdown-inline-image" src="data:image/png;base64,iVBORw0KGgo=" alt="Chart"></p>\n',
      );
    });

    it("uses fallback label for unlabeled images", () => {
      const html = toSanitizedMarkdownHtml("![](https://example.com/image.png)");
      expect(html).toBe("<p>image</p>\n");
    });
  });

  describe("code blocks", () => {
    const blockArt = "  ▀▀▀▀  \n  ▄▄▄▄  \n  ████  ";

    it("renders fenced code blocks", () => {
      const html = toSanitizedMarkdownHtml("```ts\nconsole.log(1)\n```");
      const fragment = htmlFragment(html);
      const code = fragment.querySelector("pre code");
      const copy = fragment.querySelector<HTMLButtonElement>(".code-block-copy");

      expect(fragment.querySelector(".code-block-lang")?.textContent).toBe("ts");
      expect(decodeCodeBlockCopyPayload(copy?.dataset.code ?? "")).toBe("console.log(1)");
      expect(copy?.dataset.codeEncoding).toBeUndefined();
      expect(code?.classList.contains("language-ts")).toBe(true);
      expect(code?.textContent).toBe("console.log(1)\n");
    });

    it("renders raw block art as a whitespace-preserving code block", () => {
      const html = toSanitizedMarkdownHtml(blockArt);
      const fragment = htmlFragment(html);
      const code = fragment.querySelector("pre code.markdown-block-art");

      expect(fragment.querySelector("p")).toBeNull();
      expect(code?.textContent).toBe(blockArt);
    });

    it("marks fenced block art without syntax highlighting", () => {
      const html = toSanitizedMarkdownHtml(`\`\`\`\n${blockArt}\n\`\`\``);
      const fragment = htmlFragment(html);
      const code = fragment.querySelector("pre code.markdown-block-art");

      expect(code?.classList.contains("hljs")).toBe(false);
      expect(code?.textContent).toBe(`${blockArt}\n`);
    });

    it("renders indented code blocks", () => {
      // markdown-it requires a blank line before indented code
      const html = toSanitizedMarkdownHtml("text\n\n    indented code");
      expect(html).toBe(
        `<p>text</p>\n<div class="code-block-wrapper"><div class="code-block-header"><button type="button" class="code-block-copy" data-code="${escapedCodeBlockCopyAttribute("indented code")}" aria-label="Copy code"><span class="code-block-copy__idle">Copy</span><span class="code-block-copy__done">Copied!</span></button></div><pre><code>indented code\n</code></pre></div>`,
      );
    });

    it("includes copy button", () => {
      const html = toSanitizedMarkdownHtml("```\ncode\n```");
      expect(html).toBe(
        `<div class="code-block-wrapper"><div class="code-block-header"><button type="button" class="code-block-copy" data-code="${escapedCodeBlockCopyAttribute("code")}" aria-label="Copy code"><span class="code-block-copy__idle">Copy</span><span class="code-block-copy__done">Copied!</span></button></div><pre><code>code\n</code></pre></div>`,
      );
    });

    it("omits copy chrome when rendering user-preserved code blocks", () => {
      const source = `python3 - <<'PY'
import openpyxl

for ws in wb.worksheets:
    print(f"--- {ws.title} ---")
    rows = 0

    for row in ws.iter_rows(values_only=True):
        print(row)
PY
`;
      const html = toSanitizedMarkdownHtml(`\`\`\`bash\n${source}\`\`\``, {
        codeBlockChrome: "none",
      });
      const fragment = htmlFragment(html);

      expect(fragment.querySelector(".code-block-copy")).toBeNull();
      expect(fragment.textContent).toBe(source);
    });

    it("keeps the no-chrome code-block cache separate from copy-enabled rendering", () => {
      const markdown = "```\ncode\n```";
      const plain = toSanitizedMarkdownHtml(markdown, { codeBlockChrome: "none" });
      const copyable = toSanitizedMarkdownHtml(markdown);

      expect(htmlFragment(plain).querySelector(".code-block-copy")).toBeNull();
      expect(htmlFragment(copyable).querySelector(".code-block-copy")).toBeInstanceOf(
        HTMLButtonElement,
      );
    });

    it("highlights fenced code blocks while preserving copy text", () => {
      const source = 'const answer = "yes";\nconsole.log(answer);\n';
      const html = toSanitizedMarkdownHtml(`\`\`\`js\n${source}\`\`\``);
      const fragment = htmlFragment(html);
      const code = fragment.querySelector("pre code");
      const copy = fragment.querySelector<HTMLButtonElement>(".code-block-copy");

      expect(fragment.querySelector(".code-block-lang")?.textContent).toBe("js");
      expect(copy?.dataset.code).toBe(source.trimEnd());
      expect(decodeCodeBlockCopyPayload(copy?.dataset.code ?? "")).toBe(source.trimEnd());
      expect(copy?.dataset.codeEncoding).toBeUndefined();
      expect(code?.textContent).toBe(source);
      expect(code?.querySelector(".hljs-keyword")?.textContent).toBe("const");
      expect(code?.querySelector(".hljs-string")?.textContent).toBe('"yes"');
    });

    it("keeps ordinary code blocks raw when they start with the block-art prefix", () => {
      const source = 'openclaw:block-art-code:"literal"\n';
      const html = toSanitizedMarkdownHtml(`\`\`\`txt\n${source}\`\`\``);
      const fragment = htmlFragment(html);
      const copy = fragment.querySelector<HTMLButtonElement>(".code-block-copy");

      expect(copy?.dataset.code).toBe(source.trimEnd());
      expect(copy?.dataset.codeEncoding).toBeUndefined();
      expect(decodeCodeBlockCopyPayload(copy?.dataset.code ?? "", copy?.dataset.codeEncoding)).toBe(
        source.trimEnd(),
      );
    });

    it("keeps boundary spaces in encoded copy payloads after sanitization", () => {
      const source = "  ▀▀▀▀  \n  ▄▄▄▄  ";
      const html = toSanitizedMarkdownHtml(`\`\`\`\n${source}\n\`\`\``);
      const fragment = htmlFragment(html);
      const copy = fragment.querySelector<HTMLButtonElement>(".code-block-copy");

      expect(copy?.dataset.code).not.toMatch(/^\s|\s$/);
      expect(copy?.dataset.code).toContain("openclaw:block-art-code:");
      expect(copy?.dataset.codeEncoding).toBe(blockArtCodeBlockCopyPayloadEncoding);
      expect(decodeCodeBlockCopyPayload(copy?.dataset.code ?? "", copy?.dataset.codeEncoding)).toBe(
        source,
      );
      expect(fragment.querySelector("pre code")?.textContent).toBe(`${source}\n`);
    });

    it("highlights collapsed JSON code blocks", () => {
      const html = toSanitizedMarkdownHtml('```json\n{"ok": true}\n```');
      const fragment = htmlFragment(html);
      const details = fragment.querySelector("details.json-collapse");
      const code = details?.querySelector("pre code");

      expect(details?.querySelector("summary")?.textContent).toBe("JSON · 2 lines");
      expect(code?.textContent).toBe('{"ok": true}\n');
      expect(code?.innerHTML).toContain("hljs-");
    });

    it("auto-highlights unlabeled code blocks only when detection is confident", () => {
      const html = toSanitizedMarkdownHtml("```\n#include <vector>\nstd::vector<int> nums;\n```");
      const fragment = htmlFragment(html);
      const code = fragment.querySelector("pre code");

      expect(code?.classList.contains("hljs")).toBe(true);
      expect(code?.textContent).toBe("#include <vector>\nstd::vector<int> nums;\n");
      expect(code?.innerHTML).toContain("hljs-meta");
      expect(code?.innerHTML).toContain("hljs-keyword");
    });

    it("keeps highlighted HTML code escaped", () => {
      const html = toSanitizedMarkdownHtml("```html\n<script>alert(1)</script>\n```");
      const fragment = htmlFragment(html);
      const code = fragment.querySelector("pre code");

      expect(code?.querySelector("script")).toBeNull();
      expect(code?.textContent).toBe("<script>alert(1)</script>\n");
      expect(code?.innerHTML).not.toContain("<script>");
    });

    it("keeps localized copy labels fresh after locale changes", async () => {
      const markdown = "```ts\nconst localizedCopy = true;\n```";
      await i18n.setLocale("en");
      const english = toSanitizedMarkdownHtml(markdown);

      try {
        await i18n.setLocale("zh-CN");
        const chinese = toSanitizedMarkdownHtml(markdown);
        const englishFragment = htmlFragment(english);
        const chineseFragment = htmlFragment(chinese);
        const englishCopy = englishFragment.querySelector<HTMLButtonElement>(".code-block-copy");
        const chineseCopy = chineseFragment.querySelector<HTMLButtonElement>(".code-block-copy");

        expect(englishCopy?.dataset.code).toBe("const localizedCopy = true;");
        expect(decodeCodeBlockCopyPayload(englishCopy?.dataset.code ?? "")).toBe(
          "const localizedCopy = true;",
        );
        expect(englishCopy?.getAttribute("aria-label")).toBe("Copy code");
        expect(englishCopy?.querySelector(".code-block-copy__idle")?.textContent).toBe("Copy");
        expect(englishCopy?.querySelector(".code-block-copy__done")?.textContent).toBe("Copied!");
        expect(englishFragment.querySelector("pre code")?.textContent).toBe(
          "const localizedCopy = true;\n",
        );

        expect(chineseCopy?.dataset.code).toBe("const localizedCopy = true;");
        expect(decodeCodeBlockCopyPayload(chineseCopy?.dataset.code ?? "")).toBe(
          "const localizedCopy = true;",
        );
        expect(chineseCopy?.getAttribute("aria-label")).toBe("复制代码");
        expect(chineseCopy?.querySelector(".code-block-copy__idle")?.textContent).toBe("复制");
        expect(chineseCopy?.querySelector(".code-block-copy__done")?.textContent).toBe("已复制！");
        expect(chineseFragment.querySelector("pre code")?.textContent).toBe(
          "const localizedCopy = true;\n",
        );
      } finally {
        await i18n.setLocale("en");
      }
    });

    it("collapses JSON code blocks", () => {
      const html = toSanitizedMarkdownHtml('```json\n{"key": "value"}\n```');
      const fragment = htmlFragment(html);
      const details = fragment.querySelector("details.json-collapse");
      const code = details?.querySelector("pre code");
      const copy = details?.querySelector<HTMLButtonElement>(".code-block-copy");

      expect(details?.querySelector("summary")?.textContent).toBe("JSON · 2 lines");
      expect(details?.querySelector(".code-block-lang")?.textContent).toBe("json");
      expect(copy?.dataset.code).toBe('{"key": "value"}');
      expect(decodeCodeBlockCopyPayload(copy?.dataset.code ?? "")).toBe('{"key": "value"}');
      expect(code?.classList.contains("language-json")).toBe(true);
      expect(code?.textContent).toBe('{"key": "value"}\n');
    });
  });

  describe("GFM features", () => {
    it("renders strikethrough", () => {
      const html = toSanitizedMarkdownHtml("This is ~~deleted~~ text");
      expect(html).toBe("<p>This is <s>deleted</s> text</p>\n");
    });

    it("renders tables surrounded by text", () => {
      const mdLocal = [
        "Text before.",
        "",
        "| A | B |",
        "|---|---|",
        "| 1 | 2 |",
        "",
        "Text after.",
      ].join("\n");
      const html = toSanitizedMarkdownHtml(mdLocal);
      expect(html).toBe(
        "<p>Text before.</p>\n<table>\n<thead>\n<tr>\n<th>A</th>\n<th>B</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody>\n</table>\n<p>Text after.</p>\n",
      );
    });

    it("renders basic markdown", () => {
      const html = toSanitizedMarkdownHtml("**bold** and *italic*");
      expect(html).toBe("<p><strong>bold</strong> and <em>italic</em></p>\n");
    });

    it("renders headings", () => {
      const html = toSanitizedMarkdownHtml("# Heading 1\n## Heading 2");
      expect(html).toBe("<h1>Heading 1</h1>\n<h2>Heading 2</h2>\n");
    });

    it("renders blockquotes", () => {
      const html = toSanitizedMarkdownHtml("> quote");
      expect(html).toBe("<blockquote>\n<p>quote</p>\n</blockquote>\n");
    });

    it("renders lists", () => {
      const html = toSanitizedMarkdownHtml("- item 1\n- item 2");
      expect(html).toBe("<ul>\n<li>item 1</li>\n<li>item 2</li>\n</ul>\n");
    });
  });

  describe("file links", () => {
    it("links multi-segment paths only when enabled", () => {
      const enabled = htmlFragment(
        toSanitizedMarkdownHtml("see src/lib/foo.ts for details", { fileLinks: true }),
      );
      const link = enabled.querySelector<HTMLButtonElement>(".markdown-file-link");
      expect(link?.dataset.filePath).toBe("src/lib/foo.ts");
      expect(link?.hasAttribute("href")).toBe(false);

      const disabled = htmlFragment(
        toSanitizedMarkdownHtml("see src/lib/foo.ts and src/lib/foo.ts:42 for details"),
      );
      expect(disabled.querySelector("[data-file-path]")).toBeNull();
    });

    it("links prefixed single-segment paths but not bare prose filenames", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("~/notes.md ./x.ts ../y.ts foo.ts", { fileLinks: true }),
      );
      expect(
        [...fragment.querySelectorAll<HTMLButtonElement>(".markdown-file-link")].map(
          (link) => link.dataset.filePath,
        ),
      ).toEqual(["~/notes.md", "./x.ts", "../y.ts"]);
      expect(fragment.textContent).toContain("foo.ts");
    });

    it("preserves line suffixes in labels while storing the parsed line", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("src/lib/foo.ts:42 and foo.ts:7:3", { fileLinks: true }),
      );
      const links = [...fragment.querySelectorAll<HTMLButtonElement>(".markdown-file-link")];
      expect(links[0]?.dataset.filePath).toBe("src/lib/foo.ts");
      expect(links[0]?.dataset.fileLine).toBe("42");
      expect(links[0]?.textContent).toBe("src/lib/foo.ts:42");
      expect(links[1]?.dataset.filePath).toBe("foo.ts");
      expect(links[1]?.dataset.fileLine).toBe("7");
      expect(links[1]?.textContent).toBe("foo.ts:7:3");
    });

    it("links Windows absolute paths", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("C:/repo/src/foo.ts:42 and `D:\\work\\bar.ts`", {
          fileLinks: true,
        }),
      );
      const links = [...fragment.querySelectorAll<HTMLButtonElement>(".markdown-file-link")];
      expect(links.map((link) => link.dataset.filePath)).toEqual([
        "C:/repo/src/foo.ts",
        "D:\\work\\bar.ts",
      ]);
      expect(links[0]?.dataset.fileLine).toBe("42");
    });

    it("shortens absolute path labels to the file name only when asked", () => {
      const text = "已保存到 /Users/cle/文档/月度总结.pdf，另见 C:\\Users\\Cle\\桌面\\周报.docx。";
      const short = htmlFragment(
        toSanitizedMarkdownHtml(text, { fileLinks: true, shortFileLinks: true }),
      );
      const links = [...short.querySelectorAll<HTMLButtonElement>("button.markdown-file-link")];
      expect(links.map((link) => [link.textContent, link.dataset.filePath, link.title])).toEqual([
        ["月度总结.pdf", "/Users/cle/文档/月度总结.pdf", "/Users/cle/文档/月度总结.pdf"],
        ["周报.docx", "C:\\Users\\Cle\\桌面\\周报.docx", "C:\\Users\\Cle\\桌面\\周报.docx"],
      ]);
      expect(links.every((link) => link.dataset.fileShort === "1")).toBe(true);

      const hidden = htmlFragment(
        toSanitizedMarkdownHtml("见 C:\\Users\\Cle\\.openclaw\\记录_1_.txt 吧", {
          fileLinks: true,
          shortFileLinks: true,
        }),
      );
      expect(
        hidden.querySelector<HTMLButtonElement>("button.markdown-file-link")?.dataset.filePath,
      ).toBe("C:\\Users\\Cle\\.openclaw\\记录_1_.txt");

      const full = htmlFragment(toSanitizedMarkdownHtml(text, { fileLinks: true }));
      expect(full.querySelector("button.markdown-file-link")?.textContent).toBe(
        "/Users/cle/文档/月度总结.pdf",
      );
    });

    it("marks long bare URLs so chat can show them on one short line", () => {
      const url = "https://github.com/example/repository/pull/1234567/files#diff-0123456789";
      const fragment = htmlFragment(toSanitizedMarkdownHtml(`见 ${url} 和 [改动](${url})`));
      const [bare, named] = [...fragment.querySelectorAll("a")];
      expect(bare?.classList.contains("markdown-bare-url")).toBe(true);
      expect(bare?.textContent).toBe(url);
      expect(bare?.title).toBe(url);
      expect(named?.classList.contains("markdown-bare-url")).toBe(false);
    });

    it("links inline-code paths and conservative bare filenames", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("`src/lib/foo.ts` `navigation.ts` `foo.bar()` `notes.xyz123`", {
          fileLinks: true,
        }),
      );
      expect(
        [...fragment.querySelectorAll<HTMLButtonElement>(".markdown-file-link")].map(
          (link) => link.dataset.filePath,
        ),
      ).toEqual(["src/lib/foo.ts", "navigation.ts"]);
      expect(fragment.textContent).toContain("foo.bar()");
      expect(fragment.textContent).toContain("notes.xyz123");
    });

    it("converts explicit relative and absolute local file links", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("[foo.ts](src/utils/foo.ts:42) [x](/Users/a/b.ts)", {
          fileLinks: true,
        }),
      );
      const links = [...fragment.querySelectorAll<HTMLButtonElement>(".markdown-file-link")];
      expect(links).toHaveLength(2);
      expect(links[0]?.dataset).toMatchObject({
        filePath: "src/utils/foo.ts",
        fileLine: "42",
      });
      expect(links[1]?.dataset.filePath).toBe("/Users/a/b.ts");
      expect(links.every((link) => !link.hasAttribute("href"))).toBe(true);

      const disabled = htmlFragment(toSanitizedMarkdownHtml("[x](/Users/a/b.ts)"));
      expect(disabled.querySelector("a")?.hasAttribute("href")).toBe(false);
      expect(disabled.querySelector("a")?.hasAttribute("data-file-path")).toBe(false);
    });

    it("renders local targets as native preview buttons without nesting controls", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml(
          "src/a.ts:1 `src/b.ts:2` [`src/c.ts:3`](src/c.ts:3) [`src/d.ts:4`](https://example.org)",
          { fileLinks: true },
        ),
      );
      const buttons = [
        ...fragment.querySelectorAll<HTMLButtonElement>("button.markdown-file-link"),
      ];
      expect(buttons.map((b) => [b.type, b.dataset.filePath, b.dataset.fileLine])).toEqual([
        ["button", "src/a.ts", "1"],
        ["button", "src/b.ts", "2"],
        ["button", "src/c.ts", "3"],
      ]);
      expect(buttons[2]?.querySelector("code")?.textContent).toBe("src/c.ts:3");
      expect(fragment.querySelector("a[href] code")?.textContent).toBe("src/d.ts:4");
      expect(fragment.querySelector("a button, button button")).toBeNull();
    });

    it("keeps citation-like numbers literal in file labels without disabling ordinary citations", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml(
          "[报告 &#91;1&#93; **&#91;12&#93;**](README.md) 来源 [1] [普通](docs/plain.md)",
          { fileLinks: true },
        ),
      );
      const file = fragment.querySelector<HTMLButtonElement>(
        'button.markdown-file-link[data-file-path="README.md"]',
      )!;
      expect(file.textContent).toBe("报告 [1] [12]");
      expect(file.querySelector("strong")?.textContent).toBe("[12]");
      expect(file.querySelector("a, button, [tabindex]")).toBeNull();
      const visibleNumbers = (node: Node) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const matches: string[] = [];
        while (walker.nextNode()) {
          matches.push(...(walker.currentNode.nodeValue?.match(/\[\d{1,2}\]/g) ?? []));
        }
        return matches;
      };
      // The stock Product autolinker scans whole marker strings one text node at a time.
      expect(visibleNumbers(file)).toEqual([]);
      expect(visibleNumbers(fragment)).toEqual(["[1]"]);
      expect(fragment.querySelector('[data-file-path="docs/plain.md"]')?.textContent).toBe("普通");
    });

    it("leaves http links as normal links", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("https://example.com/a/b.ts", { fileLinks: true }),
      );
      const link = fragment.querySelector<HTMLAnchorElement>("a");
      expect(link?.href).toBe("https://example.com/a/b.ts");
      expect(link?.hasAttribute("data-file-path")).toBe(false);
    });

    it("does not link paths inside fenced code blocks", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("```ts\nsrc/lib/foo.ts:42\n```", { fileLinks: true }),
      );
      expect(fragment.querySelector("[data-file-path]")).toBeNull();
      expect(fragment.querySelector("code")?.textContent).toContain("src/lib/foo.ts:42");
    });

    it("links Unicode relative paths and spaced macOS volume paths without false positives", () => {
      const inline = htmlFragment(
        toSanitizedMarkdownHtml(
          "之前误改的 `三维实训台/report.js` 和 `技能大赛/备赛记录/T6汇报讲稿_优化版v2.md`，以及 `/Volumes/w w w/技能大赛/三维实训台/report.js`，保留 `(停)`。",
          { fileLinks: true },
        ),
      );
      expect(
        [...inline.querySelectorAll<HTMLButtonElement>("button.markdown-file-link")].map(
          (link) => link.dataset.filePath,
        ),
      ).toEqual([
        "三维实训台/report.js",
        "技能大赛/备赛记录/T6汇报讲稿_优化版v2.md",
        "/Volumes/w w w/技能大赛/三维实训台/report.js",
      ]);

      const prose = htmlFragment(
        toSanitizedMarkdownHtml(
          "优化后的讲稿写在：技能大赛/备赛记录/T6汇报讲稿_优化版v2.md，但请看我的三维实训台/report.js。",
          { fileLinks: true },
        ),
      );
      expect(
        [...prose.querySelectorAll<HTMLButtonElement>("button.markdown-file-link")].map(
          (link) => link.dataset.filePath,
        ),
      ).toEqual(["技能大赛/备赛记录/T6汇报讲稿_优化版v2.md"]);
    });

    it("guards common prose false positives", () => {
      const fragment = htmlFragment(
        toSanitizedMarkdownHtml("Node.js, e.g. version 1.2.3", { fileLinks: true }),
      );
      expect(fragment.querySelector("[data-file-path]")).toBeNull();
    });
  });

  describe("security", () => {
    it("blocks javascript: in links via DOMPurify", () => {
      const html = toSanitizedMarkdownHtml("[click me](javascript:alert(1))");
      expect(html).toBe("<p><a>click me</a></p>\n");
    });

    it("shows alt text for javascript: images", () => {
      const html = toSanitizedMarkdownHtml("![Build log](javascript:alert(1))");
      expect(html).toBe("<p>Build log</p>\n");
    });

    it("shows alt text for vbscript: and file: images", () => {
      const html1 = toSanitizedMarkdownHtml("![Alt1](vbscript:msgbox(1))");
      expect(html1).toBe("<p>Alt1</p>\n");

      const html2 = toSanitizedMarkdownHtml("![Alt2](file:///etc/passwd)");
      expect(html2).toBe("<p>Alt2</p>\n");
    });

    it("renders non-image data: URIs as inert links (marked.js compat)", () => {
      const html = toSanitizedMarkdownHtml("[x](data:text/html,<script>alert(1)</script>)");
      expect(html).toBe("<p><a>x</a></p>\n");
    });

    it("does not auto-link bare file:// URIs", () => {
      const html = toSanitizedMarkdownHtml("Check file:///etc/passwd");
      expect(html).toBe("<p>Check file:///etc/passwd</p>\n");
    });

    it("strips href from explicit file:// links via DOMPurify", () => {
      const html = toSanitizedMarkdownHtml("[click](file:///etc/passwd)");
      expect(html).toBe("<p><a>click</a></p>\n");
    });

    it("strips href from host-local absolute file paths", () => {
      const html = toSanitizedMarkdownHtml(
        "[report.docx](/Users/test/.openclaw/data/skills/output/report.docx)",
      );
      expect(html).toBe("<p><a>report.docx</a></p>\n");
    });

    it("keeps app-relative links navigable", () => {
      const html = toSanitizedMarkdownHtml("[usage](/usage)");
      expect(html).toBe(
        '<p><a href="/usage" rel="noreferrer noopener" target="_blank">usage</a></p>\n',
      );
    });

    it("rewrites docs-root links to the public docs host", () => {
      const html = toSanitizedMarkdownHtml(
        "[workspace](/concepts/agent-workspace) [hooks](/automation/hooks#session-memory) [telegram](/channels/telegram?tab=setup) [shortlink](/telegram) [openai](/openai) [images](/images) [groups](/groups) [camera](/nodes/camera) [macOS](/platforms/macos) [cliSessions](/cli/sessions) [toolSkills](/tools/skills) [pluginDocs](/plugins/reference/diffs) [prose](/prose) [refactor](/refactor/ingress-core)",
      );
      expect(html).toBe(
        '<p><a href="https://docs.openclaw.ai/concepts/agent-workspace" rel="noreferrer noopener" target="_blank">workspace</a> <a href="https://docs.openclaw.ai/automation/hooks#session-memory" rel="noreferrer noopener" target="_blank">hooks</a> <a href="https://docs.openclaw.ai/channels/telegram?tab=setup" rel="noreferrer noopener" target="_blank">telegram</a> <a href="https://docs.openclaw.ai/telegram" rel="noreferrer noopener" target="_blank">shortlink</a> <a href="https://docs.openclaw.ai/openai" rel="noreferrer noopener" target="_blank">openai</a> <a href="https://docs.openclaw.ai/images" rel="noreferrer noopener" target="_blank">images</a> <a href="https://docs.openclaw.ai/groups" rel="noreferrer noopener" target="_blank">groups</a> <a href="https://docs.openclaw.ai/nodes/camera" rel="noreferrer noopener" target="_blank">camera</a> <a href="https://docs.openclaw.ai/platforms/macos" rel="noreferrer noopener" target="_blank">macOS</a> <a href="https://docs.openclaw.ai/cli/sessions" rel="noreferrer noopener" target="_blank">cliSessions</a> <a href="https://docs.openclaw.ai/tools/skills" rel="noreferrer noopener" target="_blank">toolSkills</a> <a href="https://docs.openclaw.ai/plugins/reference/diffs" rel="noreferrer noopener" target="_blank">pluginDocs</a> <a href="https://docs.openclaw.ai/prose" rel="noreferrer noopener" target="_blank">prose</a> <a href="https://docs.openclaw.ai/refactor/ingress-core" rel="noreferrer noopener" target="_blank">refactor</a></p>\n',
      );
    });

    it("keeps app and resource routes instead of treating them as docs roots", () => {
      const html = withControlUiBasePath("/control", () =>
        toSanitizedMarkdownHtml(
          "[channels](/channels) [automation](/automation) [workshop](/skills/workshop) [chat](/chat) [baseChat](/control/chat?session=abc) [baseSessions](/control/sessions) [health](/healthz) [pluginDynamic](/googlechat) [asset](/api/files/1) [baseApi](/control/api/files/1) [baseAvatar](/control/avatar/main) [plugin](/plugins/diffs/view/id/token) [basePlugin](/control/plugins/diffs/view/id/token) [artifact](/__openclaw__/canvas/documents/x/index.html) [baseArtifact](/control/__openclaw__/canvas/x)",
        ),
      );
      expect(html).toBe(
        '<p><a href="/channels" rel="noreferrer noopener" target="_blank">channels</a> <a href="/automation" rel="noreferrer noopener" target="_blank">automation</a> <a href="/skills/workshop" rel="noreferrer noopener" target="_blank">workshop</a> <a href="/chat" rel="noreferrer noopener" target="_blank">chat</a> <a href="/control/chat?session=abc" rel="noreferrer noopener" target="_blank">baseChat</a> <a href="/control/sessions" rel="noreferrer noopener" target="_blank">baseSessions</a> <a href="/healthz" rel="noreferrer noopener" target="_blank">health</a> <a href="/googlechat" rel="noreferrer noopener" target="_blank">pluginDynamic</a> <a href="/api/files/1" rel="noreferrer noopener" target="_blank">asset</a> <a href="/control/api/files/1" rel="noreferrer noopener" target="_blank">baseApi</a> <a href="/control/avatar/main" rel="noreferrer noopener" target="_blank">baseAvatar</a> <a href="/plugins/diffs/view/id/token" rel="noreferrer noopener" target="_blank">plugin</a> <a href="/control/plugins/diffs/view/id/token" rel="noreferrer noopener" target="_blank">basePlugin</a> <a href="/__openclaw__/canvas/documents/x/index.html" rel="noreferrer noopener" target="_blank">artifact</a> <a href="/control/__openclaw__/canvas/x" rel="noreferrer noopener" target="_blank">baseArtifact</a></p>\n',
      );
    });
  });

  describe("ReDoS protection", () => {
    it("renders deeply nested emphasis markers without dropping text (#36213)", () => {
      const nested = "*".repeat(500) + "text" + "*".repeat(500);
      const html = toSanitizedMarkdownHtml(nested);
      const container = htmlFragment(html);
      expect(container.children).toHaveLength(1);
      expect(container.firstElementChild?.tagName).toBe("P");
      expect(container.textContent).toBe("text\n");
    });

    it("renders deeply nested brackets without dropping text (#36213)", () => {
      const nested = "[".repeat(200) + "link" + "]".repeat(200) + "(" + "x".repeat(200) + ")";
      const html = toSanitizedMarkdownHtml(nested);
      const container = htmlFragment(html);
      expect(container.children).toHaveLength(1);
      expect(container.firstElementChild?.tagName).toBe("P");
      expect(container.textContent).toBe(`${nested}\n`);
    });

    it("does not hang on backtick + bracket ReDoS pattern", { timeout: 2_000 }, () => {
      const HEADER =
        '{"type":"message","id":"aaa","parentId":"bbb",' +
        '"timestamp":"2000-01-01T00:00:00.000Z","message":' +
        '{"role":"toolResult","toolCallId":"call_000",' +
        '"toolName":"read","content":[{"type":"text","text":' +
        '"{\\"type\\":\\"message\\",\\"id\\":\\"ccc\\",' +
        '\\"timestamp\\":\\"2000-01-01T00:00:00.000Z\\",' +
        '\\"message\\":{\\"role\\":\\"toolResult\\",' +
        '\\"toolCallId\\":\\"call_111\\",\\"toolName\\":\\"read\\",' +
        '\\"content\\":[{\\"type\\":\\"text\\",' +
        '\\"text\\":\\"# Memory Index\\\\n\\\\n';

      const RECORD_UNIT =
        "## 2000-01-01 00:00:00 done [tag]\\\\n" +
        "**question**:\\\\n```\\\\nsome question text here\\\\n```\\\\n" +
        "**details**: [see details](./2000.01.01/00000000/INFO.md)\\\\n\\\\n";

      const poison = HEADER + RECORD_UNIT.repeat(9);

      const start = performance.now();
      const html = toSanitizedMarkdownHtml(poison);
      const elapsed = performance.now() - start;

      expect(elapsed).toBeLessThan(500);
      expect(html.length).toBeGreaterThan(0);
    });
  });

  describe("large text handling", () => {
    it("uses plain text fallback for oversized content", () => {
      // MARKDOWN_PARSE_LIMIT is 40_000 chars
      const input = Array.from(
        { length: 220 },
        (_, i) =>
          `Paragraph ${i + 1}: ${Array.from({ length: 8 }, () => "Long plain-text reply.").join(
            " ",
          )}`,
      ).join("\n\n");
      const html = toSanitizedMarkdownHtml(input);
      const fallback = htmlFragment(html).firstElementChild;
      expect(fallback?.tagName).toBe("DIV");
      expect(fallback?.className).toBe("markdown-plain-text-fallback");
      expect(fallback?.textContent).toBe(input);
    });

    it("preserves indentation in plain text fallback", () => {
      const input = `${"Header line\n".repeat(3400)}\n    indented log line\n        deeper indent`;
      const html = toSanitizedMarkdownHtml(input);
      const fallback = htmlFragment(html).firstElementChild;
      expect(fallback?.className).toBe("markdown-plain-text-fallback");
      expect(fallback?.textContent).toBe(input);
    });

    it("caches oversized fallback results", () => {
      const input =
        Array.from({ length: 240 }, (_, i) => `P${i}`).join("\n\n") + "x".repeat(45_000);
      const first = toSanitizedMarkdownHtml(input);
      const second = toSanitizedMarkdownHtml(input);
      expect(input.length).toBeGreaterThan(40_000);
      expect(htmlFragment(first).firstElementChild?.className).toBe("markdown-plain-text-fallback");
      expect(second).toBe(first);
    });

    it("falls back to escaped text if md.render throws (#36213)", () => {
      const renderSpy = vi.spyOn(md, "render").mockImplementation(() => {
        throw new Error("forced failure");
      });
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const html = toSanitizedMarkdownHtml("test");
        // Super Pinkie patch apply-chat-linebreaks: readable wrapped text, not a code block.
        expect(html).toBe('<div class="markdown-plain-text-fallback">test</div>');
        expect(warnSpy).toHaveBeenCalledOnce();
      } finally {
        renderSpy.mockRestore();
        warnSpy.mockRestore();
      }
    });
  });
});

describe("toStreamingPlainTextHtml", () => {
  it("strips unsupported citation control markers before escaping streaming text", () => {
    const html = toStreamingPlainTextHtml(
      "v2026.5.20 release note citeturn2view0\n\nStill readable.",
    );

    expect(html).toBe(
      '<div class="markdown-plain-text-fallback">v2026.5.20 release note\n\nStill readable.</div>',
    );
    expect(html).not.toContain("cite");
    expect(html).not.toContain("turn2view0");
  });
});

describe("toStreamingMarkdownHtml", () => {
  it("renders streaming raw block art without collapsing quiet-zone spaces", () => {
    const blockArt = "  ▀▀▀▀  \n  ▄▄▄▄  \n  ████  ";
    const html = toStreamingMarkdownHtml(blockArt);
    const fragment = htmlFragment(html);
    const code = fragment.querySelector("pre code.markdown-block-art");

    expect(fragment.querySelector("p")).toBeNull();
    expect(code?.textContent).toBe(blockArt);
  });

  it("truncates oversized streaming raw block art before rendering", () => {
    const line = "  ▀▀▀▀  ";
    const blockArt = Array.from({ length: 20_000 }, () => line).join("\n");
    const html = toStreamingMarkdownHtml(blockArt);
    const fragment = htmlFragment(html);
    const code = fragment.querySelector("pre code.markdown-block-art");
    const copy = fragment.querySelector<HTMLButtonElement>(".code-block-copy");

    expect(code?.textContent).toContain("… truncated");
    expect(code?.textContent).toContain(`showing first 140000`);
    expect(code?.textContent?.length).toBeLessThan(blockArt.length);
    expect(copy?.dataset.code).toContain("openclaw:block-art-code:");
    expect(copy?.dataset.codeEncoding).toBe(blockArtCodeBlockCopyPayloadEncoding);
    expect(decodeCodeBlockCopyPayload(copy?.dataset.code ?? "", copy?.dataset.codeEncoding)).toBe(
      code?.textContent,
    );
  });

  it("renders completed block prefixes as markdown and keeps the open tail plain", () => {
    const html = toStreamingMarkdownHtml("## Done\n\nworking **tail");

    expect(html).toBe(
      '<h2>Done</h2>\n<div class="markdown-plain-text-fallback">working **tail</div>',
    );
  });

  it("keeps a single open paragraph as escaped text", () => {
    const html = toStreamingMarkdownHtml("**still streaming");

    expect(html).toBe('<div class="markdown-plain-text-fallback">**still streaming</div>');
  });

  it("does not invoke the markdown parser before a stable block boundary exists", () => {
    const renderSpy = vi.spyOn(md, "render");
    try {
      const html = toStreamingMarkdownHtml("**still streaming parser sentinel");

      expect(html).toBe(
        '<div class="markdown-plain-text-fallback">**still streaming parser sentinel</div>',
      );
      expect(renderSpy).not.toHaveBeenCalled();
    } finally {
      renderSpy.mockRestore();
    }
  });

  it("reuses the rendered stable prefix while only the streaming tail changes", () => {
    const renderSpy = vi.spyOn(md, "render");
    try {
      const first = toStreamingMarkdownHtml("## Streaming cache sentinel\n\nfirst **tail");
      const second = toStreamingMarkdownHtml("## Streaming cache sentinel\n\nsecond **tail");

      expect(first).toContain("<h2>Streaming cache sentinel</h2>");
      expect(second).toContain("<h2>Streaming cache sentinel</h2>");
      expect(renderSpy).toHaveBeenCalledTimes(1);
    } finally {
      renderSpy.mockRestore();
    }
  });

  it("does not parse an open code fence while streaming", () => {
    const html = toStreamingMarkdownHtml("Intro\n\n```ts\nconst x = 1 < 2");

    expect(html).toBe(
      '<p>Intro</p>\n<div class="markdown-plain-text-fallback">```ts\nconst x = 1 &lt; 2</div>',
    );
  });

  it("keeps an open list code fence streaming through blank lines", () => {
    const html = toStreamingMarkdownHtml("- ```ts\n  const x = 1;\n\n  const y = 2;");

    expect(html).toBe(
      '<div class="markdown-plain-text-fallback">- ```ts\n  const x = 1;\n\n  const y = 2;</div>',
    );
  });

  it("keeps an open blockquote code fence streaming through blank lines", () => {
    const html = toStreamingMarkdownHtml("> ```ts\n> const x = 1;\n>\n> const y = 2;");

    expect(html).toBe(
      '<div class="markdown-plain-text-fallback">&gt; ```ts\n&gt; const x = 1;\n&gt;\n&gt; const y = 2;</div>',
    );
  });

  it("renders a completed code fence once the closing fence arrives", () => {
    const html = toStreamingMarkdownHtml("```ts\nconst x = 1;\n```");

    expect(html).toContain('<code class="hljs language-ts"');
    expect(html).toContain("const x = 1;");
    expect(html).not.toContain("markdown-plain-text-fallback");
  });
});

describe("renderMarkdownSidebar", () => {
  it("renders sanitized markdown content", () => {
    const container = document.createElement("div");

    render(
      renderMarkdownSidebar({
        content: { kind: "markdown", content: "Hello **world**" },
        error: null,
        onClose: () => undefined,
        onViewRawText: () => undefined,
      }),
      container,
    );

    expect(container.querySelector(".sidebar-title")?.textContent?.trim()).toBe("Markdown Preview");
    expect(container.querySelector(".sidebar-markdown-shell__eyebrow span")?.textContent).toBe(
      "Rendered Markdown",
    );
    expect(container.querySelector(".sidebar-markdown strong")?.textContent).toBe("world");
    expect(
      Array.from(container.querySelectorAll("button")).map((button) => button.textContent?.trim()),
    ).toEqual(["", "View Raw Text"]);
  });

  it("renders a quiet empty state for blank markdown previews", () => {
    const container = document.createElement("div");

    render(
      renderMarkdownSidebar({
        content: { kind: "markdown", content: "   " },
        error: null,
        onClose: () => undefined,
        onViewRawText: () => undefined,
      }),
      container,
    );

    expect(container.querySelector(".sidebar-markdown-reader")).toBeNull();
    expect(container.querySelector(".sidebar-markdown-empty")?.textContent?.trim()).toBe(
      "No previewable markdown content.",
    );
  });
});

describe("C.le. chat line breaks and Chinese strong text (Super Pinkie patch apply-chat-linebreaks)", () => {
  it("renders a standalone <br> as a line break and never as the text true", () => {
    expect(toSanitizedMarkdownHtml("first<br>second")).toBe("<p>first<br>second</p>\n");
    expect(toSanitizedMarkdownHtml("第一行<br>第二行")).toBe("<p>第一行<br>第二行</p>\n");
    expect(toSanitizedMarkdownHtml("a<br />b")).toBe("<p>a<br>b</p>\n");
    expect(toSanitizedMarkdownHtml("a<BR/>b")).toBe("<p>a<br>b</p>\n");
    for (const text of ["first<br>second", "a<br />b"]) {
      expect(toSanitizedMarkdownHtml(text)).not.toContain("true");
    }
  });

  it("keeps every other inline HTML escaped", () => {
    expect(toSanitizedMarkdownHtml("x <span>y</span> z")).toBe(
      "<p>x &lt;span&gt;y&lt;/span&gt; z</p>\n",
    );
    expect(toSanitizedMarkdownHtml("`a<br>b`")).toBe("<p><code>a&lt;br&gt;b</code></p>\n");
  });

  it("bolds Chinese text whose punctuation sits inside the ** markers", () => {
    expect(toSanitizedMarkdownHtml("按照**【标准四步法】**复盘")).toBe(
      "<p>按照<strong>【标准四步法】</strong>复盘</p>\n",
    );
    expect(toSanitizedMarkdownHtml("按**【*四*步法】**复盘")).toBe(
      "<p>按<strong>【<em>四</em>步法】</strong>复盘</p>\n",
    );
    // Ordinary emphasis and code keep the original parser behavior.
    expect(toSanitizedMarkdownHtml("plain **bold** text")).toBe(
      "<p>plain <strong>bold</strong> text</p>\n",
    );
    expect(toSanitizedMarkdownHtml("`按**【四步法】**复盘`")).toBe(
      "<p><code>按**【四步法】**复盘</code></p>\n",
    );
  });

  it("falls back to readable plain text, not a code block, when md.render throws", () => {
    const renderSpy = vi.spyOn(md, "render").mockImplementation(() => {
      throw new Error("forced failure");
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const html = toSanitizedMarkdownHtml("cle fallback <b>x</b>");
      expect(html).toBe(
        '<div class="markdown-plain-text-fallback">cle fallback &lt;b&gt;x&lt;/b&gt;</div>',
      );
      expect(html).not.toContain("code-block");
    } finally {
      renderSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});

describe("C.le. chat math keeps TeX for the Pinkie renderer (Super Pinkie patch apply-chat-math)", () => {
  const span = (tex: string, display = false) =>
    `<span class="pk-math${display ? " pk-math--display" : ""}">${tex}</span>`;
  const block = (tex: string) => `<div class="pk-math pk-math--block">${tex}</div>\n`;
  const renderMd = (text: string) => md.render(text);

  it("renders inline $…$, $$…$$, \\(…\\) and \\[…\\] as pk-math spans", () => {
    expect(renderMd("$x^2$")).toBe(`<p>${span("x^2")}</p>\n`);
    expect(renderMd("$$a+b$$ 行内")).toBe(`<p>${span("a+b", true)} 行内</p>\n`);
    expect(renderMd("\\(a\\) 与 \\[b\\]")).toBe(`<p>${span("a")} 与 ${span("b", true)}</p>\n`);
    expect(renderMd("$a$x")).toBe(`<p>${span("a")}x</p>\n`);
    expect(renderMd("$$\nx\n$$ 尾巴")).toBe(`<p>${span("\nx\n", true)} 尾巴</p>\n`);
  });

  it("leaves prices and unpaired dollars as text", () => {
    for (const text of [
      "$5 到 $10",
      "价格 $5",
      "从$5到$10",
      "$ a$",
      "$a $",
      "$a$1",
      "$x",
      "$\n$",
      "$$\n未闭合",
    ]) {
      expect(renderMd(text), text).not.toContain("pk-math");
    }
    expect(renderMd("$5 到 $10")).toBe("<p>$5 到 $10</p>\n");
    expect(renderMd("$$\n未闭合")).toBe("<p>$$<br>\n未闭合</p>\n");
  });

  it("keeps backslashes in TeX and escapes HTML-special characters", () => {
    expect(renderMd("$a\\$b$")).toBe(`<p>${span("a\\$b")}</p>\n`);
    expect(renderMd("$a\\\\$b$")).toBe(`<p>${span("a\\\\")}b$</p>\n`);
    expect(renderMd("$\\{a\\}\\\\b$")).toBe(`<p>${span("\\{a\\}\\\\b")}</p>\n`);
    expect(renderMd('$a<b & "c"$')).toBe(`<p>${span("a&lt;b &amp; &quot;c&quot;")}</p>\n`);
    expect(renderMd("\\$x\\$")).not.toContain("pk-math");
    expect(renderMd("`$x$`")).toBe("<p><code>$x$</code></p>\n");
  });

  it("renders $$ and \\[ blocks on their own lines as pk-math blocks", () => {
    expect(renderMd("$$\na\\\\b\n$$")).toBe(block("a\\\\b"));
    expect(renderMd("\\[\nx\n\\]")).toBe(block("x"));
    expect(renderMd("$$ a $$")).toBe(block("a"));
    expect(renderMd("$$\nx<y\n$$")).toBe(block("x&lt;y"));
    expect(renderMd("$$x$$\n\n段落")).toBe(block("x") + "<p>段落</p>\n");
    expect(renderMd("- 列表\n  $$\n  y\n  $$")).toBe(`<ul>\n<li>列表${block("y")}</li>\n</ul>\n`);
    expect(renderMd("> $$\n> q\n> $$")).toBe(`<blockquote>\n${block("q")}</blockquote>\n`);
    // An indented code block stays code (cle-core's code_block renderer), never math.
    const indented = renderMd("    $$a$$");
    expect(indented).toContain("<pre><code>$$a$$\n</code></pre>");
    expect(indented).not.toContain("pk-math");
  });

  it("gives block tokens a line map and markup", () => {
    const tokens = md.parse("前\n\n$$\nx\n$$\n后", {});
    const math = tokens.find((token) => token.type === "pk_math_block");
    expect([math?.map, math?.markup, math?.content, math?.block]).toEqual([
      [2, 5],
      "$$",
      "x",
      true,
    ]);
    const inline = md.parseInline("\\[b\\]", {})[0].children?.[0];
    expect([inline?.type, inline?.markup, inline?.info]).toEqual(["pk_math", "\\[", "display"]);
  });

  it("survives sanitizing, so the chat bubble DOM carries the raw TeX", () => {
    expect(toSanitizedMarkdownHtml("面积 $\\pi r^2$ 平方米")).toBe(
      `<p>面积 ${span("\\pi r^2")} 平方米</p>\n`,
    );
    const container = htmlFragment(toSanitizedMarkdownHtml("$$\n\\frac{a}{b}\n$$"));
    const node = container.querySelector(".pk-math.pk-math--block");
    expect(node?.textContent).toBe("\\frac{a}{b}");
  });
});

describe("toStreamingMarkdownParts", () => {
  const reply = [
    "## 标题 <b>一</b> & 二\n\n第一段，**重点** 和 `code`。\n第二行 a < b。\n\n",
    "- 甲\n- 乙\n\n- 丙（空行之后还是同一个清单）\n\n",
    "```js\nconst a = 1;\n\nconsole.log(a);\n```\n\n",
    "| 项目 | 结果 |\n| --- | --- |\n| 甲 | 通过 |\n\n",
    "> 引用一行\n\n[链接][ref] 收尾。\n\n[ref]: https://example.com\n\n最后一段还没写完",
  ].join("");

  function draw(host: HTMLElement, markdown: string) {
    render(
      litHtml`<div>${toStreamingMarkdownParts(markdown).map((part) => unsafeHTML(part))}</div>`,
      host,
    );
    return host.firstElementChild as HTMLElement;
  }

  it("shows exactly what the single-string render shows, at every length", () => {
    const host = document.createElement("div");
    for (let end = 1; end <= reply.length; end += 1) {
      const markdown = reply.slice(0, end);
      const shown = draw(host, markdown).innerHTML.replace(/<!--.*?-->/g, "");
      expect(shown).toBe(htmlFragment(toStreamingMarkdownHtml(markdown)).innerHTML);
    }
  });

  it("updates the live tail without replacing its text node or interpreting markup", () => {
    const host = document.createElement("div");
    const show = (value: string) => {
      render(
        litHtml`<div>${streamingMarkdownChunks(value).map((part) =>
          "text" in part
            ? litHtml`<div class="markdown-plain-text-fallback">${part.text}</div>`
            : unsafeHTML(part.html),
        )}</div>`,
        host,
      );
      return host.querySelector(".markdown-plain-text-fallback")!;
    };
    const text = "a < b & <em>still typing</em>";
    const tail = show(text);
    const node = tail.lastChild;
    expect(node?.nodeType).toBe(3);
    expect(show(text + " more").lastChild).toBe(node);
    expect(tail.textContent).toBe(text + " more");
    expect(tail.querySelector("em")).toBeNull();
    for (let end = 1; end <= reply.length; end += 1) {
      const markdown = reply.slice(0, end);
      show(markdown);
      const shown = host.firstElementChild!.innerHTML.replace(/<!--.*?-->/g, "");
      expect(shown).toBe(htmlFragment(toStreamingMarkdownHtml(markdown)).innerHTML);
    }
  });

  it("keeps the DOM of finished blocks while the tail grows", () => {
    const host = document.createElement("div");
    const heading = draw(host, reply).querySelector("h2");
    const table = host.querySelector("table");
    expect(heading).not.toBeNull();
    expect(table).not.toBeNull();
    draw(host, `${reply}，又多了几个字`);
    draw(host, `${reply}，又多了几个字。\n\n下一段`);
    expect(host.querySelector("h2")).toBe(heading);
    expect(host.querySelector("table")).toBe(table);
  });
});

describe("@-mentioned conversation chips", () => {
  const mentions = [
    { label: "@「旅行*计划*」", title: "旅行*计划*", sessionKey: "agent:main:dashboard:trip" },
    { label: "@「旧会话」", title: "旧会话" },
  ];

  it("draws each mention as one chip and keeps the title as written", () => {
    const fragment = htmlFragment(
      toSanitizedMarkdownHtml("@「旅行*计划*」 和 @「旧会话」 对一下", { mentions }),
    );
    const [open, old] = [...fragment.querySelectorAll<HTMLElement>(".pinkie-mention-ref")];
    expect(open.tagName).toBe("BUTTON");
    expect(open.dataset.sessionKey).toBe("agent:main:dashboard:trip");
    expect(open.textContent).toBe("旅行*计划*");
    expect(old.tagName).toBe("SPAN");
    expect(old.textContent).toBe("旧会话");
    expect(fragment.querySelector("em")).toBeNull();
  });

  it("leaves code and unmentioned text alone", () => {
    const text = "`@「旧会话」` 和 @别人";
    const fragment = htmlFragment(toSanitizedMarkdownHtml(text, { mentions }));
    expect(fragment.querySelector(".pinkie-mention-ref")).toBeNull();
    expect(fragment.querySelector("code")?.textContent).toBe("@「旧会话」");
    const plain = htmlFragment(toSanitizedMarkdownHtml("@「旧会话」 你好"));
    expect(plain.querySelector(".pinkie-mention-ref")).toBeNull();
  });
});
