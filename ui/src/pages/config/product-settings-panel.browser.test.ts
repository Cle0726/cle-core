/// <reference types="vite/client" />

import { expect, it, vi } from "vitest";
import type { QuickSettingsProps } from "./quick.ts";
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

it("preserves exact preference receipts and native proxy pending, failure and recovery contracts", async () => {
  const html = document.documentElement;
  const oldGlass = html.getAttribute("data-pinkie-native-glass");
  html.dataset.pinkieNativeGlass = "1";
  const root = document.body.appendChild(document.createElement("div"));
  const oldMode = localStorage.getItem("laolao:active-mode");
  const oldSound = localStorage.getItem("pinkie.study.sound.v1");
  let finish!: (value: unknown) => void;
  let fail!: (error: unknown) => void;
  const setProxy = vi.fn(
    () =>
      new Promise((resolve, reject) => {
        finish = resolve;
        fail = reject;
      }),
  );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const notify = {
    prefs: { list: true, title: true },
    setPrefs(patch: Record<string, boolean>) {
      Object.assign(this.prefs, patch);
    },
  };
  const motion = {
    reduce: false,
    set(value: boolean) {
      this.reduce = value;
    },
  };
  vi.stubGlobal("pywebview", {
    api: {
      browser_proxy_get: async () => ({
        ok: false,
        mode: "system",
        message:
          "代理地址格式不对，请写成 主机:端口，例如 127.0.0.1:7890 或 socks5://127.0.0.1:7891",
        effective: "跟随系统",
        system: "没有开代理",
      }),
      browser_proxy_set: setProxy,
    },
  });
  vi.stubGlobal("__pinkieRunNotify", notify);
  vi.stubGlobal("__pinkieMotion", motion);
  const props = { setThemeMode: vi.fn(), themeMode: "light" } as unknown as QuickSettingsProps;
  const stop = mountSettingsUserCards(
    root,
    async () => ({}),
    () => props,
  );
  const button = (label: string) =>
    [...root.querySelectorAll("button")].find((b) => b.textContent === label)!;
  const receipt = (b: HTMLButtonElement) =>
    b.closest("section")!.querySelector<HTMLElement>(".pinkie-user-settings__status")!;
  const check = (label: string, message: string) => {
    const b = button(label);
    b.click();
    expect(receipt(b).textContent).toBe(message);
    expect(receipt(b).dataset.state).toBe("success");
  };
  try {
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(button("自定义代理")).toBeTruthy());
    const custom = button("自定义代理");
    const proxyNote = receipt(custom);
    await vi.waitFor(() => expect(proxyNote.dataset.state).toBe("error"));
    expect(proxyNote.textContent).toBe(
      "代理地址格式不对，请写成 主机:端口，例如 127.0.0.1:7890 或 socks5://127.0.0.1:7891",
    );
    custom.click();
    const input = root.querySelector<HTMLInputElement>('[aria-label="代理地址"]')!;
    expect(input.spellcheck).toBe(false);
    expect(root.textContent).toContain("跟随系统 · 系统代理：没有开代理");
    input.value = "127.0.0.1:7890";
    const save = [...custom.closest("section")!.querySelectorAll("button")].find(
      (b) => b.textContent === "保存",
    )!;
    save.click();
    expect(save.disabled).toBe(true);
    expect(proxyNote.textContent).toBe("正在保存…");
    save.click();
    expect(setProxy).toHaveBeenCalledTimes(1);
    finish({ ok: false, message: "secret-fixture private password=abc" });
    await vi.waitFor(() => expect(proxyNote.dataset.state).toBe("error"));
    expect(proxyNote.textContent).not.toContain("secret-fixture");
    expect(save.disabled).toBe(false);
    save.click();
    fail(new Error("network disconnected private-secret"));
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(proxyNote.dataset.state).toBe("error");
    expect(proxyNote.textContent).toBe("没有保存成功：连接暂时中断，请恢复连接后重试。");
    expect(warn.mock.calls).toEqual([["[pinkie] 设置操作没完成", "connection"]]);
    save.click();
    finish({
      ok: true,
      mode: "custom",
      message: "已保存。碧琪下次打开浏览器时生效；浏览器已经开着的话，关掉重开一次。",
    });
    await vi.waitFor(() => expect(proxyNote.dataset.state).toBe("success"));
    expect(proxyNote.textContent).toBe(
      "已保存。碧琪下次打开浏览器时生效；浏览器已经开着的话，关掉重开一次。",
    );
    check("深色", "明暗模式已保存到这台设备。");
    check("减少动效", "已减少动效");
    check("完整特效", "已恢复完整特效");
    check("会话列表标记", "会话列表标记：已关闭");
    check("标题和图标", "标题和图标：已关闭");
    const sound = root.querySelector<HTMLButtonElement>('[aria-label="关闭学习音效"]')!;
    sound.click();
    expect(receipt(sound).textContent).toBe("学习音效已关。");
    expect(receipt(sound).dataset.state).toBe("success");
    root.querySelector<HTMLButtonElement>('[aria-label="学习音效音量中"]')!.click();
    root.querySelector<HTMLButtonElement>('[aria-label="打开学习音效"]')!.click();
    expect(receipt(sound).textContent).toBe("学习音效已开，音量中。");
  } finally {
    stop();
    root.remove();
    vi.unstubAllGlobals();
    warn.mockRestore();
    if (oldGlass === null) {
      html.removeAttribute("data-pinkie-native-glass");
    } else {
      html.setAttribute("data-pinkie-native-glass", oldGlass);
    }
    if (oldMode === null) {
      localStorage.removeItem("laolao:active-mode");
    } else {
      localStorage.setItem("laolao:active-mode", oldMode);
    }
    if (oldSound === null) {
      localStorage.removeItem("pinkie.study.sound.v1");
    } else {
      localStorage.setItem("pinkie.study.sound.v1", oldSound);
    }
  }
});
