import { describe, expect, it } from "vitest";
import { formatReplyPreviewText, parseUserQuotedReply } from "./reply-quote-helpers.ts";

describe("formatReplyPreviewText", () => {
  it("strips markdown markers, collapses newlines, and truncates cleanly", () => {
    const raw =
      "## 第一步：边界到底是什么\n\n- **不替代企业导通台**：两站是车间里的**前站（板前采集）**和**后站（原台诊断）**。";
    expect(formatReplyPreviewText(raw, 40)).toBe(
      "第一步：边界到底是什么 不替代企业导通台：两站是车间里的前站（板前采集）和后站（…",
    );
    expect(formatReplyPreviewText("quoted message", 120)).toBe("quoted message");
  });
});

describe("parseUserQuotedReply", () => {
  it("parses multi-line prependReplyQuote output and marks long quotes expandable", () => {
    const raw = [
      "> **碧琪:**",
      "> 现在看系统边界这页，碧琪分三步带您想。",
      ">",
      "> **第一步：边界到底是什么。**",
      "> 边界不是“我们没能力做什么”，而是三块归属不归我们。",
      "",
      "不是让你讲ppt啊是带我先像这个一样学习的",
    ].join("\n");

    const parsed = parseUserQuotedReply(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.sender).toBe("碧琪");
    expect(parsed?.expandable).toBe(true);
    expect(parsed?.previewText).toContain("现在看系统边界这页");
    expect(parsed?.previewText).not.toContain("**");
    expect(parsed?.body).toBe("不是让你讲ppt啊是带我先像这个一样学习的");
  });

  it("parses single-line reply quotes as compact non-expandable bars", () => {
    const raw = "> **C\\.le\\.:** 短回复内容\n\n好的明白";
    const parsed = parseUserQuotedReply(raw);
    expect(parsed).toEqual({
      sender: "C.le.",
      quoteMarkdown: "短回复内容",
      previewText: "短回复内容",
      expandable: false,
      body: "好的明白",
    });
  });

  it("collapses long multi-line leading quotes even without a sender header", () => {
    const raw = "> 第一段很长的话\n> 第二段也很长的话\n\n针对上面这段问一下";
    const parsed = parseUserQuotedReply(raw);
    expect(parsed?.sender).toBe("");
    expect(parsed?.expandable).toBe(true);
    expect(parsed?.body).toBe("针对上面这段问一下");
  });

  it("ignores normal messages and standalone quotes without reply body", () => {
    expect(parseUserQuotedReply("普通消息")).toBeNull();
    expect(parseUserQuotedReply("> 只有一句引用")).toBeNull();
    expect(parseUserQuotedReply("> 简短一句\n\n后续")).toBeNull();
  });
});
