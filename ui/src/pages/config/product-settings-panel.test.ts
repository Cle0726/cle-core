import { html } from "lit";
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { mountSettingsUserCards } from "./settings-user-cards.ts";
import { SettingsUserOverlay } from "./settings-user-overlay.ts";

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-pinkie-native-glass");
  localStorage.clear();
  vi.unstubAllGlobals();
});
it("anchors the Product sheet on the body and releases its identity on advanced navigation", () => {
  document.documentElement.dataset.pinkieNativeGlass = "1";
  const page = document.createElement("article");
  page.innerHTML = '<header class="content-header"></header>';
  document.body.append(page);
  const overlay = new SettingsUserOverlay(page);
  try {
    overlay.sync(html`Example`);
    expect(
      document.querySelector("body > #laolao-user-settings .pinkie-user-settings__scroll"),
    ).not.toBeNull();
    expect(document.body.dataset.pinkieUserSettings).toBe("1");
  } finally {
    overlay.dispose();
  }
  expect(document.getElementById("laolao-user-settings")).toBeNull();
  expect(document.body.hasAttribute("data-pinkie-user-settings")).toBe(false);
});
it("mounts functional Product-only cards in order; no invented proxy capability or extra Metre card", async () => {
  document.documentElement.dataset.pinkieNativeGlass = "1";
  const root = document.createElement("div");
  document.body.append(root);
  const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "pinkie.prefs.get") {
      return { defaultStyle: "concise", customStyle: "abc" };
    }
    if (method === "pinkie.prefs.set") {
      return { defaultStyle: "formal", ...params };
    }
    if (method === "config.get") {
      return {
        hash: "rev",
        config: {
          tools: { profile: "coding", exec: { security: "allowlist" } },
          browser: { enabled: false },
        },
      };
    }
    return method === "config.apply" ? { ok: true } : {};
  });
  const stop = mountSettingsUserCards(root, request);
  try {
    window.dispatchEvent(new Event("load"));
    const titles = () => [...root.querySelectorAll("h3")].map((h) => h.textContent);
    await vi.waitFor(() =>
      expect(titles()).toEqual([
        "碧琪",
        "回答风格",
        "通知与快捷",
        "模型与思考",
        "碧琪能做什么",
        "外观与声音",
        "连接",
        "浏览器网络",
        "关于与更新",
      ]),
    );
    const proxy = [...root.querySelectorAll("section")].find(
      (s) => s.querySelector("h3")?.textContent === "浏览器网络",
    );
    expect(proxy?.hidden).toBe(true);
    expect(request).not.toHaveBeenCalledWith("config.apply", expect.anything());
    const btn = (s: string) =>
      [...root.querySelectorAll("button")].find((b) => b.textContent === s)!;
    btn("学习").click();
    expect(localStorage.getItem("laolao:active-mode")).toBe("learning");
    await vi.waitFor(() => expect(btn("简洁").getAttribute("aria-pressed")).toBe("true"));
    btn("正式书面").click();
    await vi.waitFor(() =>
      expect(request).toHaveBeenCalledWith("pinkie.prefs.set", { defaultStyle: "formal" }),
    );
    root.querySelector<HTMLButtonElement>('[aria-label="关闭学习音效"]')!.click();
    expect(JSON.parse(localStorage.getItem("pinkie.study.sound.v1")!)).toEqual({
      on: false,
      volume: "low",
    });
    btn("能帮忙干活可读写项目文件、运行命令。").click();
    await vi.waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "config.apply",
        expect.objectContaining({ baseHash: "rev" }),
      ),
    );
  } finally {
    stop();
  }
});

it("does not advertise a confirmed default mode or apply a permission change without a versioned configuration", async () => {
  document.documentElement.dataset.pinkieNativeGlass = "1";
  localStorage.setItem("laolao:active-mode", "project");
  const root = document.createElement("div");
  document.body.append(root);
  const req = vi.fn(async () => ({ config: {}, hash: "" }));
  const stop = mountSettingsUserCards(root, req);
  try {
    window.dispatchEvent(new Event("load"));
    const mode = () => root.querySelector<HTMLElement>('[data-mode="project"]');
    await vi.waitFor(() => expect(mode()).not.toBeNull());
    expect(mode()?.hasAttribute("aria-pressed")).toBe(false);
    root.querySelector<HTMLButtonElement>('[data-preset="open"]')!.click();
    await vi.waitFor(() => expect(root.textContent).toContain("保存失败"));
    expect(req).not.toHaveBeenCalledWith("config.apply", expect.anything());
  } finally {
    stop();
  }
});

