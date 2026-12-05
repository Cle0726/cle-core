import { describe, expect, it } from "vitest";
import {
  baseName,
  fileRowSignature,
  filesTouchedThisTurn,
  isInternalMessage,
  pathOfToolArgs,
  shouldReleaseOnLifecycle,
  shouldReleaseOnRunView,
  toolArgsOf,
  toolCallId,
  writeToolStartPath,
  type MetreHistoryItem,
} from "./metre-files.ts";

function userMsg(text: string): MetreHistoryItem {
  return { role: "user", content: text };
}

function assistantCall(
  name: string,
  args: Record<string, unknown>,
  id = "call-" + name,
): MetreHistoryItem {
  return {
    role: "assistant",
    content: [{ type: "toolCall", name, id, arguments: args }],
  };
}

function toolResult(id: string, isError = false): MetreHistoryItem {
  return { role: "toolresult", toolCallId: id, isError };
}

describe("K8F-1 metre-files: isInternalMessage", () => {
  it("flags the sub-session / heartbeat / bridge markers", () => {
    expect(isInternalMessage("【子会话简报】继续")).toBe(true);
    expect(isInternalMessage("【来自关联会话的消息】你好")).toBe(true);
    expect(isInternalMessage("【就在这里继续】")).toBe(true);
    expect(isInternalMessage("NO_REPLY")).toBe(true);
    expect(isInternalMessage("HEARTBEAT_OK")).toBe(true);
    expect(isInternalMessage("[Pinkie internal]")).toBe(true);
    expect(isInternalMessage("[CLE] note")).toBe(true);
    expect(isInternalMessage("<run-context>")).toBe(true);
  });

  it("does not flag ordinary user text", () => {
    expect(isInternalMessage("帮我改一下这个文件")).toBe(false);
    expect(isInternalMessage("")).toBe(false);
  });
});

describe("K8F-1 metre-files: pathOfToolArgs", () => {
  it("reads path / file_path / filePath in that priority and normalizes slashes", () => {
    expect(pathOfToolArgs({ path: "a\\b\\c.ts" })).toBe("a/b/c.ts");
    expect(pathOfToolArgs({ file_path: "x/y.ts" })).toBe("x/y.ts");
    expect(pathOfToolArgs({ filePath: "z.ts" })).toBe("z.ts");
    expect(pathOfToolArgs({ path: "  a.ts  " })).toBe("a.ts");
  });

  it("rejects missing, empty, overlong, or control-character paths", () => {
    expect(pathOfToolArgs({})).toBe("");
    expect(pathOfToolArgs({ path: "   " })).toBe("");
    expect(pathOfToolArgs({ path: 42 })).toBe("");
    expect(pathOfToolArgs({ path: "a".repeat(1025) })).toBe("");
    expect(pathOfToolArgs({ path: "a".repeat(1024) })).not.toBe("");
    expect(pathOfToolArgs({ path: "bad\u0007name.ts" })).toBe("");
  });
});

describe("K8F-1 metre-files: toolArgsOf / toolCallId", () => {
  it("parses args whether given as object, JSON string, or alt key names", () => {
    expect(toolArgsOf({ arguments: { path: "a.ts" } })).toEqual({ path: "a.ts" });
    expect(toolArgsOf({ args: { path: "b.ts" } })).toEqual({ path: "b.ts" });
    expect(toolArgsOf({ input: '{"path":"c.ts"}' })).toEqual({ path: "c.ts" });
    expect(toolArgsOf({ input: "not json" })).toEqual({});
    expect(toolArgsOf({})).toEqual({});
  });

  it("reads the call id from any of the four alt key names", () => {
    expect(toolCallId({ id: "1" })).toBe("1");
    expect(toolCallId({ callId: "2" })).toBe("2");
    expect(toolCallId({ toolCallId: "3" })).toBe("3");
    expect(toolCallId({ tool_call_id: "4" })).toBe("4");
    expect(toolCallId({})).toBe("");
  });
});

describe("K8F-1 metre-files: baseName", () => {
  it("returns the last non-empty path segment", () => {
    expect(baseName("a/b/c.ts")).toBe("c.ts");
    expect(baseName("c.ts")).toBe("c.ts");
    expect(baseName("a/b/")).toBe("b");
    expect(baseName("")).toBe("");
  });
});

