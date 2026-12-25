/// <reference types="vite/client" />

import { expect, it, vi } from "vitest";
import { mountSettingsUserCards } from "./settings-user-cards.ts";
import settingsCss from "../../styles/settings-user.css?raw";

it.each([
  ["light", "rgb(217, 81, 141)"],
  ["dark", "rgb(255, 135, 184)"],
])(
  "shows the actual %s selected option highlight for a folded alias and moves it after a confirmed model change",
  async (theme, accent) => {
    const html = document.documentElement;
    const oldGlass = html.getAttribute("data-pinkie-native-glass");
    const oldTheme = html.getAttribute("data-theme-mode");
    const root = document.createElement("div");
    const style = document.createElement("style");
    style.textContent = settingsCss;
    root.id = "pinkie-native-user-settings";
    document.head.append(style);
    document.body.append(root);
    html.dataset.pinkieNativeGlass = "1";
    html.dataset.themeMode = theme;
    const catalog = [
      { provider: "test", id: "other", name: "Other" },
      { provider: "test", id: "model", name: "Folded", sources: ["test/model-high"] },
    ];
    vi.stubGlobal("__laolaoModelPickerCatalog", {
      load: async () => catalog,
      present: () => catalog,
      group: (model: (typeof catalog)[number]) => model.provider,
    });
    let config = { agents: { defaults: { model: "test/model-high" } } };
    const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === "config.get") {
        return { hash: "revision", config };
      }
      if (method === "config.apply") {
        config = JSON.parse(String(params.raw)) as typeof config;
        return { ok: true };
      }
      return {};
    });
    const stop = mountSettingsUserCards(root, request);
    try {
      window.dispatchEvent(new Event("load"));
      const picker = () =>
        root.querySelector<HTMLButtonElement>(".pinkie-user-settings__model-button")!;
      await vi.waitFor(() => expect(picker()?.disabled).toBe(false));
      expect(picker().textContent).toBe("Folded");
      const folded = root.querySelector<HTMLButtonElement>('[data-ref="test/model"]')!;
      const other = root.querySelector<HTMLButtonElement>('[data-ref="test/other"]')!;
      function verifySelection(active: HTMLButtonElement, inactive: HTMLButtonElement) {
        expect(active.getAttribute("aria-selected")).toBe("true");
        expect(inactive.getAttribute("aria-selected")).toBe("false");
        expect(active.classList.contains("is-selected")).toBe(true);
        expect(inactive.classList.contains("is-selected")).toBe(false);
        const selected = getComputedStyle(active);
        const plain = getComputedStyle(inactive);
        expect(selected.borderColor).toBe(accent);
        expect(selected.backgroundColor).toBe("rgba(214, 92, 150, 0.14)");
        expect(selected.color).toBe(accent);
        expect(selected.fontWeight).toBe("600");
        expect(plain.backgroundColor).not.toBe(selected.backgroundColor);
      }
      picker().click();
      verifySelection(folded, other);
      other.click();
      await vi.waitFor(() => expect(picker().textContent).toBe("Other"));
      picker().click();
      verifySelection(other, folded);
      expect(config.agents.defaults.model).toBe("test/other");
    } finally {
      stop();
      root.remove();
      style.remove();
      if (oldGlass === null) {
        html.removeAttribute("data-pinkie-native-glass");
      } else {
        html.setAttribute("data-pinkie-native-glass", oldGlass);
      }
      if (oldTheme === null) {
        html.removeAttribute("data-theme-mode");
      } else {
        html.setAttribute("data-theme-mode", oldTheme);
      }
      vi.unstubAllGlobals();
    }
  },
);

it("marks native answer-style feedback and logs a safe category only", async () => {
  const html = document.documentElement;
  const oldGlass = html.getAttribute("data-pinkie-native-glass");
  html.dataset.pinkieNativeGlass = "1";
  const root = document.body.appendChild(document.createElement("div"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let reject = true;
  vi.stubGlobal("__pinkieNativeBridge", {
    loadPrefs: async () => ({}),
    savePrefs: async (patch: Record<string, unknown>) => {
      if (reject) {
        throw new Error("network disconnected secret-fixture");
      }
      return patch;
    },
  });
  const stop = mountSettingsUserCards(root, async () => ({}));
  try {
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(root.querySelector('[data-style="formal"]')).not.toBeNull());
    const choice = root.querySelector<HTMLButtonElement>('[data-style="formal"]')!;
    const status = choice
      .closest("section")!
      .querySelector<HTMLElement>(".pinkie-user-settings__status")!;
    choice.click();
    await vi.waitFor(() => expect(status.dataset.state).toBe("error"));
    expect(status.textContent).toBe("没保存上：连接暂时中断，请恢复连接后重试。");
    expect(warn.mock.calls).toEqual([["[pinkie] 设置操作没完成", "connection"]]);
    reject = false;
    choice.click();
    await vi.waitFor(() => expect(status.dataset.state).toBe("success"));
    expect(status.textContent).toBe("已保存");
    expect(choice.getAttribute("aria-pressed")).toBe("true");
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    root.remove();
    warn.mockRestore();
    vi.unstubAllGlobals();
    if (oldGlass === null) {
      html.removeAttribute("data-pinkie-native-glass");
    } else {
      html.setAttribute("data-pinkie-native-glass", oldGlass);
    }
  }
});
