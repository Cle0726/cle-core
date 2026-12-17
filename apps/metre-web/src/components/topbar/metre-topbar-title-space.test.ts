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

  it.each([
    ["whitespace", " \t\n"],
    ["Unicode spaces", "\u00a0\u0085\u3000"],
    ["zero-width characters", "\u200b\u200c\u200d\u2060\ufeff"],
    ["direction marks and a variation selector", "\u2066\u2069\ufe0f"],
  ])("keeps a named heading across redraws for labels containing only %s", async (_, blank) => {
    const el = await mount("上一页");
    const root = el.shadowRoot!;
    const heading = root.querySelector<HTMLElement>('[role="heading"]')!;
    const toggle = root.querySelector<HTMLButtonElement>(".topbar-nav-toggle")!;
    toggle.focus();

    const readable = "  接口 👩‍💻 e\u0301  ";
    for (const [label, locked, expected] of [
      [blank, false, "新会话"],
      [readable, false, readable],
      [readable, true, "Metre 已锁定"],
      [blank, true, "Metre 已锁定"],
      [blank, false, "新会话"],
    ] as const) {
      el.sessionLabel = label;
      el.locked = locked;
      await el.updateComplete;

      expect(root.querySelector('[role="heading"]')).toBe(heading);
      expect(heading.getAttribute("aria-level")).toBe("1");
      expect(heading.getAttribute("aria-label")).toBe(expected);
      expect(heading.title).toBe(expected);
      expect(heading.querySelector(".title-text")?.textContent).toBe(expected);
      expect(heading.tabIndex).toBe(-1);
      expect(root.activeElement).toBe(toggle);
      expect(el.sessionLabel).toBe(label);
    }
  });
});
