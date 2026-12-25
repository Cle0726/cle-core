import { describe, expect, it } from "vitest";
import { terminalTheme, workbenchTerminalTheme } from "./terminal-theme.ts";

const day = {
  dark: false,
  bg: { r: 241.05, g: 241.05, b: 241.05 },
  text: { r: 53, g: 39, b: 57 },
  accent: { r: 217, g: 80, b: 141 },
  cle: { r: 74, g: 144, b: 226 },
};
const night = { ...day, dark: true, bg: { r: 30.6, g: 22.88, b: 35.08 } };

describe("workbench terminal palette", () => {
  it("ports the legacy rounded CSS-derived base, selection and all sixteen ANSI colors", () => {
    expect(workbenchTerminalTheme(day)).toEqual({
      background: "#f1f1f1",
      foreground: "#352739",
      cursor: "#d9508d",
      cursorAccent: "#f1f1f1",
      selectionBackground: "#d9508d4d",
      black: "#3b3340",
      red: "#ff6b81",
      green: "#0f9f72",
      yellow: "#b7791f",
      blue: "#4a90e2",
      magenta: "#d9508d",
      cyan: "#0e8a96",
      white: "#5c5360",
      brightBlack: "#8a7f8c",
      brightRed: "#ff8fa0",
      brightGreen: "#7fe0bb",
      brightYellow: "#ffd98a",
      brightBlue: "#8ccaff",
      brightMagenta: "#ff9cbc",
      brightCyan: "#9be3ea",
      brightWhite: "#2a2130",
    });
    expect(workbenchTerminalTheme(night)).toEqual({
      background: "#1f1723",
      foreground: "#352739",
      cursor: "#d9508d",
      cursorAccent: "#1f1723",
      selectionBackground: "#d9508d4d",
      black: "#2a2130",
      red: "#ff6b81",
      green: "#5fd3a8",
      yellow: "#f6c76f",
      blue: "#4a90e2",
      magenta: "#d9508d",
      cyan: "#7bd3dd",
      white: "#e9e2e7",
      brightBlack: "#6f6070",
      brightRed: "#ff8fa0",
      brightGreen: "#7fe0bb",
      brightYellow: "#ffd98a",
      brightBlue: "#8ccaff",
      brightMagenta: "#ff9cbc",
      brightCyan: "#9be3ea",
      brightWhite: "#ffffff",
    });
  });
  it("does not change the application's independent terminal panel palette", () => {
    workbenchTerminalTheme(day);
    expect(terminalTheme("light")).toMatchObject({ background: "#f7f8fa", red: "#ff6b6b" });
    workbenchTerminalTheme(night);
    expect(terminalTheme("dark")).toMatchObject({ background: "#0e1015", red: "#ff6b6b" });
  });
});
