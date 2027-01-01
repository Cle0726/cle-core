// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createWorkbenchTheme } from "./workbench-theme.js";

it("resolves literal mode colors without attaching probes, and picks up the next palette", () => {
  const style = document.documentElement.style;
  const before = style.cssText;
  const { themeColors } = createWorkbenchTheme(document.createElement("div"));
  const append = vi.spyOn(document.body, "append");
  try {
    style.setProperty("--bg-elevated", "rgba(255, 253, 253, 0.52)");
    style.setProperty("--text", "#623247");
    style.setProperty("--accent", "#e94f91");
    style.setProperty("--cle-accent", "#62b4ff");
    expect(themeColors()).toMatchObject({
      dark: false,
      text: { r: 98, g: 50, b: 71, a: 1 },
      accent: { r: 233, g: 79, b: 145, a: 1 },
    });
    style.setProperty("--bg-elevated", "#181818");
    style.setProperty("--text", "rgba(240, 231, 218, 0.8)");
    expect(themeColors()).toMatchObject({ dark: true, text: { r: 240, g: 231, b: 218, a: 0.8 } });
    expect(append).not.toHaveBeenCalled();
    style.setProperty("--text", "currentColor");
    themeColors();
    expect(append).toHaveBeenCalledOnce();
  } finally {
    append.mockRestore();
    style.cssText = before;
  }
});
