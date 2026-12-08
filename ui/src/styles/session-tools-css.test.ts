import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const cssUrl = path.resolve(here, "session-tools.css");
const stylesUrl = path.resolve(here, "../styles.css");

describe("session-tools.css (laolao-session-tools.css)", () => {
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

  it("is imported by styles.css", () => {
    expect(readFileSync(stylesUrl, "utf8")).toContain('@import "./styles/session-tools.css";');
  });
});
