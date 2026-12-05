import { describe, expect, it } from "vitest";
import { toMarkupContent, formatSeconds, extensionOf } from "./code-editor.ts";
import {
  formatBranchSuffix,
  formatPositionLabel,
  formatIndentLabel,
  formatEolLabel,
  formatAssistantLabel,
  countMarkersBySeverity,
  MARKER_SEVERITY,
} from "./status-bar.ts";
import { shellKind, cdCommand, maskEnv, plainText, noticeForError, TEXT } from "./terminal.ts";
import {
  parseRowPath,
  isSystemName,
  isSystemPath,
  classifyPath,
  isMissingBadge,
  isExtra,
  toggleLabel,
  sectionKind,
  computeFocus,
  type RowInput,
  type SectionInput,
} from "./workspace-focus.ts";

describe("workspace-focus: parseRowPath", () => {
  it("prefers a sized path embedded in meta over the bare name", () => {
    expect(parseRowPath("foo.txt", "/work/foo.txt / 12 KB")).toBe("/work/foo.txt");
  });

  it("returns a name containing a path separator as-is", () => {
    expect(parseRowPath("dir/foo.txt", "12 KB")).toBe("dir/foo.txt");
  });

  it("falls back to meta text when the name has no separator and meta isn't sized", () => {
    expect(parseRowPath("foo.txt", "some meta")).toBe("some meta");
  });

  it("falls back to the bare name when meta is empty", () => {
    expect(parseRowPath("foo.txt", "")).toBe("foo.txt");
  });

  it("trims surrounding whitespace from name and meta", () => {
    expect(parseRowPath("  foo.txt  ", "  ")).toBe("foo.txt");
  });
});

describe("workspace-focus: isSystemName", () => {
  it("flags known dotfile names (gitignore/DS_Store) as system names", () => {
    expect(isSystemName(".gitignore")).toBe(true);
    expect(isSystemName(".DS_Store")).toBe(true);
  });

  it("does not flag an arbitrary dotfile that isn't in the known list", () => {
    expect(isSystemName(".env")).toBe(false);
  });

  it("does not flag an ordinary file name", () => {
    expect(isSystemName("readme.md")).toBe(false);
  });
});

describe("workspace-focus: isSystemPath", () => {
  it("flags a path whose last segment is a known dotfile", () => {
    expect(isSystemPath("project/.gitignore")).toBe(true);
  });

  it("does not flag an ordinary path", () => {
    expect(isSystemPath("project/src/index.ts")).toBe(false);
  });
});

describe("workspace-focus: classifyPath", () => {
  it("classifies a known-dotfile path as internal", () => {
    expect(classifyPath("project/.gitignore")).toBe("internal");
  });

  it("classifies an unrecognized path as other", () => {
    expect(classifyPath("random/thing.xyz")).toBe("other");
  });
});

describe("workspace-focus: isMissingBadge", () => {
  it("matches english and chinese missing markers", () => {
    expect(isMissingBadge("Missing")).toBe(true);
    expect(isMissingBadge("缺失")).toBe(true);
  });

  it("does not match an ok badge", () => {
    expect(isMissingBadge("ok")).toBe(false);
  });

  it("treats null/undefined as not missing", () => {
    expect(isMissingBadge(null)).toBe(false);
    expect(isMissingBadge(undefined)).toBe(false);
  });
});

describe("workspace-focus: isExtra", () => {
  it("never hides rows in the artifacts section", () => {
    expect(isExtra("internal", "artifacts")).toBe(false);
    expect(isExtra("other", "artifacts")).toBe(false);
  });

  it("hides internal and other kinds in the file browser", () => {
    expect(isExtra("internal", "browser")).toBe(true);
    expect(isExtra("other", "browser")).toBe(true);
    expect(isExtra("material", "browser")).toBe(false);
    expect(isExtra("delivery", "browser")).toBe(false);
  });

  it("only hides internal kind in changed/read sections", () => {
    expect(isExtra("internal", "changed")).toBe(true);
    expect(isExtra("other", "changed")).toBe(false);
    expect(isExtra("internal", "read")).toBe(true);
    expect(isExtra("material", "read")).toBe(false);
  });
});

