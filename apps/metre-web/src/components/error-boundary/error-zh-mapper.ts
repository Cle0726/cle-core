// Pure error classification and Chinese user-facing mapping (K8-3-FRONTEND-DESIGN.md
// §5.3 L341: "无英文原始报错/堆栈/未翻译字段"). Every network timeout, disconnect, auth
// failure, rate limit, protocol mismatch, and unknown exception is mapped to a clear
// Chinese title plus an actionable suggestion, and any raw stack trace, file path, or
// credential-shaped field is stripped and replaced with a placeholder before the text
// is ever allowed to reach the main UI or a copy-to-clipboard action.
//
// Zero DOM, zero gateway access, zero third-party brand names. The Lit component in
// `components/error-boundary/metre-error-card.ts` only renders the model this module
// produces and forwards retry/copy intent as a `CustomEvent`; it holds no decision
// logic of its own so every branch here -- including the leak-prevention regexes --
// is unit-testable without a DOM.

export type ErrorCategory =
  | "network-timeout"
  | "disconnected"
  | "auth-expired"
  | "rate-limited"
  | "protocol-mismatch"
  | "unknown";

export interface RawErrorInput {
  readonly name?: string;
  readonly code?: string | number;
  readonly message?: string;
  readonly stack?: string;
}

export interface UserFacingError {
  readonly category: ErrorCategory;
  readonly title: string;
  readonly suggestion: string;
  /** Stack/path/credential-scrubbed single-line technical detail, safe to display or copy. */
  readonly sanitizedDetail: string;
  /** True when sanitization actually redacted or removed something from the raw input. */
  readonly wasRedacted: boolean;
}

const AUTH_CODES: ReadonlySet<string> = new Set(["401", "403", "auth"]);
const TIMEOUT_CODES: ReadonlySet<string> = new Set(["408", "504", "etimedout"]);
const RATE_LIMIT_CODES: ReadonlySet<string> = new Set(["429", "usage_limit"]);

function normalizedCode(input: RawErrorInput): string | null {
  if (input.code === undefined || input.code === null) {
    return null;
  }
  return String(input.code).trim().toLowerCase();
}

/**
 * Classifies a raw error into one of the six user-facing categories. An explicit
 * numeric/string `code` is checked first (most reliable signal); otherwise falls
 * back to keyword matching on `name`/`message`. Order matters: auth and rate-limit
 * keywords are checked before the broader network/disconnect ones so e.g. an
 * "unauthorized" message is never miscategorized as a generic network failure.
 */
export function classifyError(input: RawErrorInput): ErrorCategory {
  const code = normalizedCode(input);
  if (code !== null) {
    if (AUTH_CODES.has(code)) {
      return "auth-expired";
    }
    if (RATE_LIMIT_CODES.has(code)) {
      return "rate-limited";
    }
    if (TIMEOUT_CODES.has(code)) {
      return "network-timeout";
    }
  }

  const haystack = `${input.name ?? ""} ${input.message ?? ""}`.toLowerCase();

  if (/\b401\b|\b403\b|unauthorized|forbidden|token expired|auth expired|not authenticated|登录状态|鉴权失效/.test(haystack)) {
    return "auth-expired";
  }
  if (/\b429\b|rate limit|too many requests|限流|请求过于频繁/.test(haystack)) {
    return "rate-limited";
  }
  if (/protocol|unexpected frame|version mismatch|unknown frame kind|schema mismatch|协议不匹配/.test(haystack)) {
    return "protocol-mismatch";
  }
  if (/timeout|timed out|etimedout|deadline exceeded|超时/.test(haystack)) {
    return "network-timeout";
  }
  // Keep specific text classifications above; only exact structured disconnect
  // codes get the same fallback as their existing free-text equivalents.
  if (
    code === "network" ||
    code === "econnreset" ||
    code === "econnrefused" ||
    /econnrefused|econnreset|disconnected|connection closed|socket hang up|network error|offline|网络错误|断线|连接已断开|已断开连接/.test(
      haystack,
    )
  ) {
    return "disconnected";
  }
  return "unknown";
}

const TITLE_SUGGESTION: Readonly<Record<ErrorCategory, { readonly title: string; readonly suggestion: string }>> = {
  "network-timeout": { title: "网络请求超时", suggestion: "请检查网络连接后重试" },
  disconnected: { title: "网关连接已断开", suggestion: "已自动尝试恢复连接，也可点击重试" },
  "auth-expired": { title: "登录状态已失效", suggestion: "请重新登录后再试" },
  "rate-limited": { title: "请求过于频繁", suggestion: "请稍候片刻再重试" },
  "protocol-mismatch": { title: "版本协议不匹配", suggestion: "请刷新页面以获取最新版本" },
  unknown: { title: "发生未知错误", suggestion: "请重试，若持续出现请联系管理员" },
};

export function titleFor(category: ErrorCategory): string {
  return TITLE_SUGGESTION[category].title;
}

export function suggestionFor(category: ErrorCategory): string {
  return TITLE_SUGGESTION[category].suggestion;
}

const REPLACEMENT_LABEL = "[凭证已脱敏]";
const PATH_REPLACEMENT_LABEL = "[路径已脱敏]";
const FALLBACK_DETAIL = "无可用详情";

