import { describe, expect, it } from "vitest";
import {
  argsOf,
  baseName,
  callIdOf,
  dirName,
  INTERNAL_MESSAGE_RE,
  isViewerPath,
  keyOf,
  mergeOutputRows,
  pathOf,
  sessionOutputs,
  textOf,
} from "./metre-outputs.js";
import type { ArtifactItem, ContentPart, HistoryItem, RelOf } from "./metre-outputs.js";

const identityRel: RelOf = (p) => p;

function userMsg(text: string): HistoryItem {
  return { role: "user", content: text };
}

function writeCall(name: string, args: unknown, opts: Partial<ContentPart> = {}): HistoryItem {
  return {
    role: "assistant",
    content: [{ type: "toolCall", name, arguments: args, id: "c1", ...opts }],
  };
}

describe("textOf", () => {
  it("returns a string content as-is", () => {
    expect(textOf({ content: "hello" })).toBe("hello");
  });

  it("joins text parts of an array content", () => {
    expect(
      textOf({
        content: [
          { type: "text", text: "a" },
          { type: "tool", text: "ignored" },
          { type: "text", text: "b" },
        ],
      }),
    ).toBe("a\nb");
  });

  it("falls back to item.text when content is neither string nor array", () => {
    expect(textOf({ text: "fallback" })).toBe("fallback");
  });

  it("returns empty string for missing/undefined item", () => {
    expect(textOf(undefined)).toBe("");
    expect(textOf(null)).toBe("");
    expect(textOf({})).toBe("");
  });
});

describe("argsOf", () => {
  it("prefers arguments, then args, then input", () => {
    expect(argsOf({ arguments: { a: 1 } })).toEqual({ a: 1 });
    expect(argsOf({ args: { b: 2 } })).toEqual({ b: 2 });
    expect(argsOf({ input: { c: 3 } })).toEqual({ c: 3 });
  });

  it("parses a JSON string argument payload", () => {
    expect(argsOf({ arguments: '{"path":"a.ts"}' })).toEqual({ path: "a.ts" });
  });

  it("returns {} for invalid JSON string payload", () => {
    expect(argsOf({ arguments: "{not json" })).toEqual({});
  });

  it("returns {} when no args present or args is not an object", () => {
    expect(argsOf({})).toEqual({});
    expect(argsOf({ arguments: 42 })).toEqual({});
  });
});

describe("pathOf", () => {
  it("picks path, then file_path, then filePath", () => {
    expect(pathOf({ path: "a.ts" })).toBe("a.ts");
    expect(pathOf({ file_path: "b.ts" })).toBe("b.ts");
    expect(pathOf({ filePath: "c.ts" })).toBe("c.ts");
  });

  it("normalizes backslashes to forward slashes and trims", () => {
    expect(pathOf({ path: "  a\\b\\c.ts  " })).toBe("a/b/c.ts");
  });

  it("returns empty string for missing, blank, overlong, or control-char paths", () => {
    expect(pathOf({})).toBe("");
    expect(pathOf({ path: "   " })).toBe("");
    expect(pathOf({ path: "a".repeat(1025) })).toBe("");
    expect(pathOf({ path: "a\u0000b" })).toBe("");
  });
});

describe("callIdOf", () => {
  it("picks id, then callId, then toolCallId, then tool_call_id", () => {
    expect(callIdOf({ id: "i1" })).toBe("i1");
    expect(callIdOf({ callId: "c1" })).toBe("c1");
    expect(callIdOf({ toolCallId: "t1" })).toBe("t1");
    expect(callIdOf({ tool_call_id: "u1" })).toBe("u1");
  });

  it("returns empty string when none present", () => {
    expect(callIdOf({})).toBe("");
  });
});

describe("baseName / dirName", () => {
  it("baseName returns the last path segment", () => {
    expect(baseName("a/b/c.ts")).toBe("c.ts");
    expect(baseName("c.ts")).toBe("c.ts");
  });

  it("baseName falls back to the whole path when there are no segments", () => {
    expect(baseName("")).toBe("");
  });

  it("dirName returns the parent directory", () => {
    expect(dirName("a/b/c.ts")).toBe("a/b");
  });

  it("dirName returns '/' for a rooted single-segment path", () => {
    expect(dirName("/c.ts")).toBe("/");
  });

  it("dirName returns '' for a bare filename", () => {
    expect(dirName("c.ts")).toBe("");
  });
});

