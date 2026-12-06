// Pure text redaction for Metre session exports. No DOM, no I/O, no
// third-party dependencies. Strips common credential/secret shapes out of
// free-text content before it leaves the browser as an exported file.
//
// Deliberately does NOT inspect or drop any structured field by name --
// it only ever rewrites matched substrings inside string content. That is
// what keeps token *usage* accounting fields (`tokenUsage`,
// `turnTokenUsage`) safe: those are numeric cost/telemetry counters, not
// secrets, and callers (see session-export.ts) route around this function
// for those two keys so they always survive redaction untouched (lesson
// from #847, #170, #173).
//
// Note: the backslash-exclusion inside the first pattern's character class
// is written as the hex escape \x5c rather than a literal doubled
// backslash, to avoid editor/pipeline tooling that mangles consecutive
// backslash pairs. \x5c is the backslash character (0x5c) itself.

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD)\b\s*[=:]\s*(["']?)([^\s"'\x5c]+)\1/g,
  /[?&](?:access[-_]?token|auth[-_]?token|hook[-_]?token|refresh[-_]?token|api[-_]?key|client[-_]?secret|token|key|secret|password|pass|passwd|auth|signature)=([^&\s"'<>]+)/gi,
  /"(?:apiKey|token|secret|password|passwd|accessToken|refreshToken)"\s*:\s*"([^"]+)"/g,
  /Authorization\s*[:=]\s*Bearer\s+([A-Za-z0-9._\-+=]+)/g,
  /\bBearer\s+([A-Za-z0-9._\-+=]{18,})\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(sk-[A-Za-z0-9_-]{8,})\b/g,
  /\b(ghp_[A-Za-z0-9]{20,})\b/g,
  /\b(github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\b(xapp-[A-Za-z0-9-]{10,})\b/g,
  /\b(AIza[0-9A-Za-z\-_]{20,})\b/g,
  /\b(npm_[A-Za-z0-9]{10,})\b/g,
];

function maskToken(token: string): string {
  if (token.length < 10) {
    return "***";
  }
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

function redactPemBlock(block: string): string {
  const lines = block.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) {
    return "***";
  }
  return `${lines[0]}\n...redacted...\n${lines[lines.length - 1]}`;
}

function redactMatch(match: string, groups: readonly string[]): string {
  if (match.includes("PRIVATE KEY-----")) {
    return redactPemBlock(match);
  }
  const token = groups.findLast((value) => typeof value === "string" && value.length > 0) ?? match;
  const masked = maskToken(token);
  return token === match ? masked : match.replace(token, masked);
}

/**
 * Redacts likely credentials/secrets out of free-text content. Pure
 * string -> string; same input always yields the same output. Text that
 * contains no recognizable secret shape passes through byte-for-byte
 * unchanged, including ordinary Chinese prose.
 */
export function redactSensitiveText(text: string): string {
  let next = text;
  for (const pattern of SECRET_PATTERNS) {
    next = next.replace(pattern, (...args: string[]) => redactMatch(args[0] ?? "", args.slice(1, -2)));
  }
  return next;
}
