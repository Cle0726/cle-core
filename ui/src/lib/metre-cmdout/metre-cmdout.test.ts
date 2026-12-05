import { describe, expect, it } from "vitest";
import { commandOf, model, ownPlainText, parseArgs, statusOf } from "./metre-cmdout.js";
import type { PlainTextFn } from "./metre-cmdout.js";

describe("parseArgs", () => {
  it("returns an object value as-is", () => {
    expect(parseArgs({ command: "ls" })).toEqual({ command: "ls" });
  });

  it("parses a JSON string into an object", () => {
    expect(parseArgs('{"command":"ls"}')).toEqual({ command: "ls" });
  });

  it("returns null for a non-JSON string", () => {
    expect(parseArgs("not json")).toBeNull();
  });

  it('parses a JSON array string too (typeof [] is "object"; same convention as the legacy injection/metre-cite)', () => {
    expect(parseArgs("[1,2]")).toEqual([1, 2]);
  });

  it("returns null for a JSON string that parses to a non-object primitive (number, string, etc.)", () => {
    expect(parseArgs("42")).toBeNull();
    expect(parseArgs('"str"')).toBeNull();
  });

  it("returns null for null/undefined/number input", () => {
    expect(parseArgs(null)).toBeNull();
    expect(parseArgs(undefined)).toBeNull();
    expect(parseArgs(42)).toBeNull();
  });
});

describe("commandOf", () => {
  it("extracts a string command field", () => {
    expect(commandOf({ command: "npm test" })).toBe("npm test");
  });

  it("falls back to cmd when command is absent", () => {
    expect(commandOf({ cmd: "echo hi" })).toBe("echo hi");
  });

  it("prefers command over cmd when both are present", () => {
    expect(commandOf({ command: "a", cmd: "b" })).toBe("a");
  });

  it("joins an array command into a space-separated string", () => {
    expect(commandOf({ command: ["npm", "run", "build"] })).toBe("npm run build");
  });

  it("trims whitespace from the extracted command", () => {
    expect(commandOf({ command: "  ls -la  " })).toBe("ls -la");
  });

  it("parses a JSON string args value", () => {
    expect(commandOf('{"command":"pwd"}')).toBe("pwd");
  });

  it("returns an empty string when there is no usable command", () => {
    expect(commandOf({})).toBe("");
    expect(commandOf(null)).toBe("");
    expect(commandOf("not json")).toBe("");
    expect(commandOf({ command: 42 })).toBe("");
  });
});

