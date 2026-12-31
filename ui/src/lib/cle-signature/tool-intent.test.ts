import { describe, it, expect } from "vitest";
import { CLE_STAGE_TOOL_KIND, formatToolArgText } from "./stage-controller.ts";
import { cleanPurpose, compactTime, toolPurpose } from "./tool-intent.ts";

describe("progress labels", () => {
  it("uses the supplied purpose across every registered kind and plugins", () => {
    for (const [name, kind] of Object.entries({
      ...CLE_STAGE_TOOL_KIND,
      custom: "tool",
      pinkie_whiteboard: "tool",
    })) {
      expect(toolPurpose(name, { pinkieStatus: "正在核对构建日志。" }, kind)).toBe("核对构建日志");
    }
    expect(formatToolArgText("custom", { pinkieStatus: "读取工作区" }).text).toBe("");
  });

  it.each([
    "已完成检查",
    "查看 /Users/a",
    "测试 token",
    "检查 a@b.cc",
    "检查\n测试",
    "访问 https://example.com",
    "<script>脚本",
    "检查密码",
    "xx".repeat(64),
  ])("rejects unsafe or invalid status %s", (value) => {
    expect(cleanPurpose(value)).toBe("");
    expect(toolPurpose("exec", { command: "git diff", pinkieStatus: value }, "exec")).toBe(
      "检查代码改动",
    );
  });

  it("uses known actions without repeating the prompt or shell arguments", () => {
    expect(toolPurpose("web_gpt", { provider: "gemini", output: "video" }, "webgpt")).toBe(
      "请求网页生成视频",
    );
    expect(toolPurpose("web_gpt", { action: "image" }, "webgpt")).toBe("请求网页生成图片");
    expect(toolPurpose("pinkie_whiteboard", { action: "mindmap" }, "tool")).toBe(
      "整理白板思维导图",
    );
    expect(toolPurpose("pinkie_whiteboard", { action: "delete" }, "tool")).toBe("删除白板元素");
    expect(toolPurpose("exec", { cmd: "gh run view 123 --log-failed" }, "exec")).toBe(
      "查看构建失败日志",
    );
    expect(compactTime(72001)).toBe("1 分 12 秒");
    expect(compactTime(999)).toBe("<1 秒");
  });
});
