/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { MetreTopbar } from "./metre-topbar.js";

async function mount(label: string) {
  const topbar = document.createElement("metre-topbar");
  topbar.sessionLabel = label;
  document.body.append(topbar);
  await topbar.updateComplete;
  return topbar;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("Metre topbar session title when horizontal slack runs out", () => {
  it("keeps readable text normally, with a named container for only the title's remaining width", async () => {
    const label = "接口调整";
    const el = await mount(label);
    const title = el.shadowRoot?.querySelector(".title");
    expect(title?.querySelector(".title-text")?.textContent).toBe(label);
    const css = MetreTopbar.styles.cssText;
    expect(css).toMatch(/\.title\s*\{[^}]*min-width:\s*0[^}]*container:\s*metre-session-title\s*\/\s*inline-size/);
    expect(css).toMatch(
      /\.title-text\s*\{[^}]*display:\s*block[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/,
    );
    expect(css).toMatch(/@container metre-session-title \(max-width:\s*2em\)\s*\{\s*\.title-text\s*\{\s*opacity:\s*0/);
  });

  it("preserves a long full name for assistive reading without adding a focus stop", async () => {
    const label = "核对接口兼容并保留全部历史会话🌿";
    const el = await mount(label);
    const title = el.shadowRoot?.querySelector(".title");
    expect(title?.getAttribute("role")).toBe("heading");
    expect(title?.getAttribute("aria-label")).toBe(label);
    expect(title?.getAttribute("title")).toBe(label);
    expect(title?.querySelector(".title-text")?.textContent).toBe(label);
    expect(title?.getAttribute("aria-hidden")).toBeNull();
    expect(title?.getAttribute("tabindex")).toBeNull();

    el.locked = true;
    await el.updateComplete;
    expect(title?.getAttribute("aria-label")).toBe("Metre 已锁定");
    expect(title?.getAttribute("title")).toBe("Metre 已锁定");
    expect(title?.textContent).not.toContain(label);
  });
});
