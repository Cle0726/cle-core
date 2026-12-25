// Maps the Control UI light/dark surfaces onto the terminal's 16-color theme.
import type { CreateGhosttyTerminalOptions } from "@openclaw/libterminal/browser";

export type TerminalTheme = NonNullable<
  NonNullable<CreateGhosttyTerminalOptions["terminalOptions"]>["theme"]
>;

// ANSI palette tuned to sit on the Control UI's near-black / near-white surfaces.
// Shared 8 + bright 8; foreground/background/cursor are overridden per mode below.
const ANSI = {
  black: "#1b1e26",
  red: "#ff6b6b",
  green: "#4ec9a8",
  yellow: "#e5c07b",
  blue: "#5aa2ff",
  magenta: "#c586c0",
  cyan: "#56b6c2",
  white: "#d7dae0",
  brightBlack: "#5c6370",
  brightRed: "#ff8787",
  brightGreen: "#6fd7bd",
  brightYellow: "#f0d197",
  brightBlue: "#7cb7ff",
  brightMagenta: "#d7a3d4",
  brightCyan: "#7bd3dd",
  brightWhite: "#ffffff",
} as const;

/** Builds the terminal theme for the given Control UI color mode. */
export function terminalTheme(mode: "dark" | "light"): TerminalTheme {
  if (mode === "light") {
    return {
      ...ANSI,
      background: "#f7f8fa",
      foreground: "#1b1e26",
      cursor: "#1b1e26",
      cursorAccent: "#f7f8fa",
      selectionBackground: "rgba(90, 162, 255, 0.30)",
      black: "#3a3f4b",
      white: "#1b1e26",
    };
  }
  return {
    ...ANSI,
    background: "#0e1015",
    foreground: "#d7dae0",
    cursor: "#ff5c5c",
    cursorAccent: "#0e1015",
    selectionBackground: "rgba(90, 162, 255, 0.32)",
  };
}

/** RGB channels derived from the workbench's actual shell variables. */
type Rgb = { r: number; g: number; b: number };
export interface WorkbenchThemeColors {
  bg: Rgb;
  text: Rgb;
  accent: Rgb;
  cle: Rgb;
  dark: boolean;
}

function hex(color: Rgb, opacity?: number): string {
  const channels = [color.r, color.g, color.b];
  if (opacity !== undefined) {
    channels.push(opacity * 255);
  }
  return "#" + channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("");
}

/** Legacy C.le. palette for the workbench only, derived at terminal-open time. */
export function workbenchTerminalTheme(colors: WorkbenchThemeColors) {
  const { dark, bg, text, accent, cle } = colors;
  const background = hex(bg);
  const cursor = hex(accent);
  return {
    background,
    foreground: hex(text),
    cursor,
    cursorAccent: background,
    selectionBackground: hex(accent, 0.3),
    black: dark ? "#2a2130" : "#3b3340",
    red: "#ff6b81",
    green: dark ? "#5fd3a8" : "#0f9f72",
    yellow: dark ? "#f6c76f" : "#b7791f",
    blue: hex(cle),
    magenta: cursor,
    cyan: dark ? "#7bd3dd" : "#0e8a96",
    white: dark ? "#e9e2e7" : "#5c5360",
    brightBlack: dark ? "#6f6070" : "#8a7f8c",
    brightRed: "#ff8fa0",
    brightGreen: "#7fe0bb",
    brightYellow: "#ffd98a",
    brightBlue: "#8ccaff",
    brightMagenta: "#ff9cbc",
    brightCyan: "#9be3ea",
    brightWhite: dark ? "#ffffff" : "#2a2130",
  } satisfies TerminalTheme;
}