describe("K8F-1 metre-files: filesTouchedThisTurn", () => {
  it("scopes to the current turn, starting after the last non-internal user message", () => {
    const history: MetreHistoryItem[] = [
      userMsg("第一轮"),
      assistantCall("read", { path: "old.ts" }),
      userMsg("第二轮：改一下 new.ts"),
      assistantCall("edit", { path: "new.ts" }),
    ];
    const files = filesTouchedThisTurn(history, 3);
    expect(files).toEqual([{ path: "new.ts", changed: true }]);
  });

  it("skips internal/bridge messages when finding the turn boundary", () => {
    const history: MetreHistoryItem[] = [
      userMsg("真实的用户消息"),
      userMsg("【来自关联会话的消息】后台备注"),
      assistantCall("read", { path: "a.ts" }),
    ];
    const files = filesTouchedThisTurn(history, 2);
    expect(files).toEqual([{ path: "a.ts", changed: false }]);
  });

  it("classifies write tools as changed and read tools as unchanged", () => {
    const history: MetreHistoryItem[] = [
      userMsg("改两个文件"),
      assistantCall("read", { path: "a.ts" }),
      assistantCall("apply_patch", { path: "b.ts" }),
    ];
    const files = filesTouchedThisTurn(history, 2);
    expect(files).toEqual([
      { path: "a.ts", changed: false },
      { path: "b.ts", changed: true },
    ]);
  });

  it("dedupes repeated references to the same path, OR-ing the changed flag", () => {
    const history: MetreHistoryItem[] = [
      userMsg("读了又改"),
      assistantCall("read", { path: "a.ts" }, "call-1"),
      assistantCall("edit", { path: "a.ts" }, "call-2"),
    ];
    const files = filesTouchedThisTurn(history, 2);
    expect(files).toEqual([{ path: "a.ts", changed: true }]);
  });

  it("excludes tool calls whose result reported an error", () => {
    const history: MetreHistoryItem[] = [
      userMsg("写一个失败了"),
      assistantCall("edit", { path: "a.ts" }, "call-1"),
      toolResult("call-1", true),
      assistantCall("edit", { path: "b.ts" }, "call-2"),
      toolResult("call-2", false),
    ];
    const files = filesTouchedThisTurn(history, 4);
    expect(files).toEqual([{ path: "b.ts", changed: true }]);
  });

  it("ignores tool calls with no path argument, and non-file tools", () => {
    const history: MetreHistoryItem[] = [
      userMsg("用工具但不带路径"),
      assistantCall("edit", {}),
      assistantCall("grep", { path: "a.ts" }),
    ];
    const files = filesTouchedThisTurn(history, 2);
    expect(files).toEqual([]);
  });

  it("returns an empty list for an out-of-range or empty history", () => {
    expect(filesTouchedThisTurn([], 0)).toEqual([]);
  });
});

describe("K8F-1 metre-files: fileRowSignature", () => {
  it("is stable for the same file list and marks changed files", () => {
    const files = [
      { path: "a.ts", changed: false },
      { path: "b.ts", changed: true },
    ];
    expect(fileRowSignature(files)).toBe("a.ts|*b.ts");
    expect(fileRowSignature(files)).toBe(fileRowSignature([...files]));
    expect(fileRowSignature([])).toBe("");
  });

  it("differs when the changed flag differs", () => {
    expect(fileRowSignature([{ path: "a.ts", changed: false }])).not.toBe(
      fileRowSignature([{ path: "a.ts", changed: true }]),
    );
  });
});

describe("K8F-1 metre-files: R5 §2 hold-while-writing decisions", () => {
  it("releases on turn lifecycle end or error, not on other phases", () => {
    expect(shouldReleaseOnLifecycle("lifecycle", "end")).toBe(true);
    expect(shouldReleaseOnLifecycle("lifecycle", "error")).toBe(true);
    expect(shouldReleaseOnLifecycle("lifecycle", "start")).toBe(false);
    expect(shouldReleaseOnLifecycle("tool", "end")).toBe(false);
  });

  it("picks the path to hold only on a write-tool start event", () => {
    expect(writeToolStartPath("tool", "start", "edit", { path: "a.ts" })).toBe("a.ts");
    expect(writeToolStartPath("tool", "start", "apply_patch", { path: "a.ts" })).toBe("a.ts");
    expect(writeToolStartPath("tool", "start", "read", { path: "a.ts" })).toBe("");
    expect(writeToolStartPath("tool", "end", "edit", { path: "a.ts" })).toBe("");
    expect(writeToolStartPath("lifecycle", "start", "edit", { path: "a.ts" })).toBe("");
    expect(writeToolStartPath("tool", "start", "edit", {})).toBe("");
  });

  it("releases on an inactive run-view only when something is currently held", () => {
    expect(shouldReleaseOnRunView(true, false)).toBe(true);
    expect(shouldReleaseOnRunView(false, false)).toBe(false);
    expect(shouldReleaseOnRunView(true, true)).toBe(false);
    expect(shouldReleaseOnRunView(true, undefined)).toBe(false);
  });
});
