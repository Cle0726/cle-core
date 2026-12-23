/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudyDeskController } from "./study-desk.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
  delete document.documentElement.dataset.pinkieStudyDesk;
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  localStorage.clear();
});

describe("study desk wallpaper resources", () => {
  it.each(["day", "night"] as const)(
    "loads the initial %s wallpaper and grain even with a preset theme",
    (theme) => {
      vi.stubGlobal("devicePixelRatio", 1);
      document.documentElement.dataset.laolaoMode = "learning";
      document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
      document.documentElement.dataset.themeMode = theme === "night" ? "dark" : "light";
      const images = new Map<string, HTMLImageElement>();
      const setter = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!.set!;
      vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(
        function (this: HTMLImageElement, src) {
          images.set(src, this);
          setter.call(this, src);
        },
      );
      const desk = createStudyDeskController({ getSessionKey: () => "agent:learning:main" });
      try {
        desk.reconcile();
        const root = document.getElementById("pinkie-study-desk")!;
        const prefix = "/study-desk/";
        const initial = prefix + "backplate-" + theme + ".webp";
        expect(root.dataset.theme).toBe(theme);
        expect(root.dataset.backplate).toBe("false");
        expect(images.has(initial)).toBe(true);
        expect(root.querySelector<HTMLImageElement>(".rail-foot img")?.getAttribute("src")).toBe(
          prefix + "stickers/responsive/split-peek@36.webp",
        );
        expect(root.querySelector(".rail-foot img")?.getAttribute("alt")).toBe("碧琪");
        vi.stubGlobal("devicePixelRatio", 2);
        window.dispatchEvent(new Event("resize"));
        expect(root.querySelector(".rail-foot img")?.getAttribute("src")).toBe(
          prefix + "stickers/responsive/split-peek@64.webp",
        );
        expect(root.querySelector(".logo svg path")?.getAttribute("fill")).toBe("currentColor");
        for (const asset of ["grain.png", "paper.webp"]) {
          expect(images.has(prefix + asset)).toBe(true);
          images.get(prefix + asset)!.dispatchEvent(new Event("load"));
        }
        expect(root.style.getPropertyValue("--grain")).toContain("grain.png");
        expect(root.style.getPropertyValue("--paper-texture")).toContain("paper.webp");
        const toggle = root.querySelector<HTMLButtonElement>("[data-theme-toggle]")!;
        toggle.click();
        const nextTheme = theme === "night" ? "day" : "night";
        const next = prefix + "backplate-" + nextTheme + ".webp";
        expect(images.has(next)).toBe(true);
        images.get(initial)!.dispatchEvent(new Event("load"));
        expect(root.dataset.backplate).toBe("false");
        expect(root.style.getPropertyValue("--desk-backplate")).toBe("");
        images.get(next)!.dispatchEvent(new Event("load"));
        expect(root.dataset.backplate).toBe("true");
        expect(root.style.getPropertyValue("--desk-backplate")).toContain(next);
        desk.reconcile();
        expect(root.style.getPropertyValue("--desk-backplate")).toContain(next);
      } finally {
        desk.destroy();
      }
    },
  );
});
