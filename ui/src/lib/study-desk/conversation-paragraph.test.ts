/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { appendDeskParagraph } from "./conversation-paragraph.ts";

function draw(line: string, host = document.createElement("div")) {
  appendDeskParagraph(host, line, (p, text) => p.append(text));
  return host.querySelector("p");
}

describe("study desk conversation paragraphs", () => {
  it.each([1, 2, 3, 4, 5, 6])("retains level %i and the original paragraph text", (level) => {
    const p = draw("#".repeat(level) + "\t  标题 # 保留");
    expect(p?.getAttribute("role")).toBe("heading");
    expect(p?.getAttribute("aria-level")).toBe(String(level));
    expect(p?.getAttribute("aria-label")).toBeNull();
    expect(p?.textContent).toBe("标题 # 保留");
  });

  it("does not treat ordinary, indented, incomplete or too-deep prefixes as headings", () => {
    for (const text of ["正文", "#无空格", "#", "##", " # 缩进", "####### 太深", "＃ 全角"]) {
      expect(draw(text)?.outerHTML).toBe("<p>" + text + "</p>");
    }
    expect(draw(" \t ")).toBeNull();
    expect(draw("##  ")?.outerHTML).toBe("<p></p>");
    expect(draw("## - ")?.outerHTML).toBe("<p></p>");
  });

  it("leaves both kinds of list markers and their inline text alone", () => {
    for (const prefix of ["- ", "* "]) {
      expect(draw(prefix + "## 行内")?.outerHTML).toBe('<p class="pk-chat-list">## 行内</p>');
    }
  });

  it("takes the name from rendered inline content, without flattening or naming blank markup", () => {
    const host = document.createElement("div");
    for (const word of ["示例", " "]) {
      appendDeskParagraph(host, "### **" + word + "**", (p, text) => {
        const strong = document.createElement("strong");
        strong.textContent = text.slice(2, -2);
        p.append(strong);
      });
    }
    expect(host.querySelector('[role="heading"] > strong')?.textContent).toBe("示例");
    expect(host.querySelectorAll('[role="heading"]')).toHaveLength(1);
    expect(host.lastElementChild?.outerHTML).toBe("<p><strong> </strong></p>");
  });

  it("does not carry the previous level into a new paragraph after replacement", () => {
    const host = document.implementation.createHTMLDocument().createElement("div");
    expect(draw("###### 标题", host)?.getAttribute("aria-level")).toBe("6");
    host.replaceChildren();
    const p = draw("标题", host);
    expect(p?.ownerDocument).toBe(host.ownerDocument);
    expect(p?.outerHTML).toBe("<p>标题</p>");
  });
});