it.each(["test/folded-high", "test/folded", "folded"])(
  "selects the presented model for %s and repaints both selection markers after saving",
  async (initial) => {
    document.documentElement.dataset.pinkieNativeGlass = "1";
    const root = document.createElement("div");
    document.body.append(root);
    const catalog = [
      { id: "first", provider: "other", name: "Other model", sources: ["other/first"] },
      { id: "folded", provider: "test", name: "Folded model", sources: ["test/folded-high"] },
    ];
    vi.stubGlobal("__laolaoModelPickerCatalog", {
      load: async () => catalog,
      present: () => catalog,
      group: (model: (typeof catalog)[number]) => model.provider,
    });
    let config = { agents: { defaults: { model: { primary: initial } } } };
    const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === "config.get") {
        return { hash: "rev", config };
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
      const option = (ref: string) => root.querySelector<HTMLButtonElement>(`[data-ref="${ref}"]`)!;
      await vi.waitFor(() => expect(picker()?.disabled).toBe(false));
      expect(picker().textContent).toBe("Folded model");
      const first = option("other/first");
      const folded = option("test/folded");
      const selected = (b: HTMLButtonElement) => [
        b.getAttribute("aria-selected"),
        b.classList.contains("is-selected"),
      ];
      expect(selected(folded)).toEqual(["true", true]);
      expect(selected(first)).toEqual(["false", false]);
      expect(folded.hidden).toBe(false);
      expect(first.hidden).toBe(true);
      picker().click();
      root.querySelector<HTMLButtonElement>(".pinkie-user-settings__brand")!.click();
      expect(first.hidden).toBe(false);
      first.click();
      await vi.waitFor(() => expect(picker().textContent).toBe("Other model"));
      expect(selected(first)).toEqual(["true", true]);
      expect(selected(folded)).toEqual(["false", false]);
      expect(config.agents.defaults.model.primary).toBe("other/first");
      expect(request).toHaveBeenCalledWith(
        "config.apply",
        expect.objectContaining({ baseHash: "rev" }),
      );
    } finally {
      stop();
    }
  },
);

it.each([
  ["connection closed secret-fixture", "connection", "连接暂时中断，请恢复连接后重试。"],
  ["hash conflict secret-fixture", "conflict", "设置刚刚有变化，请重新打开后再试。"],
  ["schema invalid secret-fixture", "validation", "这项设置不符合当前要求，请检查高级设置。"],
  ["permission denied secret-fixture", "permission", "当前连接没有修改权限。"],
  ["未知错误 secret-fixture", "unknown", "操作没有完成，请到高级设置查看原因。"],
])(
  "localizes answer-style save failure safely (%s) and marks the next success",
  async (message, category, friendly) => {
    document.documentElement.dataset.pinkieNativeGlass = "1";
    const root = document.body.appendChild(document.createElement("div"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    let reject = true;
    const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === "pinkie.prefs.set") {
        if (reject) {
          throw Object.assign(new Error(message), { secret: "arbitrary-field" });
        }
        return params;
      }
      return {};
    });
    const stop = mountSettingsUserCards(root, request);
    try {
      window.dispatchEvent(new Event("load"));
      await vi.waitFor(() => expect(root.querySelector('[data-style="formal"]')).not.toBeNull());
      const choice = root.querySelector<HTMLButtonElement>('[data-style="concise"]')!;
      const status = choice
        .closest("section")!
        .querySelector<HTMLElement>(".pinkie-user-settings__status")!;
      choice.click();
      await vi.waitFor(() => expect(status.dataset.state).toBe("error"));
      expect(status.textContent).toBe("没保存上：" + friendly);
      expect(warning.mock.calls).toEqual([["[pinkie] 设置操作没完成", category]]);
      reject = false;
      choice.click();
      await vi.waitFor(() => expect(status.dataset.state).toBe("success"));
      expect(status.textContent).toBe("已保存");
      expect(warning).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      warning.mockRestore();
    }
  },
);
