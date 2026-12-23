import { afterEach, expect, it } from "vitest";
import { createStudyDeskController } from "./study-desk.ts";
import deskCss from "../../styles/study-desk-core.css?inline";

let desk: ReturnType<typeof createStudyDeskController> | undefined;
let style: HTMLStyleElement | undefined;

afterEach(() => {
  desk?.destroy();
  desk = undefined;
  style?.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-theme-mode");
});

it.each(["light", "dark"])("renders the native rail brand and avatar in %s", (theme) => {
  document.documentElement.dataset.laolaoMode = "learning";
  document.documentElement.dataset.pinkieDeskPreview = "1";
  document.documentElement.dataset.themeMode = theme;
  style = document.createElement("style");
  style.textContent = deskCss;
  document.head.append(style);
  desk = createStudyDeskController({
    getSessionKey: () => "agent:learning:fixture",
    storage: undefined,
  });
  desk.reconcile();
  const rail = document.querySelector("#pinkie-study-desk .rail")!;
  expect(rail).not.toBeNull();
  const star = rail.querySelector(".logo svg path");
  expect(star?.getAttribute("d")).toContain("M11.525 2.295");
  expect(star?.getAttribute("fill")).toBe("currentColor");
  const avatar = rail.querySelector<HTMLImageElement>(".rail-foot > img");
  const limit = 40 * Math.min(window.devicePixelRatio || 1, 2);
  const size = [480, 384, 320, 240, 192, 128, 96, 64, 36].find((n) => n <= limit + 1) || 36;
  expect(avatar?.getAttribute("src")).toContain(
    `study-desk/stickers/responsive/split-peek@${size}.webp`,
  );
  expect(avatar?.alt).toBe("碧琪");
  expect(getComputedStyle(avatar!).width).toBe("40px");
  expect(getComputedStyle(avatar!).height).toBe("40px");
});
