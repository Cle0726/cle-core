// K8 §3.3: the three external-CLI adapters used to spawn with `stderr: "ignore"`, so a
// real startup failure (not logged in, TLS/proxy error, missing binary) was swallowed.
// These helpers keep the last lines of stderr, redact anything credential-shaped, and
// bound both line count and length so a diagnostic can ride `turn.terminal`.
//
// Nothing here parses provider protocol: the diagnostic is free text for humans/logs.

/** Maximum retained stderr lines and characters per process. */
export const STDERR_MAX_LINES = 20;
export const STDERR_MAX_CHARS = 2000;
/** The diagnostic attached to a terminal event is further trimmed. */
export const DIAGNOSTIC_MAX_CHARS = 400;

const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  // Authorization header values, e.g. "Authorization: Bearer sk-…"
  [/^(authorization|proxy-authorization)\s*[:=].*$/i, "$1: [redacted]"],
  // key=value / key: value credential fields
  [
    /\b([\w.-]*(?:api[_-]?key|token|secret|password|passwd|credential|bearer|cookie)[\w.-]*)\s*[:=]\s*\S+/gi,
    "$1=[redacted]",
  ],
  // Well-known key shapes anywhere in the line
  [
    /\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/g,
    "[redacted]",
  ],
  // Bare bearer tokens, e.g. "Bearer abc123"
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]"],
];

/** Redact credential-shaped substrings from one stderr line. */
export function redactStderrLine(line: string): string {
  // eslint-disable-next-line no-control-regex -- stderr can carry terminal control bytes
  let out = line.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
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
  private bytes = 0;

  constructor(
    private readonly maxLines = STDERR_MAX_LINES,
    private readonly maxChars = STDERR_MAX_CHARS,
  ) {}

  push(chunk: string | Buffer): void {
    for (const raw of String(chunk).split(/\r?\n/)) {
      const line = redactStderrLine(raw);
      if (!line) {
        continue;
      }
      this.lines.push(line);
      this.bytes += line.length;
      while (this.lines.length > this.maxLines || this.bytes > this.maxChars) {
        this.bytes -= this.lines.shift()?.length ?? 0;
      }
    }
  }

  /** The retained tail, newest last, capped for use as a terminal diagnostic. */
  text(): string {
    const joined = this.lines.join("\n");
    return joined.length > DIAGNOSTIC_MAX_CHARS
      ? joined.slice(joined.length - DIAGNOSTIC_MAX_CHARS)
      : joined;
  }

  get size(): number {
    return this.lines.length;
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
