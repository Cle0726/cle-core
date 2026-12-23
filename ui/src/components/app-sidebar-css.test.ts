import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const marker = "/* K6 native sidebar parity.";
const styles = ["../styles/chat/sidebar.css", "../styles/sidebar-surface.css"]
  .map((path) => readFileSync(new URL(path, import.meta.url), "utf8").split(marker)[1] ?? "")
  .join("\n");

describe("K6 native sidebar stylesheet ownership", () => {
  it("keeps new rules free of forced priority and unsupported color functions", () => {
    expect(styles).not.toMatch(/!important|light-dark\(/u);
    expect(styles).toContain('html:is([data-theme-mode="dark"], [data-theme="dark"])');
  });

  it("only applies the managed project and public toast rules to native-owned nodes", () => {
    expect(styles).toContain("[data-k6-sidebar-native].laolao-session-manager");
    expect(styles).toContain("[data-k6-sidebar-native] .laolao-project__path");
    expect(styles).toContain("[data-k6-sidebar-native] .laolao-group__label--folder::before");
    expect(styles).toContain("[data-k6-sidebar-native] .laolao-managed-button--danger");
    expect(styles).toContain(".laolao-toast[data-k6-sidebar-native] {");
    expect(styles).toContain(".laolao-toast--show[data-k6-sidebar-native] {");
    expect(styles).not.toMatch(/^\.laolao-toast(?:--show)?\s*\{/mu);
    expect(styles).not.toContain("html[data-laolao-sessions-managed]");
  });

  it("constrains project headings and cleanup actions in the actual drawer", () => {
    expect(styles).toMatch(/laolao-project > \.laolao-group__head \{\s*flex-wrap: wrap;/u);
    expect(styles).toContain("flex: 1 1 48px;");
    expect(styles).toContain("flex: 0 0 28px;");
    expect(styles).toContain("text-overflow: ellipsis;");
    expect(styles).toContain("max-width: calc(100% - 24px);");
    expect(styles).toContain("max-height: calc(100% - 24px);");
  });

  it("retains keyboard focus visibility and reduced-motion alternatives", () => {
    expect(styles).toContain("[data-k6-sidebar-native] .laolao-managed-button:focus-visible");
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(styles).toContain("animation: none;");
  });
});
