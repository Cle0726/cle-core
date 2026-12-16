import { describe, expect, it } from "vitest";
import { formatInlineOptionTag, formatInlineOptionText } from "./inline.ts";

describe("inline option labels", () => {
  it.each([
    "A．示例",
    "Ｂ、示例",
    "ｃ：示例",
    "　Ｄ．示例",
    "Ｅ) 示例",
    "f）示例",
    "G. 示例",
    "Ｈ: 示例",
  ])("does not add a second letter to %s", (label) => {
    const option = { id: "1", label };
    const options = [option];
    expect(formatInlineOptionTag(options, option)).toBe("");
    expect(formatInlineOptionText(options, option)).toBe(label);
  });

  it.each(["普通示例", "Ａ股", "Ｃ++", "Ｄ。文字", "Ｉ．文字", "Ⓐ. 文字", "示例Ｂ、文字"])(
    "retains numbering for %s",
    (label) => {
      const option = { id: "2", label };
      const options = [{ id: "1", label: "A. 示例" }, option];
      expect(formatInlineOptionTag(options, option)).toBe("B");
      expect(formatInlineOptionText(options, option)).toBe(`B. ${label}`);
    },
  );

  it("keeps non-numeric IDs and mixed-width text untouched", () => {
    const option = { id: "k1", label: "正文　ＡＢＣ" };
    expect(formatInlineOptionText([option], option)).toBe("k1. 正文　ＡＢＣ");
  });
});