describe("statusOf", () => {
  it("reports ok with the exit code when output ends with a zero exec exit line", () => {
    const status = statusOf("some output\n(Command exited with code 0)", undefined);
    expect(status).toEqual({ kind: "ok", code: 0, text: "退出码 0" });
  });

  it("reports fail with the exit code for a non-zero exit code", () => {
    const status = statusOf("oops\nProcess exited with code 1.", undefined);
    expect(status).toEqual({ kind: "fail", code: 1, text: "退出码 1" });
  });

  it("recognizes the parenthesized exec-style exit line", () => {
    const status = statusOf("(Command exited with code -1)", undefined);
    expect(status.kind).toBe("fail");
    expect(status.code).toBe(-1);
  });

  it("recognizes the unparenthesized process-style exit line with trailing period", () => {
    const status = statusOf("Process exited with code 2.", undefined);
    expect(status.kind).toBe("fail");
    expect(status.code).toBe(2);
  });

  it("treats isError=true as fail even when the exit code says 0 (never silently overridden to success)", () => {
    const status = statusOf("(Command exited with code 0)", true);
    expect(status).toEqual({ kind: "fail", text: "没成功" });
  });

  it("reports running when output starts with the backgrounded marker", () => {
    const status = statusOf("Command still running (session abc.123, pid 456)", undefined);
    expect(status).toEqual({ kind: "running", text: "还在后台跑" });
  });

  it("treats isError=true as fail even when output looks like it is still running", () => {
    const status = statusOf("Command still running (session abc, pid 1)", true);
    expect(status).toEqual({ kind: "fail", text: "没成功" });
  });

  it("an exit-code line wins over a running marker if both somehow appear (exit line is checked first)", () => {
    const status = statusOf(
      "Command still running (session abc, pid 1)\n(Command exited with code 0)",
      undefined,
    );
    expect(status.kind).toBe("ok");
  });

  it("falls back to isError alone when no exit code or running marker is present", () => {
    expect(statusOf("plain output, no markers", true)).toEqual({
      kind: "fail",
      text: "没成功",
    });
    expect(statusOf("plain output, no markers", false)).toEqual({
      kind: "ok",
      text: "跑完了",
    });
  });

  it("returns an empty-kind status when nothing indicates success or failure (no guessing)", () => {
    expect(statusOf("plain output, no markers", undefined)).toEqual({
      kind: "",
      text: "",
    });
  });

  it("does not match an exit code line that is not the last line (mid-output text is the command's own output, not a status marker)", () => {
    const status = statusOf("(Command exited with code 0)\nmore output after", undefined);
    expect(status.kind).toBe("");
  });

  it("uses the supplied plainText dependency instead of the built-in fallback", () => {
    const spy: PlainTextFn = (value) => `CLEANED:${String(value)}`;
    // The cleaned text won't match any status regex, so this also proves
    // the dependency's output -- not the raw input -- is what gets tested.
    const status = statusOf("(Command exited with code 0)", undefined, spy);
    expect(status.kind).toBe("");
  });

  it("strips ANSI escape codes via the default ownPlainText fallback", () => {
    const status = statusOf("\x1b[32msuccess\x1b[0m\n(Command exited with code 0)", undefined);
    expect(status.kind).toBe("ok");
  });
});

describe("ownPlainText", () => {
  it("strips ANSI SGR escape sequences", () => {
    expect(ownPlainText("\x1b[1;31mred\x1b[0m")).toBe("red");
  });

  it("normalizes CRLF and bare CR to LF", () => {
    expect(ownPlainText("a\r\nb\rc")).toBe("a\nb\nc");
  });

  it("strips control characters but keeps newlines and tabs out of the stripped range as expected", () => {
    expect(ownPlainText("a\x00b\x07c")).toBe("abc");
  });

  it("treats a falsy value as an empty string", () => {
    expect(ownPlainText(null)).toBe("");
    expect(ownPlainText(undefined)).toBe("");
  });
});

describe("model", () => {
  it("returns null when there is no extractable command", () => {
    expect(model({ name: "exec", args: {}, output: "x" })).toBeNull();
  });

  it("returns null when the tool name is not a recognized command tool", () => {
    expect(model({ name: "web_search", args: { command: "ls" }, output: "" })).toBeNull();
  });

  it("allows a missing/empty name (fromCard fallback path has no name)", () => {
    const result = model({ args: { command: "ls" }, output: "" });
    expect(result?.command).toBe("ls");
  });

  it("builds a full model with command, status, and trimmed output", () => {
    const result = model({
      name: "bash",
      args: { command: "npm test" },
      output: "running tests...\n(Command exited with code 0)\n\n",
      isError: false,
    });
    expect(result).toEqual({
      command: "npm test",
      status: { kind: "ok", code: 0, text: "退出码 0" },
      output: "running tests...\n(Command exited with code 0)",
    });
  });

  it("recognizes each allowlisted command tool name", () => {
    for (const name of ["exec", "bash", "shell", "run_command", "terminal"]) {
      expect(model({ name, args: { command: "x" }, output: "" })).not.toBeNull();
    }
  });

  it("is case-insensitive on the tool name", () => {
    expect(model({ name: "BASH", args: { command: "x" }, output: "" })).not.toBeNull();
  });

  it("passes the plainText dependency through to both status and output", () => {
    const spy: PlainTextFn = (value) => String(value).toUpperCase();
    const result = model({ name: "exec", args: { command: "ls" }, output: "hello" }, spy);
    expect(result?.output).toBe("HELLO");
  });
});
