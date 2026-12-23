/**
 * K8 §3.6 S4: static redaction validator + JSONL replay scaffold for
 * agents-bridge recordings. No product code is touched: the rules below
 * mirror the credential-field policy in `./index.ts` (K8-0 SENSITIVE_KEY)
 * and deliberately err on the side of reporting suspicious fields.
 *
 * A recording is newline-delimited JSON objects. Each line may be an adapter
 * event (`kind` + `threadId` + arbitrary fields) or a metadata line with a
 * `type` of `"meta"`. The validator only inspects field names and string
 * values; it never calls a gateway or an external provider.
 *
 * In addition to credential-shaped keys/values, every string value —
 * including values embedded in log messages, commands, or URIs, and values
 * nested inside arrays and objects — is scanned for personal filesystem
 * paths (macOS/Linux home directories, Windows user-profile paths, and
 * tilde-relative home paths) so a recording cannot leak the machine's real
 * directory layout (K8-6).
 */

export const CREDENTIAL_TOKEN_KEY =
  /(?:^|_|-)(?:access|refresh|id|api|auth|bearer|session|private|secret)?[_-]?tokens?(?:[_-]?value)?$|(?:^|_)token(?:_value)?$/i;
export const SENSITIVE_KEY =
  /secret|password|passwd|credential|(?:api|private)[_-]?key|authorization|cookie|bearer/i;

/** Token-usage counters are not credentials, even though their names contain "token". */
export const NON_CREDENTIAL_TOKEN_KEYS = new Set([
  "tokenUsage",
  "turnTokenUsage",
  "inputTokens",
  "outputTokens",
  "tokensUsed",
  "tokenCount",
  "cacheReadTokens",
  "cacheWriteTokens",
  "totalTokens",
]);

export type RedactionFinding = Readonly<{
  line: number;
  path: string;
  reason: "sensitive-key" | "credential-like-value" | "personal-path";
}>;

export type RedactionReport = Readonly<{
  lines: number;
  findings: readonly RedactionFinding[];
  ok: boolean;
}>;

export function isSensitiveField(key: string): boolean {
  if (NON_CREDENTIAL_TOKEN_KEYS.has(key)) {
    return false;
  }
  return (
    SENSITIVE_KEY.test(key) ||
    CREDENTIAL_TOKEN_KEY.test(key) ||
    /(?:^|[_-])oauth2?[_-]?tokens?(?:[_-]?value)?$/i.test(key)
  );
}