describe("workspace-focus: toggleLabel", () => {
  it("shows a collapse label when extras are shown", () => {
    expect(toggleLabel(true, 5)).toBe("收起过程文件");
  });

  it("shows a reveal label with the hidden count when extras are hidden", () => {
    expect(toggleLabel(false, 5)).toBe("显示过程 / 系统文件（5）");
  });
});

describe("workspace-focus: sectionKind", () => {
  it("recognizes the changed section by chinese or english title", () => {
    expect(sectionKind("已更改")).toBe("changed");
    expect(sectionKind("Changed")).toBe("changed");
  });

  it("recognizes artifacts, read, and browser sections", () => {
    expect(sectionKind("工件")).toBe("artifacts");
    expect(sectionKind("已读取")).toBe("read");
    expect(sectionKind("项目文件")).toBe("browser");
  });

  it("returns null for an unrecognized or missing title", () => {
    expect(sectionKind("Something Else")).toBeNull();
    expect(sectionKind(null)).toBeNull();
    expect(sectionKind(undefined)).toBeNull();
  });
});

describe("workspace-focus: computeFocus", () => {
  function row(id: string, name: string, meta = ""): RowInput {
    return { id, name, meta };
  }

  it("hides internal rows in the browser section when extras are off, keeping delivery rows visible", () => {
    const sections: SectionInput[] = [
      { kind: "browser", rows: [row("a", ".gitignore"), row("b", "output/report.pdf")] },
    ];
    const result = computeFocus(sections, false, false);
    const [internalRow, deliveryRow] = result.sections[0]!.rows;
    expect(internalRow).toMatchObject({ id: "a", kind: "internal", hidden: true });
    expect(deliveryRow).toMatchObject({ id: "b", kind: "delivery", hidden: false });
    expect(result.hiddenCount).toBe(1);
    expect(result.controlHidden).toBe(false);
  });

  it("reveals hidden rows when systemRequested is true", () => {
    const sections: SectionInput[] = [{ kind: "browser", rows: [row("a", ".gitignore")] }];
    const result = computeFocus(sections, true, false);
    expect(result.sections[0]!.rows[0]).toMatchObject({ hidden: false });
    expect(result.state.showExtras).toBe(true);
  });

  it("reveals hidden rows when a search is active, independent of systemRequested", () => {
    const sections: SectionInput[] = [{ kind: "browser", rows: [row("a", ".gitignore")] }];
    const result = computeFocus(sections, false, true);
    expect(result.sections[0]!.rows[0]).toMatchObject({ hidden: false });
  });

  it("marks a section empty only when all rows are hidden and extras aren't shown", () => {
    const sections: SectionInput[] = [{ kind: "browser", rows: [row("a", ".gitignore")] }];
    expect(computeFocus(sections, false, false).sections[0]!.empty).toBe(true);
    expect(computeFocus(sections, true, false).sections[0]!.empty).toBe(false);
  });

  it("sets controlHidden when nothing in any section is hideable", () => {
    const sections: SectionInput[] = [{ kind: "browser", rows: [row("a", "output/report.pdf")] }];
    const result = computeFocus(sections, false, false);
    expect(result.hiddenCount).toBe(0);
    expect(result.controlHidden).toBe(true);
  });
});

describe("status-bar: formatBranchSuffix", () => {
  it("shows nothing when ahead and behind are both zero/undefined", () => {
    expect(formatBranchSuffix(0, 0)).toBe("");
    expect(formatBranchSuffix(undefined, undefined)).toBe("");
  });

  it("shows a behind arrow before an ahead arrow", () => {
    expect(formatBranchSuffix(2, 3)).toBe(" ↓3 ↑2");
  });

  it("shows only the ahead arrow when behind is zero", () => {
    expect(formatBranchSuffix(2, 0)).toBe(" ↑2");
  });

  it("shows only the behind arrow when ahead is zero", () => {
    expect(formatBranchSuffix(0, 3)).toBe(" ↓3");
  });
});

