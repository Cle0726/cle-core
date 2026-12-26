import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { createEngineMenu } from "./metre-engine-menu.ts";
import { createEngineStage } from "./metre-engine-stage.ts";
import { createEngineStore } from "./metre-engine-store.ts";
import type { StageSummary } from "./metre-engine-text.ts";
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

it.each([320, 390, 560])(
  "keeps long account, model, task banner, and both checked menus usable at %spx through refresh",
  async (width) => {
    await page.viewport(width, 800);
    const oldMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const style = document.createElement("style");
    style.textContent =
      base +
      "\n" +
      css +
      "\n.engine-fixture,.engine-fixture * {box-sizing:border-box} .engine-fixture {position:fixed;inset:0;height:100vh}";
    document.head.append(style);
    const host = document.createElement("div");
    host.className = "chat-main engine-fixture";
    document.body.append(host);
    const account = "Codex · " + "W".repeat(40);
    const model = "x".repeat(120);
    const catalog = {
      enabled: true,
      running: true,
      engines: [
        { id: "codex", name: "Codex", state: "ready" },
        { id: "codex-2", name: account, state: "ready", models: [{ slug: model, name: model }] },
        { id: "codex-3", name: "Codex · " + "Q".repeat(40), state: "signin", text: "还没登录" },
      ],
    };
    const rpc = vi.fn(async (method: string) => {
      if (method === "pinkie.engines.catalog") {
        return catalog;
      }
      if (method === "pinkie.engines.players") {
        return { players: [] };
      }
      throw new Error("Only synthetic read-only menu methods");
    });
    const store = createEngineStore({ rpc, toast: vi.fn(), sessionKey: () => "agent:metre:width" });
    store.key = store.sessionKey();
    store.catalog = catalog;
    store.catalogAt = Date.now();
    const summary: StageSummary = { status: "done", changes: [], items: [] };
    store.view = {
      pref: {
        engine: "codex-2",
        model,
        threadId: "demo",
        task: true,
        parentKey: "agent:metre:parent",
      },
      summary,
    };
    const menu = createEngineMenu({
      doc: document,
      win: window,
      store,
      isMetre: () => true,
      repaint: vi.fn(),
    });
    const stage = createEngineStage({
      doc: document,
      win: window,
      store,
      menu,
      isMetre: () => true,
      repaint: vi.fn(),
      schedule: vi.fn(),
      navigateSession: vi.fn(),
    });
    menu.attach();
    function inspect(expected: string) {
      const node = document.querySelector<HTMLElement>(".pk-eng-menu")!;
      const checked = node.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]")!;
      const name = checked.querySelector<HTMLElement>(".pk-eng-menu__name")!;
      checked.focus();
      checked.scrollIntoView({ block: "nearest" });
      expect(name.textContent).toBe(expected);
      const r = node.getBoundingClientRect(),
        body = node.querySelector<HTMLElement>(".pk-eng-menu__body")!;
      const range = document.createRange();
      range.selectNodeContents(name);
      const last = [...range.getClientRects()].at(-1)!;
      expect([
        r.left >= 0 && r.right <= innerWidth,
        body.scrollWidth <= body.clientWidth,
        node.scrollWidth <= node.clientWidth,
        checked.contains(document.elementFromPoint(last.right - 1, last.top + last.height / 2)),
      ]).toEqual([true, true, true, true]);
      return checked;
    }
    try {
      stage.paint();
      const anchor = host.querySelector<HTMLButtonElement>(
        ".pk-eng-controls__left > .pk-eng-chip",
      )!;
      const bounds = anchor.closest(".pk-eng-dock")!.getBoundingClientRect(),
        r = anchor.getBoundingClientRect();
      expect
        .soft(
          r.left >= bounds.left &&
            r.right <= bounds.right &&
            [...anchor.children].every((el) => el.getBoundingClientRect().width > 0),
        )
        .toBe(true);
      const scroll = host.querySelector<HTMLElement>(".pk-eng-scroll")!;
      expect
        .soft(scroll.scrollWidth, "task banner and empty title")
        .toBeLessThanOrEqual(scroll.clientWidth);
      anchor.focus();
      await menu.open(anchor);
      const checked = inspect(account);
      stage.paint();
      menu.closeIfStale();
      expect(anchor.isConnected).toBe(true);
      expect(inspect(account)).toBe(checked);
      await menu.open(anchor, "models", "codex-2");
      const modelChecked = inspect(model);
      stage.paint();
      menu.closeIfStale();
      expect(inspect(model)).toBe(modelChecked);
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      expect(menu.isOpen()).toBe(false);
      expect(document.activeElement).toBe(anchor);
    } finally {
      menu.detach();
      stage.unmount();
      style.remove();
      host.remove();
      if (oldMode === null) {
        document.documentElement.removeAttribute("data-laolao-mode");
      } else {
        document.documentElement.setAttribute("data-laolao-mode", oldMode);
      }
    }
  },
);
