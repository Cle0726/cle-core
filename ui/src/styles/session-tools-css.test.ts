import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const cssUrl = path.resolve(here, "boot/745-session-tools.css");
const stylesUrl = path.resolve(here, "../styles.css");
const registryUrl = path.resolve(here, "../boot/registry.ts");

describe("styles/boot/745-session-tools.css (laolao-session-tools.css)", () => {
  const text = readFileSync(cssUrl, "utf8");

  it("has no !important and no :host-context()", () => {
    expect(text).not.toContain("!important");
    expect(text).not.toContain(":host-context");
  });

  it("keeps the two forced rules at id-level specificity", () => {
    expect(text).toContain(
      "html:not(#p1):not(#p2):not(#p3) .sidebar.sidebar--collapsed .pinkie-temp-entry { display:none }",
    );
    expect(text).toContain(
      "html:not(#p1):not(#p2):not(#p3) aside.sidebar .sidebar-nav .nav-item--home,",
    );
  });

  it("paints floating panels opaque, not with the translucent skin --card", () => {
    const rule = (selector: string) =>
      text.split("\n").find((line) => line.startsWith(`${selector} {`)) ?? "";
    expect(rule(".pinkie-outline")).toContain("background:var(--pt-float)");
    expect(rule(".pinkie-mention")).toContain("background:var(--pt-float)");
    expect(rule(".pinkie-style-menu")).toContain("background:var(--pt-float)");
    const floats = [...text.matchAll(/--pt-float:([^;}]+)/g)].map((m) => m[1].trim());
    expect(floats).toEqual(["#fffafc", "#2a2027", "#2a2027"]);
    // Upstream dark themes without the Pinkie night flag get the dark panel too.
    expect(rule('html:is([data-theme="dark"], [data-theme-mode="dark"])')).toBe(
      'html:is([data-theme="dark"], [data-theme-mode="dark"]) { --pt-float:#2a2027 }',
    );
    expect(text).not.toContain("html[data-pinkie-night] .pinkie-style-menu");
  });

  it("keeps the 目录 button on one line when the narrow top bar squeezes it", () => {
    // kreview4 ②: at 820px .topnav-shell__actions gets min-width:0 and folded 目录 into two lines.
    const rule = text.split("\n").find((line) => line.startsWith(".pinkie-outline-btn {")) ?? "";
    expect(rule).toContain("flex:none");
    expect(rule).toContain("white-space:nowrap");
  });

  it("sizes only tagged paste chips and lifts their preview above the input box", () => {
    // kreview4 ①: the 180×60 upstream file chip truncated 「粘贴的文字 · 1,250 字」, and the skin
    // grid put it in the toolbar row, where the shared toast (#468) covered its lower half.
    const chip =
      'html:not([data-laolao-mode="metre"]) .agent-chat__input .chat-attachment-thumb--file[data-pinkie-paste] {';
    const rule = text.split("\n").find((line) => line.startsWith(chip)) ?? "";
    expect(rule).toContain("width:max-content");
    expect(rule).toContain("max-width:min(360px,100%)");
    expect(rule).toContain("height:28px");
    // The preview row moves above row 1 (the input box): an implicit row before the grid.
    const lift =
      'html:not([data-laolao-plain-composer]):not([data-laolao-mode="metre"]) .agent-chat__input > .chat-attachments-preview:has(> .chat-attachment-thumb--file[data-pinkie-paste]) {';
    const row = text.split("\n").find((line) => line.startsWith(lift)) ?? "";
    expect(row).toContain("grid-row:-2 / -1");
    expect(row).toContain("grid-column:1 / -1");
    // The shared toast keeps its #468 position.
    expect(text).not.toContain(".laolao-toast");
    // Untagged file chips (user-attached files) keep the upstream size.
    expect(text).not.toMatch(/\.chat-attachment-thumb--file(?!\[data-pinkie-paste\])[^{]*\{/u);
  });

  it("is auto-imported from styles/boot, not hand-imported by styles.css", () => {
    expect(readFileSync(registryUrl, "utf8")).toContain('import.meta.glob("../styles/boot/*.css"');
    expect(readFileSync(stylesUrl, "utf8")).not.toContain("session-tools.css");
  });
});