describe("keyOf", () => {
  it("uses relOf's result and normalizes backslashes", () => {
    const rel: RelOf = (p) => p.replace("C:/repo/", "");
    expect(keyOf("C:/repo/a\\b.ts", rel)).toBe("a/b.ts");
  });

  it("falls back to the raw path when relOf returns falsy", () => {
    const rel: RelOf = () => "";
    expect(keyOf("a/b.ts", rel)).toBe("a/b.ts");
  });

  it("falls back to the raw path when relOf throws", () => {
    const rel: RelOf = () => {
      throw new Error("boom");
    };
    expect(keyOf("a/b.ts", rel)).toBe("a/b.ts");
  });

  it("lowercases a Windows drive-letter path", () => {
    expect(keyOf("C:/Repo/A.ts", identityRel)).toBe("c:/repo/a.ts");
  });

  it("leaves a non-drive-letter path case as-is", () => {
    expect(keyOf("/Repo/A.ts", identityRel)).toBe("/Repo/A.ts");
  });
});

describe("isViewerPath", () => {
  it("matches known viewer extensions case-insensitively", () => {
    for (const ext of [
      "png",
      "JPG",
      "jpeg",
      "gif",
      "webp",
      "bmp",
      "pdf",
      "docx",
      "pptx",
      "xlsx",
      "mp4",
      "mov",
      "webm",
    ]) {
      expect(isViewerPath(`a.${ext}`)).toBe(true);
    }
  });

  it("does not match other extensions", () => {
    expect(isViewerPath("a.ts")).toBe(false);
  });
});

describe("INTERNAL_MESSAGE_RE", () => {
  it("matches known internal-message markers", () => {
    expect(INTERNAL_MESSAGE_RE.test("【子会话简报】abc")).toBe(true);
    expect(INTERNAL_MESSAGE_RE.test("NO_REPLY")).toBe(true);
    expect(INTERNAL_MESSAGE_RE.test("HEARTBEAT_OK")).toBe(true);
    expect(INTERNAL_MESSAGE_RE.test("[Pinkie] hi")).toBe(true);
    expect(INTERNAL_MESSAGE_RE.test("<foo-context>")).toBe(true);
  });

  it("does not match an ordinary user message", () => {
    expect(INTERNAL_MESSAGE_RE.test("please fix this bug")).toBe(false);
  });
});

