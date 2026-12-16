// Pure state and formatting helpers for the code-block view
// (apps/metre-web/src/components/code-block/). Covers language-label
// normalization, a copy-button state machine with explicit timer cleanup
// (so a disconnected component never leaks a pending revert timeout),
// line-number/word-wrap view-state toggles, overlong-code folding, and an
// HTML-escaping helper for any path that builds an HTML string from raw
// code text directly (defense in depth -- Lit's own `html` text bindings
// already auto-escape, but a clipboard "text/html" payload is built as a
// plain string, not through Lit, so it must escape explicitly to stay safe
// against code snippets containing "<script>"-shaped text).
//
// No DOM, no gateway access, no third-party brand names -- same convention
// as ../../state/connection-state.ts.

export type CopyButtonState = "idle" | "copied" | "error";

export interface CodeBlockViewState {
  readonly showLineNumbers: boolean;
  readonly wrapLines: boolean;
}

export const DEFAULT_CODE_BLOCK_VIEW_STATE: CodeBlockViewState = {
  showLineNumbers: true,
  wrapLines: false,
};

/** Flips the line-numbers gutter on/off; leaves wrapLines untouched. */
export function toggleLineNumbers(state: CodeBlockViewState): CodeBlockViewState {
  return { ...state, showLineNumbers: !state.showLineNumbers };
}

/** Flips line-wrapping on/off; leaves showLineNumbers untouched. */
export function toggleWrapLines(state: CodeBlockViewState): CodeBlockViewState {
  return { ...state, wrapLines: !state.wrapLines };
}

const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JavaScript (JSX)",
  mjs: "JavaScript",
  cjs: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TypeScript (TSX)",
  py: "Python",
  python: "Python",
  rb: "Ruby",
  ruby: "Ruby",
  go: "Go",
  golang: "Go",
  rs: "Rust",
  rust: "Rust",
  java: "Java",
  c: "C",
  cpp: "C++",
  "c++": "C++",
  cs: "C#",
  csharp: "C#",
  sh: "Shell",
  bash: "Shell",
  shell: "Shell",
  zsh: "Shell",
  ps1: "PowerShell",
  powershell: "PowerShell",
  json: "JSON",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  html: "HTML",
  css: "CSS",
  scss: "SCSS",
  md: "Markdown",
  markdown: "Markdown",
  sql: "SQL",
  php: "PHP",
  swift: "Swift",
  kt: "Kotlin",
  kotlin: "Kotlin",
  diff: "Diff",
  patch: "Diff",
  txt: "纯文本",
  text: "纯文本",
  plaintext: "纯文本",
};

/**
 * Maps a raw language token (as given by a fenced code block, case- and
 * whitespace-insensitive) to its display label. Unknown tokens pass through
 * trimmed but otherwise unchanged (callers may still be showing a label the
 * cheat sheet does not know about yet); a missing/empty token falls back to
 * the plain-text label.
 */
export function normalizeLanguageLabel(raw: string | null | undefined): string {
  if (!raw) {
    return "纯文本";
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return "纯文本";
  }
  const key = trimmed.toLowerCase();
  const knownLabel = Object.hasOwn(LANGUAGE_LABELS, key) ? LANGUAGE_LABELS[key] : undefined;
  return knownLabel ?? trimmed;
}

export interface CopyButtonTimers {
  readonly setTimeout: (callback: () => void, ms: number) => number;
  readonly clearTimeout: (handle: number) => void;
}

const DEFAULT_TIMERS: CopyButtonTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms) as unknown as number,
  clearTimeout: (handle) => clearTimeout(handle),
};

const DEFAULT_REVERT_DELAY_MS = 2000;

export interface CopyButtonControllerOptions {
  /** Caller-supplied timers so the revert delay is deterministic in tests; defaults to the real setTimeout/clearTimeout. */
  readonly timers?: CopyButtonTimers;
  /** Called whenever the state changes, so the host component can re-render. */
  readonly onStateChange?: (state: CopyButtonState) => void;
  readonly revertDelayMs?: number;
}

/**
 * Copy-button state machine: idle -> copied|error -> idle (after a revert
 * delay). Every transition into "copied"/"error" (re)schedules a single
 * revert timer, and `dispose()` cancels any pending timer outright -- call
 * it from the host's disconnectedCallback so an unmounted component never
 * leaves a dangling setTimeout behind.
 */
