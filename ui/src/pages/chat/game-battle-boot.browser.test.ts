import { expect, it } from "vitest";
import { installGameBattle } from "./game-battle-boot.ts";
import { installGameStage } from "./game-stage-boot.ts";
import battleCss from "../../styles/study-game-battle.css?raw";
import stageCss from "../../styles/study-game-stage.css?raw";

const art =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3C/svg%3E";

it.each(["light", "dark"])(
  "mounts one full native training arena and tears it down (%s)",
  async (theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "display:block;width:1280px;height:800px;border:0";
    document.body.append(frame);
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.themeMode = theme;
    const style = doc.createElement("style");
    style.textContent = stageCss + "\n" + battleCss;
    doc.head.append(style);
    doc.body.innerHTML =
      '<div id="pinkie-study-desk" style="width:1138px"><main class="pk-drill"><header class="pk-drill-top"></header><p>question</p></main></div>';
    const fakeGame = {
      equippedForm: () => ({ id: "daily", name: "碧琪" }),
      art: () => art,
      portrait: () => art,
      state: async () => null,
      forms: async () => [],
      manifest: async () => ({}),
    };
    const target = {
      document: doc,
      __pinkieGame: fakeGame,
      __pinkieStudyDesk: { registerView() {} },
    };
    expect(installGameStage(target)).toBe(true);
    const boot = installGameBattle(target)!;
    try {
      const root = doc.querySelector<HTMLElement>(".pk-drill")!;
      const top = doc.querySelector<HTMLElement>(".pk-drill-top")!;
      const handle = boot.bridge.attach(root, { top, route: {} })!;
      await Promise.resolve();
      await Promise.resolve();
      const band = root.querySelector<HTMLElement>(".pkq-band.is-embed")!;
      expect(root.querySelectorAll(".pkq-band")).toHaveLength(1);
      expect(top.nextElementSibling).toBe(band);
      expect(root.dataset.battle).toBe("1");
      expect(Math.round(band.getBoundingClientRect().width)).toBe(1138);
      expect(Math.round(band.getBoundingClientRect().height)).toBe(144);
      expect(band.querySelector(".pkq-hero img")?.getAttribute("src")).toBe(art);
      expect(band.querySelector(".pkq-foe img")?.getAttribute("src")).toBe(art);
      expect(band.textContent).toContain("纸靶");
      expect(installGameBattle(target)).toBeNull();
      handle.detach();
      expect(root.querySelector(".pkq-band")).toBeNull();
      expect(root.dataset.battle).toBeUndefined();
      expect(top.classList.contains("pkb-top--band")).toBe(false);
    } finally {
      boot.dispose();
      frame.remove();
    }
  },
);
