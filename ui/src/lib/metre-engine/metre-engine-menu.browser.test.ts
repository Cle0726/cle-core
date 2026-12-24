import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { createEngineMenu } from "./metre-engine-menu.ts";
import { createEngineStore } from "./metre-engine-store.ts";
import base from "../../styles/base.css?inline";
import css from "../../styles/metre-engine.css?inline";

it.each(["day", "night"])(
  "820px %s engine and model menus leave all four draft lines hittable",
  async (theme) => {
    await page.viewport(820, 440);
    const style = document.createElement("style");
    style.textContent = base + "\n" + css;
    document.head.append(style);
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;bottom:12px;width:100%;left:0";
    host.dataset.themeMode = theme;
    host.innerHTML =
      '<div class="pk-eng-dock"><div class="pk-eng-input"><textarea rows="4" aria-label="对引擎说" style="height:102px">第一行\n第二行\n第三行\n第四行</textarea><div class="pk-eng-input__actions"><button type="button">排队</button><button type="button">停下</button><button type="button">发送</button></div></div><div class="pk-eng-controls"></div></div>';
    document.body.append(host);
    const area = host.querySelector("textarea")!;
    const frame = host.querySelector<HTMLElement>(".pk-eng-input")!;
    const catalog = {
      enabled: true,
      engines: [
        {
          id: "codex",
          name: "Codex",
          state: "ready",
          models: Array.from({ length: 20 }, (_, index) => ({
            slug: "synthetic-" + index,
            name: "合成模型 " + index,
          })),
        },
      ],
    };
    const rpc = vi.fn(async (method: string) => {
      if (method === "pinkie.engines.catalog") {
        return catalog;
      }
      if (method === "pinkie.engines.players") {
        return {
          players: Array.from({ length: 20 }, (_, index) => ({
            id: "synthetic-" + index,
            name: "合成乐手 " + index,
            engine: "codex",
          })),
        };
      }
      throw new Error("No writes allowed in geometry fixture");
    });
    const store = createEngineStore({
      rpc,
      toast: vi.fn(),
      sessionKey: () => "agent:metre:synthetic",
    });
    const menu = createEngineMenu({
      doc: document,
      win: window,
      store,
      isMetre: () => true,
      repaint: vi.fn(),
    });
    const anchor = menu.chip();
    host.querySelector(".pk-eng-controls")!.append(anchor);
    const old = document.documentElement.getAttribute("data-theme-mode");
    document.documentElement.setAttribute("data-theme-mode", theme);
    menu.attach();
    function assertClearance() {
      const chooser = document.querySelector<HTMLElement>(".pk-eng-menu")!;
      const box = frame.getBoundingClientRect();
      const rect = chooser.getBoundingClientRect();
      expect(rect.height).toBeGreaterThan(0);
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
      expect(
        rect.bottom <= box.top || rect.top >= box.bottom,
        JSON.stringify({
          menu: rect.toJSON(),
          draft: box.toJSON(),
          maxHeight: chooser.style.maxHeight,
        }),
      ).toBe(true);
      const draft = area.getBoundingClientRect();
      for (let row = 0; row < 4; row++) {
        expect(document.elementFromPoint(draft.left + 12, draft.top + 13 + row * 24)).toBe(area);
      }
      for (const button of host.querySelectorAll(".pk-eng-input__actions button")) {
        const r = button.getBoundingClientRect();
        expect(
          button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
        ).toBe(true);
      }
      const body = chooser.querySelector<HTMLElement>(".pk-eng-menu__body")!;
      expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
      return chooser;
    }
    try {
      anchor.focus();
      await menu.open(anchor);
      assertClearance();
      await menu.open(anchor, "models", "codex");
      const chooser = assertClearance();
      const back = chooser.querySelector<HTMLElement>(".pk-eng-menu__back")!;
      const r = back.getBoundingClientRect();
      expect(
        back.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
      ).toBe(true);
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      expect(menu.isOpen()).toBe(false);
      expect(document.activeElement).toBe(anchor);
      expect(
        rpc.mock.calls.every(([method]) =>
          ["pinkie.engines.catalog", "pinkie.engines.players"].includes(method),
        ),
      ).toBe(true);
    } finally {
      menu.detach();
      style.remove();
      host.remove();
      if (old === null) {
        document.documentElement.removeAttribute("data-theme-mode");
      } else {
        document.documentElement.setAttribute("data-theme-mode", old);
      }
    }
  },
);
