/// <reference types="vite/client" />

import { expect, it } from "vitest";
import workspaceStyles from "./726-metre-workspace.css?raw";

// The CSSOM serializes each selector list, including commas in functional
// pseudo-classes and quoted attribute values. Only split top-level branches.
function topLevelSelectors(text: string): string[] {
  const selectors: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
    } else if (quote) {
      if (char === quote) {
        quote = "";
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[") {
      depth++;
    } else if (char === ")" || char === "]") {
      depth--;
    } else if (char === "," && depth === 0) {
      selectors.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  selectors.push(text.slice(start).trim());
  return selectors;
}

const metreScope = /^html(?:\[data-laolao-mode="metre"\]|:not\(\[data-laolao-mode="metre"\]\))/;

it("detects a real unscoped selector without splitting nested alternatives", () => {
  const scoped = 'html[data-laolao-mode="metre"] :not(:is(.running, [data-value="a,b"]))';
  expect(topLevelSelectors(scoped)).toEqual([scoped]);
  expect(
    topLevelSelectors(scoped + ", .outside").map((selector) => metreScope.test(selector)),
  ).toEqual([true, false]);
});

it("scopes native and legacy filter alternatives to Metre, including nested selector lists", () => {
  const root = document.documentElement;
  const attrs = ["data-laolao-mode", "data-pk-mw-filter"] as const;
  const previous = attrs.map((attr) => [attr, root.getAttribute(attr)] as const);
  const style = document.createElement("style");
  style.textContent = workspaceStyles;
  document.head.append(style);
  const fixture = document.createElement("div");
  fixture.innerHTML = `
    <div class="laolao-session-manager" data-k6-sidebar-native>
      <div class="laolao-group" id="active">
        <div class="session-row-host" data-pinkie-session-status="running"></div>
        <div class="session-row-host session-row-host--running"></div>
        <div class="session-row-host" data-pinkie-run="running"></div>
        <div class="session-row-host"><i class="pinkie-session-status--running"></i></div>
        <div class="session-row-host session-row-host--running" data-pinkie-session-status="waiting"></div>
        <div class="session-row-host"><i class="session-unread-dot"></i></div>
        <div class="session-row-host"><i class="pinkie-session-unread"></i></div>
        <div class="session-row-host" data-pinkie-session-status="error"></div>
        <div class="session-row-host"></div>
      </div>
      <div class="laolao-group" id="empty"><div class="session-row-host"></div></div>
      <div class="pk-mw-filter-empty">empty</div>
    </div>
    <div id="laolao-session-manager">
      <div class="laolao-group"><div class="session-row-host"><i class="pinkie-session-status--running"></i></div><div class="session-row-host"></div></div>
    </div>
  `;
  document.body.append(fixture);
  const native = fixture.querySelector("[data-k6-sidebar-native]")!;
  const visible = (selector: string, host: Element = native) =>
    [...host.querySelectorAll(selector)].map((row) => getComputedStyle(row).display !== "none");
  try {
    // CSSOM sees the complete top-level selector; commas in nested :is/:has
    // are not unscoped rules. Keep the actual filtering behavior as well.
    const rules = [...style.sheet!.cssRules];
    expect(rules.length).toBeGreaterThanOrEqual(18);
    for (const rule of rules) {
      expect(rule).toBeInstanceOf(CSSStyleRule);
      for (const selector of topLevelSelectors((rule as CSSStyleRule).selectorText)) {
        expect(selector).toMatch(metreScope);
      }
      expect(rule.cssText).not.toContain("!important");
    }
    root.setAttribute("data-laolao-mode", "metre");
    const cases = [
      ["running", [true, true, true, true, false, false, false, false, false]],
      ["waiting", [false, false, false, false, true, false, false, false, false]],
      ["unread", [false, false, false, false, false, true, true, false, false]],
      ["error", [false, false, false, false, false, false, false, true, false]],
    ] as const;
    for (const [filter, expected] of cases) {
      root.setAttribute("data-pk-mw-filter", filter);
      expect(visible("#active > .session-row-host")).toEqual(expected);
      expect(visible(".laolao-group")).toEqual([true, false]);
      expect(visible(".pk-mw-filter-empty")).toEqual([false]);
      root.setAttribute("data-laolao-mode", "chat");
      expect(visible("#active > .session-row-host")).toEqual(Array(9).fill(true));
      expect(visible(".laolao-group")).toEqual([true, true]);
      root.setAttribute("data-laolao-mode", "metre");
    }
    root.setAttribute("data-pk-mw-filter", "running");
    expect(visible(".session-row-host", fixture.querySelector("#laolao-session-manager")!)).toEqual(
      [true, false],
    );
    native.querySelector("#active")!.remove();
    expect(visible(".pk-mw-filter-empty")).toEqual([true]);
  } finally {
    fixture.remove();
    style.remove();
    for (const [attr, value] of previous) {
      if (value === null) {
        root.removeAttribute(attr);
      } else {
        root.setAttribute(attr, value);
      }
    }
  }
});
