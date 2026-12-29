import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(join(import.meta.dirname, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = read("998-drawer-over-settings.css");

describe("998-drawer-over-settings boot stylesheet", () => {
  it("lets the sidebar drawer show over the settings page only while it is open", () => {
    expect(css).toContain("@media (max-width: 1100px)");
    expect(css).toContain("html:has(.shell--nav-drawer-open)");
    expect(css).toContain("#laolao-user-settings, #pinkie-native-user-settings");
    expect(css).toContain("clip-path: inset(0 0 0 min(86vw, 320px))");
    expect(css).toContain("pointer-events: none");
  });

  it("matches the drawer width it makes room for", () => {
    expect(read("../layout.mobile.css")).toContain("width: min(86vw, 320px)");
  });
});