describe("sessionOutputs", () => {
  it("returns an empty list for empty or non-array history", () => {
    expect(sessionOutputs([])).toEqual([]);
    expect(sessionOutputs(undefined)).toEqual([]);
    expect(sessionOutputs(null)).toEqual([]);
  });

  it("records a single write call on turn 1", () => {
    const history = [userMsg("do it"), writeCall("write", { path: "a.ts" })];
    expect(sessionOutputs(history)).toEqual([{ path: "a.ts", edits: 1, turns: [1] }]);
  });

  it("ignores an internal user message for turn counting", () => {
    const history = [
      userMsg("NO_REPLY"),
      userMsg("real request"),
      writeCall("write", { path: "a.ts" }),
    ];
    expect(sessionOutputs(history)[0].turns).toEqual([1]);
  });

  it("ignores a blank user message for turn counting", () => {
    const history = [userMsg("   "), userMsg("real request"), writeCall("write", { path: "a.ts" })];
    expect(sessionOutputs(history)[0].turns).toEqual([1]);
  });

  it("recognizes all write-tool names", () => {
    for (const name of ["write", "edit", "apply_patch", "code_edit", "multi_edit"]) {
      const history = [userMsg("go"), writeCall(name, { path: "a.ts" })];
      expect(sessionOutputs(history)).toHaveLength(1);
    }
  });

  it("ignores a non-write tool call", () => {
    const history = [userMsg("go"), writeCall("read", { path: "a.ts" })];
    expect(sessionOutputs(history)).toEqual([]);
  });

  it("ignores a call whose content item is not a recognized tool-call type", () => {
    const history: HistoryItem[] = [
      userMsg("go"),
      {
        role: "assistant",
        content: [{ type: "text", name: "write", arguments: { path: "a.ts" } }],
      },
    ];
    expect(sessionOutputs(history)).toEqual([]);
  });

  it("ignores a write call missing a usable path", () => {
    const history = [userMsg("go"), writeCall("write", {})];
    expect(sessionOutputs(history)).toEqual([]);
  });

  it("skips a call whose id is marked failed by a toolresult error", () => {
    const history: HistoryItem[] = [
      userMsg("go"),
      writeCall("write", { path: "a.ts" }, { id: "bad1" }),
      { role: "toolresult", isError: true, toolCallId: "bad1" },
    ];
    expect(sessionOutputs(history)).toEqual([]);
  });

  it("does not skip a call whose id is not marked failed", () => {
    const history: HistoryItem[] = [
      userMsg("go"),
      writeCall("write", { path: "a.ts" }, { id: "ok1" }),
      { role: "toolresult", isError: false, toolCallId: "ok1" },
    ];
    expect(sessionOutputs(history)).toHaveLength(1);
  });

  it("accumulates edits and turns across multiple calls to the same path", () => {
    const history = [
      userMsg("turn one"),
      writeCall("write", { path: "a.ts" }),
      userMsg("turn two"),
      writeCall("edit", { path: "a.ts" }),
    ];
    expect(sessionOutputs(history)).toEqual([{ path: "a.ts", edits: 2, turns: [1, 2] }]);
  });

  it("does not duplicate a turn number for repeated edits within the same turn", () => {
    const history = [
      userMsg("turn one"),
      writeCall("write", { path: "a.ts" }),
      writeCall("edit", { path: "a.ts" }),
    ];
    expect(sessionOutputs(history)).toEqual([{ path: "a.ts", edits: 2, turns: [1] }]);
  });

  it("floors the turn number at 1 for a write before any counted user message", () => {
    const history = [writeCall("write", { path: "a.ts" })];
    expect(sessionOutputs(history)).toEqual([{ path: "a.ts", edits: 1, turns: [1] }]);
  });

  it("sorts files by most-recently-touched turn first", () => {
    const history = [
      userMsg("turn one"),
      writeCall("write", { path: "old.ts" }),
      userMsg("turn two"),
      writeCall("write", { path: "new.ts" }),
    ];
    expect(sessionOutputs(history).map((f) => f.path)).toEqual(["new.ts", "old.ts"]);
  });
});

describe("mergeOutputRows", () => {
  it("returns session files with a null artifact when there are no artifact items", () => {
    const rows = mergeOutputRows([{ path: "a.ts", edits: 1, turns: [1] }], [], identityRel);
    expect(rows).toEqual([{ path: "a.ts", edits: 1, turns: [1], artifact: null }]);
  });

  it("attaches a matching artifact to an existing session-file row", () => {
    const artifact: ArtifactItem = { path: "a.ts" };
    const rows = mergeOutputRows([{ path: "a.ts", edits: 1, turns: [1] }], [artifact], identityRel);
    expect(rows).toEqual([{ path: "a.ts", edits: 1, turns: [1], artifact }]);
  });

  it("adds an artifact-only row (edits 0, no turns) when the path has no session edit", () => {
    const artifact: ArtifactItem = { path: "image.png" };
    const rows = mergeOutputRows([], [artifact], identityRel);
    expect(rows).toEqual([{ path: "image.png", edits: 0, turns: [], artifact }]);
  });

  it("normalizes backslashes in an artifact-only path", () => {
    const artifact: ArtifactItem = { path: "a\\b.png" };
    const rows = mergeOutputRows([], [artifact], identityRel);
    expect(rows[0].path).toBe("a/b.png");
  });

  it("matches a session file and an artifact by key even when raw path casing/slashes differ", () => {
    const sessionFiles = [{ path: "C:/Repo/a.ts", edits: 1, turns: [1] }];
    const artifact: ArtifactItem = { path: "C:\\Repo\\A.ts" };
    const rows = mergeOutputRows(sessionFiles, [artifact], identityRel);
    expect(rows).toHaveLength(1);
    expect(rows[0].artifact).toBe(artifact);
  });

  it("ignores an artifact item with a missing or empty path", () => {
    const rows = mergeOutputRows([], [{ path: "" }, {} as ArtifactItem], identityRel);
    expect(rows).toEqual([]);
  });
});
