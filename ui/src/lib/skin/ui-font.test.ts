// @vitest-environment node
// Control UI tests cover the font half of the legacy laolao-platform-surface.css (ui-font.css).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { auditSkinCssInvariants, checkCssBraceBalance } from "./skin-catalog.ts";

function resolveUiPath(relative: string): string {
  const fromRepoRoot = path.resolve(process.cwd(), "ui", relative);
  if (existsSync(fromRepoRoot)) {
    return fromRepoRoot;
  }
  const fromUiRoot = path.resolve(process.cwd(), relative);
  if (existsSync(fromUiRoot)) {
    return fromUiRoot;
  }
  throw new Error(`Could not resolve "${relative}" from cwd ${process.cwd()}`);
}

const css = readFileSync(resolveUiPath("src/styles/ui-font.css"), "utf8");
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, "");

function declaration(name: string): string | undefined {
  const match = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(cssNoComments);
  return match?.[1].replace(/\s+/g, " ").trim();
}

describe("ui-font.css", () => {
  it("has balanced braces and no override flags, light-dark() or JS globals", () => {
    expect(checkCssBraceBalance(css).balanced).toBe(true);
    const audit = auditSkinCssInvariants(css);
    expect(audit.importantCount).toBe(0);
    expect(audit.lightDarkCount).toBe(0);
    expect(audit.forbiddenGlobalCount).toBe(0);
  });

  it("declares the bundled Pinkie UI face from the installer font path", () => {
    const face = /@font-face\s*\{([^}]*)\}/.exec(cssNoComments)?.[1] ?? "";
    expect(face).toContain('font-family: "Pinkie UI"');
    expect(face).toContain('url("/fonts/PinkieUI-NotoSansSC.woff2") format("woff2")');
    expect(face).toContain("font-display: swap");
    expect(face).toContain("font-weight: 100 900");
  });

  it("puts Pinkie UI first with system Chinese sans-serif fallbacks", () => {
    const stack = declaration("--pinkie-ui-font");
    expect(stack).toBe(
      '"Pinkie UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
    );
  });

  it("routes the base font token and body through --cle-sans", () => {
    expect(declaration("--cle-sans")).toBe("var(--pinkie-ui-font)");
    expect(declaration("--font-body")).toBe("var(--cle-sans)");
    expect(cssNoComments).toMatch(/body\s*\{\s*font-family:\s*var\(--cle-sans\);\s*\}/);
  });

  it("keeps code blocks monospaced", () => {
    expect(cssNoComments).toMatch(
      /:is\(pre, pre code\)\s*\{\s*font-family:\s*ui-monospace, "Cascadia Code", Menlo, Consolas, monospace;/,
    );
  });

  it("relies on base.css form controls inheriting the body font", () => {
    const base = readFileSync(resolveUiPath("src/styles/base.css"), "utf8");
    expect(base).toMatch(/button,\s*input,\s*textarea,\s*select\s*\{\s*font: inherit;/);
    expect(base).toMatch(/body\s*\{[^}]*font: 400 14px\/1\.55 var\(--font-body\);/);
  });

  it("is not imported by ui/src/styles.css yet (lands with the skin import)", () => {
    const stylesCss = readFileSync(resolveUiPath("src/styles.css"), "utf8");
    expect(stylesCss).not.toContain("ui-font.css");
  });
});
