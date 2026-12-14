// K8 §3.3: the three external-CLI adapters used to spawn with `stderr: "ignore"`, so a
// real startup failure (not logged in, TLS/proxy error, missing binary) was swallowed.
// These helpers keep the last lines of stderr, redact anything credential-shaped, and
// bound both line count and length so a diagnostic can ride `turn.terminal`.
//
// Nothing here parses provider protocol: the diagnostic is free text for humans/logs.

import { StringDecoder } from "node:string_decoder";
import { stripVTControlCharacters } from "node:util";

/** Maximum retained stderr lines and characters per process. */
export const STDERR_MAX_LINES = 20;
export const STDERR_MAX_CHARS = 2000;
/** The diagnostic attached to a terminal event is further trimmed. */
export const DIAGNOSTIC_MAX_CHARS = 400;

const CREDENTIAL_KEY =
  "[\\w.-]*(?:api[_-]?key|private[_-]?key|authorization|token|secret|password|passwd|credential|bearer|cookie)[\\w.-]*";
const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  // Authorization header values, e.g. "Authorization: Bearer sk-…"
  [/^(authorization|proxy-authorization)\s*[:=].*$/i, "$1: [redacted]"],
  // Fail closed on nested values rather than exposing their contents.
  [new RegExp(`"(${CREDENTIAL_KEY})"\\s*:\\s*[\\[{].*$`, "gi"), '"$1":"[redacted]"'],
  // Quoted JSON keys and values, including a value whose closing quote has not arrived yet.
  [new RegExp(`"(${CREDENTIAL_KEY})"\\s*:\\s*"(?:\\\\.|[^"\\\\])*"?`, "gi"), '"$1":"[redacted]"'],
  [new RegExp(`"(${CREDENTIAL_KEY})"\\s*:\\s*[^"\\s,}\\]]+`, "gi"), '"$1":"[redacted]"'],
  // Quoted values following an unquoted key may contain spaces.
  [new RegExp(`\\b(${CREDENTIAL_KEY})\\s*[:=]\\s*"(?:\\\\.|[^"\\\\])*"?`, "gi"), '$1="[redacted]"'],
  [new RegExp(`\\b(${CREDENTIAL_KEY})\\s*[:=]\\s*'(?:\\\\.|[^'\\\\])*'?`, "gi"), "$1='[redacted]'"],
  // key=value / key: value credential fields
  [new RegExp(`\\b(${CREDENTIAL_KEY})\\s*[:=]\\s*\\S+`, "gi"), "$1=[redacted]"],
  // Well-known key shapes anywhere in the line
  [/\b(sk-[A-Za-z0-9_-]+|ghp_[A-Za-z0-9]+|eyJ[\w-]+(?:\.[\w-]*){0,2})/g, "[redacted]"],
  // Bare bearer tokens, e.g. "Bearer abc123"
  [/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
];

/** Redact credential-shaped substrings from one stderr line. */
export function redactStderrLine(line: string): string {
  let out = stripVTControlCharacters(line).replace(
    // eslint-disable-next-line no-control-regex -- stderr can carry terminal control bytes
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
    "",
  );
  for (const [pattern, replacement] of CREDENTIAL_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out.trimEnd();
}

/**
 * A bounded, deduplicated sink for one child process's stderr. `text()` returns the
 * tail that best explains a failure; it never returns more than the configured bounds.
 */
export class StderrBuffer {
  private readonly lines: string[] = [];
  private readonly decoder = new StringDecoder("utf8");
  private bytes = 0;
  private partial = "";
  private droppingLine = false;

  constructor(
    private readonly maxLines = STDERR_MAX_LINES,
    private readonly maxChars = STDERR_MAX_CHARS,
  ) {
    if (
      !Number.isSafeInteger(maxLines) ||
      maxLines < 0 ||
      !Number.isSafeInteger(maxChars) ||
      maxChars < 0
    ) {
      throw new RangeError("stderr limits must be non-negative safe integers");
    }
  }

  push(chunk: string | Buffer): void {
    const decoded = this.decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const pieces = decoded.split("\n");
    for (let index = 0; index < pieces.length; index += 1) {
      const piece = pieces[index] ?? "";
      if (!this.droppingLine) {
        if (this.partial.length + piece.length > this.maxChars) {
          // Never reveal a suffix whose credential prefix was discarded.
          this.partial = "";
          this.droppingLine = true;
        } else {
          this.partial += piece;
          this.trimRetainedForPartial();
        }
      }
      if (index < pieces.length - 1) {
        if (!this.droppingLine) {
          this.retain(redactStderrLine(this.partial.replace(/\r$/, "")));
        }
        this.partial = "";
        this.droppingLine = false;
      }
    }
  }

  private retain(line: string): void {
    if (!line) {
      return;
    }
    this.lines.push(line);
    this.bytes += line.length;
    while (this.lines.length > this.maxLines || this.bytes > this.maxChars) {
      this.bytes -= this.lines.shift()?.length ?? 0;
    }
  }

  private trimRetainedForPartial(): void {
    while (
      this.lines.length > 0 &&
      (this.lines.length + Number(Boolean(this.partial)) > this.maxLines ||
        this.bytes + this.partial.length > this.maxChars)
    ) {
      this.bytes -= this.lines.shift()?.length ?? 0;
    }
  }

  /** The retained tail, newest last, capped for use as a terminal diagnostic. */
  text(): string {
    const partial = this.droppingLine ? "" : redactStderrLine(this.partial);
    const lines = partial ? [...this.lines, partial] : [...this.lines];
    let chars = lines.reduce((total, line) => total + line.length, 0);
    while (lines.length > this.maxLines || chars > this.maxChars) {
      chars -= lines.shift()?.length ?? 0;
    }
    const joined = lines.join("\n");
    return joined.length > DIAGNOSTIC_MAX_CHARS
      ? joined.slice(joined.length - DIAGNOSTIC_MAX_CHARS)
      : joined;
  }

  get size(): number {
    return Math.min(this.maxLines, this.lines.length + Number(Boolean(this.partial)));
  }
}

/** Attach a bounded sink to a piped child.stderr, ignoring later stream errors. */
export function captureStderr(stderr: NodeJS.ReadableStream | null | undefined): StderrBuffer {
  const buffer = new StderrBuffer();
  if (!stderr) {
    return buffer;
  }
  stderr.on("data", (chunk: string | Buffer) => buffer.push(chunk));
  stderr.on("error", () => {
    /* a stderr stream error must never break the protocol reader */
  });
  return buffer;
}