export class CopyButtonController {
  private readonly timers: CopyButtonTimers;
  private readonly onStateChange: (state: CopyButtonState) => void;
  private readonly revertDelayMs: number;
  private state: CopyButtonState = "idle";
  private pendingHandle: number | null = null;

  constructor(options: CopyButtonControllerOptions = {}) {
    this.timers = options.timers ?? DEFAULT_TIMERS;
    this.onStateChange = options.onStateChange ?? (() => {});
    this.revertDelayMs = options.revertDelayMs ?? DEFAULT_REVERT_DELAY_MS;
  }

  get currentState(): CopyButtonState {
    return this.state;
  }

  /** Call after a successful copy. Schedules the revert-to-idle timer. */
  markCopied(): void {
    this.transitionTo("copied");
  }

  /** Call after a failed copy attempt. Schedules the revert-to-idle timer. */
  markError(): void {
    this.transitionTo("error");
  }

  /** Cancels any pending revert timer without changing the current state. */
  dispose(): void {
    this.clearPending();
  }

  private transitionTo(next: CopyButtonState): void {
    this.clearPending();
    this.state = next;
    this.onStateChange(next);
    this.pendingHandle = this.timers.setTimeout(() => {
      this.pendingHandle = null;
      this.state = "idle";
      this.onStateChange("idle");
    }, this.revertDelayMs);
  }

  private clearPending(): void {
    if (this.pendingHandle !== null) {
      this.timers.clearTimeout(this.pendingHandle);
      this.pendingHandle = null;
    }
  }
}

/** Splits code text into lines, normalizing CRLF to LF first so line counts are platform-independent. */
export function splitCodeLines(code: string): readonly string[] {
  return code.replace(/\r\n/g, "\n").split("\n");
}

export interface CodeFoldOptions {
  /** Line count above which the block is eligible for folding. Default 40. */
  readonly threshold?: number;
  /** Lines shown when folded. Default 20. */
  readonly visibleWhenFolded?: number;
  /** Caller override to force the full, unfolded view (e.g. the user clicked "expand"). */
  readonly expanded?: boolean;
}

export interface CodeFoldResult {
  readonly visibleLines: readonly string[];
  readonly hiddenLineCount: number;
  readonly isFolded: boolean;
}

const DEFAULT_FOLD_THRESHOLD = 40;
const DEFAULT_FOLD_VISIBLE = 20;

/**
 * Folds an overlong code block down to its first `visibleWhenFolded` lines,
 * reporting how many lines are hidden so the host can render a "show N more
 * lines" affordance. Blocks at or under the threshold -- or explicitly
 * expanded -- are returned whole.
 */
export function foldCodeLines(
  lines: readonly string[],
  options: CodeFoldOptions = {},
): CodeFoldResult {
  const threshold = options.threshold ?? DEFAULT_FOLD_THRESHOLD;
  const visibleWhenFolded = options.visibleWhenFolded ?? DEFAULT_FOLD_VISIBLE;
  if (options.expanded || lines.length <= threshold) {
    return { visibleLines: lines, hiddenLineCount: 0, isFolded: false };
  }
  return {
    visibleLines: lines.slice(0, visibleWhenFolded),
    hiddenLineCount: lines.length - visibleWhenFolded,
    isFolded: true,
  };
}

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Escapes HTML-significant characters so raw code text is always safe to
 * place into an HTML string built outside of Lit's own auto-escaping
 * `html` tagged templates -- specifically the clipboard "text/html" payload
 * (see `buildCodeClipboardHtml` below), which is assembled as a plain
 * string. Lit's text-node bindings already escape on their own and do not
 * need this.
 */
export function escapeCodeForHtml(code: string): string {
  return code.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Builds the `text/html` clipboard payload for a "copy code" action: a
 * minimal `<pre><code>` wrapper carrying the normalized language label as
 * a data attribute, with both the label and the code content escaped.
 * Pairs with the plain `code` string as the `text/plain` payload so pasting
 * into a plain-text target still gets the raw, unescaped source.
 */
export function buildCodeClipboardHtml(code: string, languageLabel: string): string {
  return `<pre><code data-language="${escapeCodeForHtml(languageLabel)}">${escapeCodeForHtml(code)}</code></pre>`;
}