// A stack frame line, e.g. a line starting with optional whitespace then "at " followed
// by a call site and location -- dropped wholesale, path and all.
const STACK_FRAME_LINE = /^[ \t]*at[ \t]+.+$/gm;

// A labelled credential field such as a bearer/authorization header, an api key, or a
// password assignment (key, then ":" or "=", then a value run with no whitespace).
// Matches the keyword plus everything up to the next whitespace/comma/semicolon/closing
// bracket so the value itself is never retained in the sanitized output.
// Consume the scheme and value together before the single-value field pass.
const AUTHORIZATION_HEADER = /\bauthorization[ \t]*[:=][ \t]*(?:bearer|basic)[ \t]+[^\s,;)\]]+/gi;
const LABELLED_CREDENTIAL_FIELD =
  /\b(?:bearer|authorization|token|api[_-]?key|apikey|secret|password|pwd)\b\s*[:=]\s*[^\s,;)\]]+/gi;

// A bare credential-shaped run even without a labelling keyword: common vendor API key
// prefixes, AWS-style access key ids, or any long (>=24 chars) run of base64/hex-alphabet
// characters that is extremely unlikely to be ordinary prose.
const BARE_CREDENTIAL_SHAPED_RUN = /\b(?:[A-Za-z]{2,4}-[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{12,}|[A-Za-z0-9+/_-]{24,})\b/g;

// A Windows-style absolute path (drive letter, colon, backslash-separated segments).
const WINDOWS_PATH = /[A-Za-z]:\\(?:[^\s\\:*?"<>|]+\\)*[^\s\\:*?"<>|]+/g;

// A Unix-style absolute path with at least one separator.
const UNIX_PATH = /\/(?:[\w.-]+\/)+[\w.-]*/g;

/**
 * Strips every stack frame line, file path, and credential-shaped field from a raw
 * error's message and stack, collapses what remains to one line, and falls back to a
 * generic placeholder if nothing safe survives. Order matters: stack frames (which
 * themselves contain paths) are dropped first, then labelled credential fields, then
 * bare credential-shaped runs, then any remaining bare paths -- so a labelled
 * credential inside a stack frame can never slip through as a "leftover path".
 */
function sanitize(input: RawErrorInput): { readonly text: string; readonly redacted: boolean } {
  const raw = [input.message ?? "", input.stack ?? ""].filter((part) => part.length > 0).join(" ");
  if (raw.trim().length === 0) {
    return { text: FALLBACK_DETAIL, redacted: false };
  }

  // Redaction is tracked via the `replace()` callback's return value rather than a
  // separate `.test()` call on these module-level `/g` regexes. `RegExp#test()` on a
  // global regex advances and keeps `lastIndex` between calls, so a prior call's
  // leftover `lastIndex` could make a later `.test()` on different input silently
  // skip a real match (a false `wasRedacted: false`). `replace()` can't leak state
  // that way: the global-flag `Symbol.replace` algorithm always resets `lastIndex`
  // to 0 before it scans.
  let redacted = false;
  const markRedacted = (replacement: string) => {
    redacted = true;
    return replacement;
  };

  // Paths are redacted before the bare credential-shaped-run pass. The bare-run
  // character class (`[A-Za-z0-9+/_-]{24,}`) includes `/`, so a sufficiently long
  // Unix path (e.g. "/home/someone/secrets/config.json") would otherwise satisfy
  // it and get swallowed as a "credential", leaving a mangled partial path instead
  // of a clean path redaction. Redacting the more specific, structural path pattern
  // first avoids that, and can never let a real credential leak either way since a
  // path match is replaced wholesale regardless of which regex claims it.
  let text = raw.replace(STACK_FRAME_LINE, () => markRedacted(" "));
  text = text.replace(AUTHORIZATION_HEADER, () => markRedacted(REPLACEMENT_LABEL));
  text = text.replace(LABELLED_CREDENTIAL_FIELD, () => markRedacted(REPLACEMENT_LABEL));
  text = text
    .replace(WINDOWS_PATH, () => markRedacted(PATH_REPLACEMENT_LABEL))
    .replace(UNIX_PATH, () => markRedacted(PATH_REPLACEMENT_LABEL));
  text = text.replace(BARE_CREDENTIAL_SHAPED_RUN, () => markRedacted(REPLACEMENT_LABEL));

  const collapsed = text.replace(/\s+/gu, " ").trim();
  return { text: collapsed.length > 0 ? collapsed : FALLBACK_DETAIL, redacted };
}

export function sanitizeDiagnosticSummary(input: RawErrorInput): string {
  return sanitize(input).text;
}

/** True when `sanitizeDiagnosticSummary` would actually redact or remove something from this input. */
export function wouldRedact(input: RawErrorInput): boolean {
  return sanitize(input).redacted;
}

/** Classifies and maps a raw error to its full user-facing, leak-safe model in one call. */
export function mapError(input: RawErrorInput): UserFacingError {
  const category = classifyError(input);
  const { text, redacted } = sanitize(input);
  return {
    category,
    title: titleFor(category),
    suggestion: suggestionFor(category),
    sanitizedDetail: text,
    wasRedacted: redacted,
  };
}
