// K6-19d native rich-text extras (mermaid + KaTeX). Pure rules migrated from
// super-pinkie `ui/injections/laolao-rich.js`; no DOM, no globals, no loaders.
//
// Base Markdown / code highlighting / tables already exist in cle-core
// (components/markdown.ts); charts are covered by cle-core#151. What remains
// here is mermaid theme configuration, math node classification and the
// "wide diagram" fit rule.

export type RichTheme = "day" | "night";

/** C.le. palette for mindmap branches, indexed cScale0..5 (and 6..11). */
export const RICH_PALETTE: Readonly<Record<RichTheme, readonly string[]>> = Object.freeze({
  day: Object.freeze(["#2f7bff", "#e94f91", "#c9821a", "#16956f", "#7a5cff", "#1aa3a3"]),
  night: Object.freeze(["#8ec0ff", "#ff8fbf", "#ffc56b", "#6fdcb5", "#b8a4ff", "#6ad8d8"]),
});

const NIGHT_VARS = Object.freeze({
  darkMode: true,
  background: "transparent",
  primaryColor: "#1f2540",
  primaryBorderColor: "#8ec0ff",
  primaryTextColor: "#ece3e8",
  secondaryColor: "#2a1f31",
  tertiaryColor: "#1d1a26",
  lineColor: "#7d7894",
  textColor: "#ece3e8",
  edgeLabelBackground: "#1b1622",
  clusterBkg: "#1d1a26",
  clusterBorder: "#3a3450",
});

const DAY_VARS = Object.freeze({
  darkMode: false,
  background: "transparent",
  primaryColor: "#eef4ff",
  primaryBorderColor: "#2f7bff",
  primaryTextColor: "#2a2233",
  secondaryColor: "#fdeef5",
  tertiaryColor: "#f7f4f9",
  lineColor: "#9a93ad",
  textColor: "#2a2233",
  edgeLabelBackground: "#fbf8fc",
  clusterBkg: "#f7f4f9",
  clusterBorder: "#ddd6e6",
});

/** Theme variables handed to mermaid.initialize(); scale colors expand both halves. */
export function mermaidThemeVariables(theme: RichTheme): Record<string, string | boolean | number> {
  const dark = theme === "night";
  const vars: Record<string, string | boolean | number> = {
    ...(dark ? NIGHT_VARS : DAY_VARS),
  };
  RICH_PALETTE[theme].forEach((color, index) => {
    vars[`cScale${index}`] = color;
    vars[`cScaleLabel${index}`] = dark ? "#0f1424" : "#ffffff";
    vars[`cScale${index + 6}`] = color;
    vars[`cScaleLabel${index + 6}`] = dark ? "#0f1424" : "#ffffff";
  });
  return vars;
}

/** Full mermaid.initialize() options, mirroring the injected configuration. */
export function mermaidInitOptions(theme: RichTheme): Record<string, unknown> {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    themeVariables: {
      ...mermaidThemeVariables(theme),
      fontFamily: '-apple-system, "PingFang SC", sans-serif',
      fontSize: "14px",
    },
    flowchart: { curve: "basis", padding: 12 },
    mindmap: { padding: 14 },
  };
}

/** Diagrams wider than the bubble by >25% are shown at readable size, scrollable. */
export const MERMAID_WIDE_RATIO = 1.25;
export const MERMAID_MAX_SCALE = 2.2;

export function mermaidFit(
  viewBoxWidth: number,
  available: number,
): {
  wide: boolean;
  width: number;
} {
  if (!(available > 0) || !(viewBoxWidth > 0)) {
    return { wide: false, width: 0 };
  }
  if (viewBoxWidth > available * MERMAID_WIDE_RATIO) {
    return { wide: true, width: Math.round(Math.min(viewBoxWidth, available * MERMAID_MAX_SCALE)) };
  }
  return { wide: false, width: 0 };
}

/** A math node is display-mode when it carries either block/display class. */
export function isDisplayMath(classList: readonly string[]): boolean {
  return classList.includes("pk-math--block") || classList.includes("pk-math--display");
}

/** KaTeX render options, unchanged from the injection. */
export function katexOptions(displayMode: boolean): Record<string, unknown> {
  return {
    displayMode,
    throwOnError: false,
    strict: "ignore",
    trust: false,
    output: "htmlAndMathml",
  };
}