describe("status-bar: formatPositionLabel", () => {
  it("formats line and column without a selection", () => {
    expect(formatPositionLabel(12, 5, 0)).toBe("行 12，列 5");
  });

  it("appends the selected length when text is selected", () => {
    expect(formatPositionLabel(12, 5, 7)).toBe("行 12，列 5（已选择 7）");
  });
});

describe("status-bar: formatIndentLabel", () => {
  it("labels space indentation with the tab size", () => {
    expect(formatIndentLabel(true, 2)).toBe("空格：2");
  });

  it("labels tab indentation with the tab size", () => {
    expect(formatIndentLabel(false, 4)).toBe("制表符：4");
  });
});

describe("status-bar: formatEolLabel", () => {
  it("labels CRLF line endings", () => {
    expect(formatEolLabel("\r\n")).toBe("CRLF");
  });

  it("labels any other line ending as LF", () => {
    expect(formatEolLabel("\n")).toBe("LF");
  });
});

describe("status-bar: formatAssistantLabel", () => {
  it("appends a working suffix when live", () => {
    expect(formatAssistantLabel("Pinkie", true)).toBe("Pinkie工作中");
  });

  it("returns the bare name when not live", () => {
    expect(formatAssistantLabel("Pinkie", false)).toBe("Pinkie");
  });
});

describe("status-bar: countMarkersBySeverity", () => {
  it("counts only markers matching the given severity", () => {
    const markers = [
      { severity: MARKER_SEVERITY.ERROR },
      { severity: MARKER_SEVERITY.WARNING },
      { severity: MARKER_SEVERITY.ERROR },
    ];
    expect(countMarkersBySeverity(markers, MARKER_SEVERITY.ERROR)).toBe(2);
    expect(countMarkersBySeverity(markers, MARKER_SEVERITY.WARNING)).toBe(1);
  });

  it("returns zero for an empty marker list", () => {
    expect(countMarkersBySeverity([], MARKER_SEVERITY.ERROR)).toBe(0);
  });
});

describe("terminal: shellKind", () => {
  it("recognizes cmd.exe by path or bare name", () => {
    expect(shellKind("C:\\Windows\\System32\\cmd.exe")).toBe("cmd");
    expect(shellKind("cmd")).toBe("cmd");
  });

  it("recognizes powershell and pwsh", () => {
    expect(shellKind("powershell.exe")).toBe("powershell");
    expect(shellKind("pwsh")).toBe("powershell");
  });

  it("falls back to posix for anything else, including empty", () => {
    expect(shellKind("/bin/bash")).toBe("posix");
    expect(shellKind(undefined)).toBe("posix");
  });
});

describe("terminal: cdCommand", () => {
  it("returns no text when the root is empty", () => {
    expect(cdCommand("cmd.exe", "")).toEqual({ kind: "cmd", text: null, refuse: null });
  });

  it("builds a cmd cd command for a plain path", () => {
    const result = cdCommand("cmd.exe", "C:\\work");
    expect(result.kind).toBe("cmd");
    expect(result.text).toBe('cd /d "C:\\work" && cls\r');
    expect(result.refuse).toBeNull();
  });

  it("refuses to build a cmd command when the path has % or a quote", () => {
    const result = cdCommand("cmd.exe", "C:\\wo%rk");
    expect(result.text).toBeNull();
    expect(result.refuse).toBe(TEXT.manualCd);
  });

  it("builds a powershell Set-Location command, escaping single quotes", () => {
    const result = cdCommand("pwsh", "/home/a'b");
    expect(result.kind).toBe("powershell");
    expect(result.text).toBe("Set-Location -LiteralPath '/home/a''b'; Clear-Host\r");
  });

  it("builds a posix cd command, escaping single quotes", () => {
    const result = cdCommand("/bin/bash", "/home/a'b");
    expect(result.kind).toBe("posix");
    expect(result.text).toBe("cd -- '/home/a'\\''b' && clear\r");
  });
});

