import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { ThemeMode } from "../../app/theme.ts";
import "../../components/theme-mode-toggle.ts";
import { i18n } from "../../i18n/index.ts";
import { installDomWatch } from "../../lib/dom-watch/dom-watch-boot.ts";
import { installPhrases } from "./phrases-boot.ts";

type ThemeToggle = HTMLElement & { mode: ThemeMode; updateComplete: Promise<unknown> };
type Tooltip = HTMLElement & { content: string };

const host = window as unknown as Window & Record<string, unknown>;
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.();
  }
});

async function fixture(width: number, mode: "light" | "dark") {
  await page.viewport(width, 800);
  const locale = i18n.getLocale();
  const saved = localStorage.getItem("openclaw.i18n.locale");
  const previousTheme = document.documentElement.getAttribute("data-theme-mode");
  const previousPinkie = Object.getOwnPropertyDescriptor(window, "Pinkie");
  const footer = document.createElement("div");
  footer.className = "sidebar-footer-bar";
  const control = document.createElement("openclaw-theme-mode-toggle") as ThemeToggle;
  const outside = document.createElement("openclaw-theme-mode-toggle") as ThemeToggle;
  cleanups.push(async () => {
    footer.remove();
    outside.remove();
    if (previousTheme === null) {
      document.documentElement.removeAttribute("data-theme-mode");
    } else {
      document.documentElement.setAttribute("data-theme-mode", previousTheme);
    }
    if (previousPinkie) {
      Object.defineProperty(window, "Pinkie", previousPinkie);
    } else {
      delete host.Pinkie;
    }
    await i18n.setLocale(locale);
    if (saved === null) {
      localStorage.removeItem("openclaw.i18n.locale");
    } else {
      localStorage.setItem("openclaw.i18n.locale", saved);
    }
  });
  await i18n.setLocale("en");
  // The real locale manager initially exposes en while its saved Chinese
  // translation is pending. Freeze that exact interval until first UI paint.
  localStorage.setItem("openclaw.i18n.locale", "zh-CN");
  Object.defineProperty(window, "Pinkie", { configurable: true, writable: true, value: {} });
  installDomWatch(host);
  const boot = installPhrases({ win: host, doc: document });
  cleanups.push(() => boot?.dispose());
  expect(boot).not.toBeNull();
  document.documentElement.setAttribute("data-theme-mode", mode);
  control.mode = mode;
  outside.mode = mode;
  footer.append(control);
  document.body.append(footer, outside);
  await Promise.all([control.updateComplete, outside.updateComplete]);
  const label = () => control.querySelector("button")!;
  const values = () => [
    label().getAttribute("aria-label"),
    control.querySelector<Tooltip>("openclaw-tooltip")?.content,
  ];
  return { control, outside, label, values };
}

describe("actual native sidebar theme toggle during cold zh-CN loading", () => {
  it.each([
    [1280, "light", "配色：浅色"],
    [390, "dark", "配色：深色"],
  ] as const)(
    "localizes the first %dpx / %s control and its real tooltip",
    async (width, mode, expected) => {
      const h = await fixture(width, mode);
      expect(i18n.getLocale()).toBe("en");
      await vi.waitFor(() => expect(h.values()).toEqual([expected, expected]));
      expect(h.outside.querySelector("button")?.getAttribute("aria-label")).toBe(
        mode === "light" ? "Color mode: Light" : "Color mode: Dark",
      );
      h.label().focus();
      await vi.waitFor(() =>
        expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(expected),
      );
      await i18n.setLocale("zh-CN");
      expect(h.values()).toEqual([expected, expected]);
      h.control.mode = mode === "light" ? "dark" : "light";
      await h.control.updateComplete;
      const next = mode === "light" ? "配色：深色" : "配色：浅色";
      await vi.waitFor(() => expect(h.values()).toEqual([next, next]));
    },
  );
});