const CREDENTIAL_VALUE_PATTERNS = [
  /sk-[a-z0-9_-]{16,}/i,
  /gh[pousr]_[a-z0-9]{20,}/i,
  /xox[baprs]-[a-z0-9-]{10,}/i,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /\bauthorization\s*[:=]\s*bearer[ \t]+[^\s"'<>;,]+/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /eyJ[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}/i,
];

/**
 * Personal filesystem path shapes. Each pattern requires a "boundary"
 * character (start-of-string, whitespace, quote/backtick, an opening
 * bracket, or a handful of common punctuation) immediately before the path
 * so redacted placeholders such as `<HOME>/foo` or `<WORKDIR>/bar`, and
 * ordinary identifiers, never match.
 */
const PERSONAL_PATH_PATTERNS = [
  // macOS /Users/<name>... and Linux /home/<name>..., optionally file://, file:///, or file://localhost/
  /(?:^|[\s"'`(=:,;[\]{}])(?:file:\/\/(?:localhost)?\/?)?\/+(?:Users|home)\/+[\p{L}\p{M}\p{N}._-]+(?:\/|$|[\s"'`),;\]}])/iu,
  // MSYS/WSL profile paths and file URIs with encoded user names.
  /(?:^|[\s"'`(=:,;[\]{}])\/(?:mnt\/)?[a-z]\/Users\/[^/\s"'`),;\]}]+/iu,
  /(?:^|[\s"'`(=:,;[\]{}])file:\/\/(?:localhost)?\/+(?:Users|home)\/(?:[\p{L}\p{M}\p{N}._-]|%[0-9a-f]{2})+(?:\/|$|[\s"'`),;\]}])/iu,
  // Windows drive paths with optional intermediate subpaths and single or JSON-escaped separators
  // e.g. C:\Users\alice, C:/Users/alice, F:\profiles\Users\alice\work, C:\\Users\\alice\\file
  /(?:^|[\s"'`(=:,;[\]{}])(?:file:\/\/(?:localhost)?\/?)?[A-Za-z]:[\\/]+(?:[^\\/\r\n"'<>|]+[\\/]+)*?Users[\\/]+[^\\/\s"'`),;\]}]+/i,
  // bare \Users\name or \\Users\\name without a drive letter
  /(?:^|[\s"'`(=:,;[\]{}])\\+Users\\+[^\\/\s"'`),;\]}]+/i,
  // tilde home paths like ~/.ssh/id_rsa (not CSS "a ~ b" or "~10ms")
  /(?:^|[\s"'`(=:,;[\]{}])~[\\/][\p{L}\p{M}\p{N}._-]+/u,
  // /root/... home directory
  /(?:^|[\s"'`(=:,;[\]{}])\/root(?:\/|$|[\s"'`),;\]}])/i,
];

function isPersonalPathLike(value: string): boolean {
  const withDecodedSlashes = value.replace(/\\\//g, "/");
  return PERSONAL_PATH_PATTERNS.some((pattern) => pattern.test(withDecodedSlashes));
}

/** Recursively walk JSON-shaped values and report credential-like fields/values. */
export function inspectRecord(
  value: unknown,
  path = "$",
  findings: RedactionFinding[] = [],
  line = 0,
): RedactionFinding[] {
  if (typeof value === "string") {
    // Tool output may itself be serialized JSON, including a quoted path.
    // Inspect decoded fields and separators, but replay the original record unchanged.
    if (/^\s*["{[]/.test(value)) {
      let decoded: unknown;
      try {
        decoded = JSON.parse(value);
      } catch {
        // Ordinary log text can also start with a brace; scan it below.
      }
      if (decoded !== undefined) {
        const priorFindings = findings.length;
        inspectRecord(decoded, path, findings, line);
        if (findings.length !== priorFindings) {
          return findings;
        }
      }
    }
    if (CREDENTIAL_VALUE_PATTERNS.some((pattern) => pattern.test(value))) {
      findings.push({ line, path, reason: "credential-like-value" });
    }
    if (isPersonalPathLike(value)) {
      findings.push({ line, path, reason: "personal-path" });
    }
    return findings;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => inspectRecord(item, `${path}[${index}]`, findings, line));
    return findings;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const childPath = `${path}.${key}`;
      if (isSensitiveField(key)) {
        findings.push({ line, path: childPath, reason: "sensitive-key" });
      }
      inspectRecord(child, childPath, findings, line);
    }
  }
  return findings;
}

/** Parse and validate a JSONL string. Malformed lines are reported as findings. */
export function validateJsonlRecording(jsonl: string): RedactionReport {
  const findings: RedactionFinding[] = [];
  const lines = jsonl.split(/\r?\n/).filter((line) => line.trim().length > 0);
  lines.forEach((line, index) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      findings.push({ line: index + 1, path: "$", reason: "credential-like-value" });
      return;
    }
    inspectRecord(parsed, "$", findings, index + 1);
  });
  return { lines: lines.length, findings, ok: findings.length === 0 };
}

/**
 * Replay scaffold: turn JSONL lines into an iterable of plain objects for a
 * consumer without executing any gateway action. It validates first and
 * refuses to yield if any line is suspicious.
 */
export function replayJsonlRecording(jsonl: string): Record<string, unknown>[] {
  const report = validateJsonlRecording(jsonl);
  if (!report.ok) {
    throw new Error(`recording failed redaction validation: ${report.findings.length} finding(s)`);
  }
  return jsonl
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