describe("terminal: maskEnv", () => {
  it("masks the value of an exported secret-looking variable", () => {
    expect(maskEnv("export API_KEY=abc123")).toBe("export API_KEY=***");
  });

  it("leaves a non-secret variable untouched", () => {
    expect(maskEnv("export FOO=bar")).toBe("export FOO=bar");
  });

  it("leaves a secret variable with an empty value untouched", () => {
    expect(maskEnv("API_KEY=")).toBe("API_KEY=");
  });

  it("masks a set-style secret assignment", () => {
    expect(maskEnv("set TOKEN=xyz")).toBe("set TOKEN=***");
  });
});

describe("terminal: plainText", () => {
  it("normalizes CRLF and lone CR to LF", () => {
    expect(plainText("line1\r\nline2")).toBe("line1\nline2");
    expect(plainText("line1\rline2")).toBe("line1\nline2");
  });

  it("strips ANSI SGR color escape sequences", () => {
    expect(plainText("\x1b[31mred\x1b[0m")).toBe("red");
  });

  it("leaves plain text unchanged", () => {
    expect(plainText("hello world")).toBe("hello world");
  });

  it("treats a falsy value as an empty string", () => {
    expect(plainText(undefined)).toBe("");
  });
});

describe("terminal: noticeForError", () => {
  it("maps a session-limit error to the full-panel notice", () => {
    expect(noticeForError(new Error("terminal session limit reached"))).toBe(TEXT.full);
  });

  it("maps a sandbox error to the sandboxed notice", () => {
    expect(noticeForError(new Error("sandbox denied"))).toBe(TEXT.sandboxed);
  });

  it("returns null for an unrecognized error", () => {
    expect(noticeForError(new Error("random failure"))).toBeNull();
  });

  it("accepts a plain string error", () => {
    expect(noticeForError("terminal session limit reached: too many")).toBe(TEXT.full);
  });
});

describe("code-editor: toMarkupContent", () => {
  it("returns undefined for a falsy input", () => {
    expect(toMarkupContent(undefined)).toBeUndefined();
  });

  it("wraps a plain string as-is", () => {
    expect(toMarkupContent("hello")).toEqual({ value: "hello" });
  });

  it("joins an array of code blocks and plain strings with fenced code", () => {
    const result = toMarkupContent(["plain", { language: "ts", value: "const a = 1;" }]);
    expect(result).toEqual({ value: "plain\n\n```ts\nconst a = 1;\n```" });
  });

  it("passes markdown kind content through unescaped", () => {
    expect(toMarkupContent({ kind: "markdown", value: "**bold**" })).toEqual({
      value: "**bold**",
    });
  });

  it("escapes markdown-significant characters for plaintext kind content", () => {
    expect(toMarkupContent({ kind: "plaintext", value: "a*b" })).toEqual({ value: "a\\*b" });
  });

  it("wraps a {language, value} object as a fenced code block", () => {
    expect(toMarkupContent({ language: "js", value: "1+1" })).toEqual({
      value: "```js\n1+1\n```",
    });
  });

  it("falls back to the stringified value field for an unrecognized shape", () => {
    expect(toMarkupContent({ value: 42 } as never)).toEqual({ value: "42" });
  });
});

describe("code-editor: formatSeconds", () => {
  it("returns an em dash for a falsy duration", () => {
    expect(formatSeconds(undefined)).toBe("—");
    expect(formatSeconds(0)).toBe("—");
  });

  it("shows one decimal place under 10 seconds", () => {
    expect(formatSeconds(2500)).toBe("2.5 秒");
  });

  it("shows no decimal place at or above 10 seconds", () => {
    expect(formatSeconds(15000)).toBe("15 秒");
  });
});

describe("code-editor: extensionOf", () => {
  const basename = (p: string) => p.split("/").pop() ?? p;

  it("returns the lowercased extension of a path", () => {
    expect(extensionOf("/dir/Foo.TXT", basename)).toBe("txt");
  });

  it("returns an empty string when there is no extension", () => {
    expect(extensionOf("/dir/Makefile", basename)).toBe("");
  });
});
