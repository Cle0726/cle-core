/**
 * Pure command-header extraction logic for the Metre "command output"
 * feature, migrated from the legacy laolao-metre-cmdout.js injection:
 * `parseArgs()`, `commandOf()`, `statusOf()` and `model()` -- the
 * per-tool-call read that decides what a command header shows (the
 * command text and its running/ok/fail status) for one exec/bash/shell
 * tool invocation.
 *
 * Zero DOM, zero globals: no `document`/`window` access, no
 * `.pk-mcmd` painting, no copy-button wiring, no dom-watch
 * subscription, no mode-change listeners. All of that stays in the
 * injection -- see this module's index.ts barrel for the legacy global
 * name -> new API mapping used in the migration report.
 *
 * The injection's own text-cleanup (window.Pinkie.workbench.term.plainText,
 * shared with the R2 terminal) is passed in explicitly as the
 * `plainText` parameter rather than looked up here, so this module has
 * no dependency on global state; a self-contained fallback
 * (`ownPlainText`) is used when the caller does not supply one.
 */

/** One command invocation's resolved display status. */
export interface Status {
  kind: "" | "ok" | "fail" | "running";
  code?: number;
  text: string;
}

/** The command-header data for one exec/bash/shell tool call. */
export interface CommandModel {
  command: string;
  status: Status;
  output: string;
}

/** The minimal shape `model()` reads off one tool call + its result. */
export interface ModelInput {
  name?: string;
  args?: unknown;
  output?: unknown;
  isError?: boolean;
}

/** A text-cleanup function with the same contract as the shared R2 terminal's `plainText`. */
export type PlainTextFn = (value: unknown) => string;

const TEXT = Object.freeze({
  running: "还在后台跑",
  failed: "没成功",
  done: "跑完了",
  code: (n: number) => `退出码 ${n}`,
});

// Tool names this header applies to; matches the legacy injection's allowlist.
const COMMAND_TOOLS = /^(?:exec|bash|shell|run_command|terminal)$/i;

// Only recognize a result's status from text explicitly stating it; see the
// legacy injection's comment for why each regex is anchored where it is:
// "running" only ever appears as the *entire* output when the command was
// backgrounded, and the exit code is only ever the output's *last* line
// (anything in between is the command's own stdout/stderr).
const RUNNING_AT_START = /^Command still running \(session [\w.-]+, pid [\w/]+\)/;
const EXIT_AT_END = /(?:^|\n)[ \t]*\(?(?:Command|Process) exited with code (-?\d+)\)?\.?$/i;

/**
 * Self-contained fallback text cleanup: strips ANSI escape sequences and
 * control characters, and normalizes line endings. Used when the caller
 * does not supply a `plainText` dependency (e.g. when the shared R2
 * terminal helper is unavailable).
 */
export function ownPlainText(value: unknown): string {
  return (
    String(value || "")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, "")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/\x1b[@-_]/g, "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
  );
}

/** Parses a tool call's `arguments`/`args`/`input` value into an object, or null if it isn't one. */
export function parseArgs(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object") {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string") {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Extracts the command text from a tool call's parsed arguments: its
 * `command` or `cmd` field, joining an array of parts with spaces.
 * Returns an empty string when there is no usable command.
 */
export function commandOf(args: unknown): string {
  const parsed = parseArgs(args);
  const command = parsed && (parsed["command"] ?? parsed["cmd"]);
  if (Array.isArray(command)) {
    return command.map(String).join(" ").trim();
  }
  return typeof command === "string" ? command.trim() : "";
}

/**
 * Resolves a command's display status from its output text and the
 * tool result's `isError` flag. An explicit exit code at the end of
 * the output wins over a "still running" opening line (a truly
 * backgrounded command's output is *only* that opening line, so the
 * two never legitimately co-occur). When `isError` contradicts what
 * the text says (e.g. exit code 0 but isError is true), the status is
 * always reported as failed -- never silently overridden to success.
 * Returns an empty-kind status when nothing in the text or flag says
 * either way (no guessing).
 */
export function statusOf(
  output: unknown,
  isError: boolean | undefined,
  plainText: PlainTextFn = ownPlainText,
): Status {
  const text = plainText(output).trim();
  const failed: Status = { kind: "fail", text: TEXT.failed };

  const exit = EXIT_AT_END.exec(text);
  if (exit) {
    const code = Number(exit[1]);
    if (code === 0) {
      return isError === true ? failed : { kind: "ok", code, text: TEXT.code(code) };
    }
    return { kind: "fail", code, text: TEXT.code(code) };
  }
  if (RUNNING_AT_START.test(text)) {
    return isError === true ? failed : { kind: "running", text: TEXT.running };
  }
  if (isError === true) {
    return failed;
  }
  if (isError === false) {
    return { kind: "ok", text: TEXT.done };
  }
  return { kind: "", text: "" };
}

/**
 * Builds the command-header model for one tool call, or null when the
 * call is not a recognized command tool, or has no extractable command
 * text (the header is not shown in either case).
 */
export function model(
  input: ModelInput = {},
  plainText: PlainTextFn = ownPlainText,
): CommandModel | null {
  const { name = "", args = null, output = "", isError } = input;
  const command = commandOf(args);
  if (!command) {
    return null;
  }
  if (name && !COMMAND_TOOLS.test(String(name).trim())) {
    return null;
  }
  return {
    command,
    status: statusOf(output, isError, plainText),
    output: plainText(output).replace(/\n+$/, ""),
  };
}
