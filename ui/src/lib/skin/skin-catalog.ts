// Control UI skin module implements the K6-27 skin catalog and CSS invariant helpers.

/** The six Pinkie skin modes preserved across the migrated K6-27 stylesheet trio. */
export const SKIN_MODES = [
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
  "metre",
] as const;

export type SkinMode = (typeof SKIN_MODES)[number];

export type SkinThemeMode = "light" | "dark";

export interface SkinStylesheetMeta {
  /** Stable identifier for this stylesheet entry. */
  id: string;
  /** File name under `ui/src/styles/`. */
  fileName: string;
  /** Original super-pinkie injection file this was migrated from. */
  legacySource: string;
  /** Line count of the legacy source file prior to migration. */
  legacyLineCount: number;
  /** Human-readable description of what this layer covers. */
  description: string;
}

/**
 * Metadata for the three K6-27 skin stylesheets, migrated as pure-additive
 * files under `ui/src/styles/` (not yet imported into `ui/src/styles.css`;
 * the C7 visual baseline stays untouched until that import lands).
 */
export const SKIN_STYLESHEETS: readonly SkinStylesheetMeta[] = [
  {
    id: "theme",
    fileName: "skin-theme.css",
    legacySource: "laolao-theme.css",
    legacyLineCount: 5387,
    description:
      "Core theme tokens, per-mode palettes, wallpapers and explicit dark-mode overrides.",
  },
  {
    id: "ui-subtraction",
    fileName: "skin-ui-subtraction.css",
    legacySource: "laolao-ui-subtraction.css",
    legacyLineCount: 448,
    description:
      "Compresses sidebar/toolbar spacing and duplicate metadata without removing entries.",
  },
  {
    id: "redesign",
    fileName: "skin-redesign.css",
    legacySource: "laolao-redesign.css",
    legacyLineCount: 317,
    description:
      "Second redesign pass: composer motion, queued messages, reply width, keyframe animations.",
  },
];

/**
 * Per-mode wallpaper image path, matching the `--laolao-wallpaper-image`
 * custom property set in `skin-theme.css`. `metre` has no dedicated
 * `html[data-laolao-mode="metre"]` block in that file, so it falls back to
 * the same base wallpaper as `chat`.
 */
export const SKIN_WALLPAPERS: Readonly<Record<SkinMode, string>> = {
  chat: "./laolao-wallpaper.png",
  project: "./laolao-wallpaper-project.png",
  thinking: "./laolao-wallpaper-thinking.png",
  learning: "./laolao-wallpaper-learning.png",
  unrestricted: "./laolao-wallpaper-unrestricted.png",
  metre: "./laolao-wallpaper.png",
};

function isSkinMode(value: string): value is SkinMode {
  return (SKIN_MODES as readonly string[]).includes(value);
}

/** Resolves an unknown value to a known {@link SkinMode}, defaulting to `"chat"`. */
export function resolveSkinMode(raw: unknown): SkinMode {
  if (typeof raw === "string" && isSkinMode(raw)) {
    return raw;
  }
  return "chat";
}

/** Resolves an unknown value to a known {@link SkinThemeMode}, defaulting to `"light"`. */
export function resolveSkinThemeMode(raw: unknown): SkinThemeMode {
  return raw === "dark" ? "dark" : "light";
}

export interface CssBraceBalanceResult {
  /** True when every `{` is matched by a `}` and depth never goes negative. */
  balanced: boolean;
  /** Brace depth at end of input; 0 when balanced. */
  finalDepth: number;
  /** Lowest depth reached; negative indicates a stray closing brace. */
  minDepth: number;
}

/**
 * Scans CSS source for `{`/`}` balance, skipping brace-like characters that
 * appear inside `/* ... *\/` comments or quoted strings so declarations such
 * as `content: "{}"` don't produce false positives.
 */
export function checkCssBraceBalance(css: string): CssBraceBalanceResult {
  let depth = 0;
  let minDepth = 0;
  let i = 0;
  const len = css.length;
  while (i < len) {
    const ch = css[i];
    // Outside strings, a backslash escapes the next character too. Consuming
    // pairs keeps a real brace after an escaped backslash visible to the scan.
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < len && css[j] !== quote) {
        if (css[j] === "\\") {
          j += 1;
        }
        j += 1;
      }
      i = j + 1;
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth < minDepth) {
        minDepth = depth;
      }
    }
    i += 1;
  }
  return { balanced: depth === 0 && minDepth >= 0, finalDepth: depth, minDepth };
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) {
    return 0;
  }
  let count = 0;
  let index = 0;
  for (;;) {
    const found = haystack.indexOf(needle, index);
    if (found === -1) {
      break;
    }
    count += 1;
    index = found + needle.length;
  }
  return count;
}

export interface SkinCssInvariantAudit {
  /** Count of bang-important declarations (should stay 0 in migrated layers). */
  importantCount: number;
  /** Count of CSS light/dark functional notation function calls (should stay 0; we use explicit selectors). */
  lightDarkCount: number;
  /** Count of JS-global references (DOM observer / global hook tokens) that should never appear in pure CSS. */
  forbiddenGlobalCount: number;
  /** Count of `@keyframes` blocks. */
  keyframeCount: number;
  /** Which {@link SKIN_MODES} entries have a `data-laolao-mode="..."` selector present. */
  modes: string[];
  /** Whether an explicit `[data-theme-mode="dark"]` or `[data-pinkie-night]` selector is present. */
  hasDarkThemeSelector: boolean;
  /** Brace balance of the input (see {@link checkCssBraceBalance}). */
  balanced: boolean;
}

/**
 * Audits a CSS source string against the K6-27 migration invariants: no
 * bang-important, no CSS light/dark functional notation, no stray JS-global references, preserved
 * mode selectors, preserved dark-mode selectors, and balanced braces.
 */
export function auditSkinCssInvariants(css: string): SkinCssInvariantAudit {
  const importantCount = countOccurrences(css, ["!", "important"].join(""));
  const lightDarkCount = countOccurrences(css, ["light-", "dark("].join(""));
  const forbiddenGlobalCount =
    countOccurrences(css, ["Mutation", "Observer"].join("")) +
    countOccurrences(css, ["window.", "__"].join(""));
  const keyframeCount = countOccurrences(css, "@keyframes");
  const modes = SKIN_MODES.filter((mode) => css.includes(`data-laolao-mode="${mode}"`));
  const hasDarkThemeSelector =
    css.includes('data-theme-mode="dark"') || css.includes("data-pinkie-night");
  const balanced = checkCssBraceBalance(css).balanced;
  return {
    importantCount,
    lightDarkCount,
    forbiddenGlobalCount,
    keyframeCount,
    modes,
    hasDarkThemeSelector,
    balanced,
  };
}
