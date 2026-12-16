import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSessionExport,
  exportHtml,
  markdownToHtml,
  safeName,
} from "./session-tools-export.ts";
import { createSessionToolsKit, type SessionToolsTarget } from "./session-tools-kit.ts";

const host = window as unknown as SessionToolsTarget;
const SIDEBAR = "__laolaoSidebar";
const NATIVE = "__pinkieNativeBridge";
const TOAST = "__laolaoToast";

describe("H2 markdownToHtml", () => {
  it("renders headings, emphasis, inline code, links and lists", () => {
    expect(markdownToHtml("# 标题\n\n**粗** *斜* `a<b`\n\n- 一\n- 二\n\n1. 甲")).toBe(
      "<h1>标题</h1>\n<p><strong>粗</strong> <em>斜</em> <code>a&lt;b</code></p>\n<ul><li>一</li><li>二</li></ul>\n<ol><li>甲</li></ol>",
    );
    expect(markdownToHtml("[站](https://example.com)")).toBe(
      '<p><a href="https://example.com">站</a></p>',
    );
  });

  it("escapes raw HTML and keeps fenced code verbatim", () => {
    expect(markdownToHtml('<script>alert("x")</script>')).toBe(
      "<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>",
    );
    expect(markdownToHtml("```js\nif (a < b) {}\n```")).toBe(
      "<pre><code>if (a &lt; b) {}</code></pre>",
    );
  });

  it("renders tables, quotes and rules", () => {
    expect(markdownToHtml("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(
      "<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>",
    );
    expect(markdownToHtml("> 引用\n\n---")).toBe("<blockquote><p>引用</p></blockquote>\n<hr>");
  });

  it("only lets data:image and http(s) images through", () => {
    expect(markdownToHtml("![a](data:image/png;base64,AAAA)")).toBe(
      '<p><img alt="a" src="data:image/png;base64,AAAA"></p>',
    );
    expect(markdownToHtml("![a](javascript:alert(1))")).not.toContain("<img");
  });
});

describe("H2 exportHtml / safeName", () => {
  it("splits the backend Markdown into one section per turn", () => {
    const md =
      "# 标题\n导出时间：2026-12-08 13:00\n---\n**你**\n你好\n\n**碧琪**\n（运行了 3 个命令）\n\n好的";
    const html = exportHtml(md, "我的<会话>");
    expect(html).toContain("<title>我的&lt;会话&gt;</title>");
    expect(html).toContain('<p class="meta">导出时间：2026-12-08 13:00</p>');
    expect(html).toContain('<section class="turn user"><div class="who">你</div>');
    expect(html).toContain('<section class="turn assistant"><div class="who">碧琪</div>');
    expect(html).toContain('<div class="tools">（运行了 3 个命令）</div>');
    expect(html).toContain("碧琪 · 导出");
  });

  it("makes a safe file name", () => {
    expect(safeName('a/b:c*d?"e')).toBe("a-b-c-d-e");
    expect(safeName("")).toBe("碧琪会话");
    expect(safeName("x".repeat(80))).toHaveLength(60);
  });
});

describe("H2 export dialog", () => {
  afterEach(() => {
    delete host[SIDEBAR];
    delete host[NATIVE];
    delete host[TOAST];
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
  });

  it("refuses outside the app", async () => {
    const exp = createSessionExport(createSessionToolsKit(host));
    await expect(exp.runExport("agent:main:main", "md", "t")).rejects.toThrow(
      "导出要在碧琪 App 里用",
    );
  });

  it("exports Markdown through the native bridge", async () => {
    const gwRequest = vi.fn(async () => ({ ok: true, markdown: "# t", assets: [] }));
    host[SIDEBAR] = { gwRequest };
    const pinkieNative = vi.fn(async () => ({ ok: true, path: "/x/t.md" }));
    host[NATIVE] = { hasNative: () => true, pinkieNative };
    const exp = createSessionExport(createSessionToolsKit(host));
    await exp.runExport("agent:main:main", "md", "我的 会话");
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.session.export",
      { key: "agent:main:main", format: "md" },
      60_000,
    );
    expect(pinkieNative).toHaveBeenCalledWith(
      expect.objectContaining({ type: "exportMarkdown", markdown: "# t", assetDir: "__assets__" }),
    );
    const call = pinkieNative.mock.calls[0] as unknown as [{ fileName: string }];
    expect(call[0].fileName).toMatch(/^我的 会话-\d{8}\.md$/);
  });

  it("opens the dialog with the three formats, and asks for a session first", () => {
    const toast = vi.fn();
    host[TOAST] = toast;
    const exp = createSessionExport(createSessionToolsKit(host));
    exp.openExport();
    expect(toast).toHaveBeenCalledWith("先打开一段会话");

    window.history.replaceState(null, "", "/chat?session=agent:main:main");
    exp.openExport();
    const modal = document.querySelector(".pinkie-export-modal");
    expect(modal?.getAttribute("aria-label")).toBe("导出会话");
    const formats = [...document.querySelectorAll<HTMLElement>(".pinkie-export-choice")].map(
      (node) => node.dataset.format,
    );
    expect(formats).toEqual(["md", "pdf", "png"]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".pinkie-export-modal")).toBeNull();
  });
});
