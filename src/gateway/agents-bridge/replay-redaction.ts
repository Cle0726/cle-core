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
 */

export const CREDENTIAL_TOKEN_KEY =
  /(?:^|_|-)(?:access|refresh|id|api|auth|bearer|session|private|secret)?_?tokens?(?:_?value)?$|(?:^|_)token(?:_value)?$/i;
export const SENSITIVE_KEY =
  /secret|password|passwd|credential|api[_-]?key|authorization|cookie|bearer/i;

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
  return SENSITIVE_KEY.test(key) || CREDENTIAL_TOKEN_KEY.test(key);
}

const CREDENTIAL_VALUE_PATTERNS = [
  /sk-[a-z0-9_-]{16,}/i,
  /gh[pousr]_[a-z0-9]{20,}/i,
  /xox[baprs]-[a-z0-9-]{10,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /eyJ[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}/i,
];

// Backslash runs also cover paths embedded as JSON-escaped text inside a value.
// Preserve the prefix and separators, replacing only the home-directory name.
const WINDOWS_HOME_PATH =
  /\b[a-z]:[\\/]+(?:[^\\/\r\n"'<>|]+[\\/]+)*?users[\\/]+([^\\/\r\n"'<>|]+)/gi;
const POSIX_HOME_PATH = /\/(?:Users|home)\/([^/\\\r\n"'<>|]+)/g;

export function redactPersonalPaths(value: string): string {
  const redact = (match: string, username: string) =>
    `${match.slice(0, -username.length)}[redacted]`;
  return value.replace(WINDOWS_HOME_PATH, redact).replace(POSIX_HOME_PATH, redact);
}

/** Recursively walk JSON-shaped values and report sensitive fields and values. */
export function inspectRecord(
  value: unknown,
  path = "$",
  findings: RedactionFinding[] = [],
  line = 0,
): RedactionFinding[] {
  if (typeof value === "string") {
    if (CREDENTIAL_VALUE_PATTERNS.some((re) => re.test(value))) {
      findings.push({ line, path, reason: "credential-like-value" });
    }
    if (redactPersonalPaths(value) !== value) {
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
      const redactedKey = redactPersonalPaths(key);
      const childPath = `${path}.${redactedKey}`;
      if (redactedKey !== key) {
        findings.push({ line, path: childPath, reason: "personal-path" });
      }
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
