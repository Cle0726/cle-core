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

it("keeps the legacy brand and model group attributes across rebuilding the settings panel", async () => {
  document.documentElement.dataset.pinkieNativeGlass = "1";
  const root = document.body.appendChild(document.createElement("div"));
  const catalog = [
    { provider: "anthropic", id: "claude-opus-4-6", name: "Claude Opus 4.6" },
    { provider: "anthropic", id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
    { provider: "openai", id: "gpt-5-4", name: "GPT-5.4" },
    { provider: "google", id: "gemini-3-pro", name: "Gemini 3 Pro" },
  ];
  vi.stubGlobal("__laolaoModelPickerCatalog", {
    load: async () => catalog,
    present: () => catalog,
    group: (m: (typeof catalog)[number]) => m.provider,
    brand: (provider: string) =>
      (({ anthropic: "claude", openai: "codex", google: "gemini" }) as Record<string, string>)[
        provider
      ],
  });
  const req = vi.fn(async (method) =>
    method === "config.get"
      ? {
          hash: "rev",
          config: { agents: { defaults: { model: { model: "anthropic/claude-opus-4-6" } } } },
        }
      : {},
  );
  for (let round = 0; round < 3; round++) {
    const stop = mountSettingsUserCards(root, req);
    try {
      window.dispatchEvent(new Event("load"));
      const picker = () =>
        root.querySelector<HTMLButtonElement>(".pinkie-user-settings__model-button")!;
      await vi.waitFor(() => expect(picker()?.disabled).toBe(false));
      expect(picker().textContent).toBe("Claude Opus 4.6");
      const brands = [...root.querySelectorAll<HTMLButtonElement>(".pinkie-user-settings__brand")];
      expect(brands.map((b) => b.dataset.brand)).toEqual(["claude", "codex", "gemini"]);
      const models = [
        ...root.querySelectorAll<HTMLButtonElement>(".pinkie-user-settings__model-choice"),
      ];
      expect(models.map((b) => b.dataset.modelGroup)).toEqual([
        "anthropic",
        "anthropic",
        "openai",
        "google",
      ]);
      expect(
        models.filter((b) => b.classList.contains("is-selected")).map((b) => b.textContent),
      ).toEqual(["Claude Opus 4.6"]);
      expect(models.map((b) => b.hidden)).toEqual([false, false, true, true]);
    } finally {
      stop();
    }
  }
});

it("uses a friendly legacy model label for an unknown configured route", async () => {
  document.documentElement.dataset.pinkieNativeGlass = "1";
  const root = document.body.appendChild(document.createElement("div"));
  const catalog = [{ provider: "test", id: "other", name: "Other" }];
  vi.stubGlobal("__laolaoModelPickerCatalog", {
    load: async () => catalog,
    present: () => catalog,
    group: () => "Other",
  });
  const stop = mountSettingsUserCards(root, async (method) =>
    method === "config.get"
      ? {
          hash: "rev",
          config: { agents: { defaults: { model: { id: "private/gemini-3-6-pro" } } } },
        }
      : {},
  );
  try {
    window.dispatchEvent(new Event("load"));
    const picker = () =>
      root.querySelector<HTMLButtonElement>(".pinkie-user-settings__model-button")!;
    await vi.waitFor(() => expect(picker()?.disabled).toBe(false));
    expect(picker().textContent).toBe("Gemini 3.6 Pro");
  } finally {
    stop();
  }
});

it("serializes model, thinking and speed saves using fresh versioned snapshots and preserves a custom permission preset receipt", async () => {
  document.documentElement.dataset.pinkieNativeGlass = "1";
  const root = document.body.appendChild(document.createElement("div"));
  const catalog = [
    { provider: "test", id: "one", name: "One" },
    { provider: "test", id: "two", name: "Two" },
  ];
  vi.stubGlobal("__laolaoModelPickerCatalog", {
    load: async () => catalog,
    present: () => catalog,
    group: () => "Test",
    brand: () => "crossmodel",
  });
  let config: Record<string, unknown> = {
    agents: {
      defaults: {
        model: { primary: "test/one", fallbacks: ["test/fallback"] },
        thinkingLevel: "low",
        fastMode: false,
        params: { unrelated: "keep" },
      },
    },
    tools: { allow: ["custom_tool"] },
    browser: { enabled: false },
    unrelated: "keep",
  };
  let revision = 0;
  let release: (() => void) | undefined;
  const applied: Array<{ baseHash: unknown; config: Record<string, unknown> }> = [];
  const req = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "config.get") {
      return { hash: "rev-" + revision, config };
    }
    if (method === "config.apply") {
      const next = JSON.parse(String(params.raw)) as Record<string, unknown>;
      applied.push({ baseHash: params.baseHash, config: next });
      if (revision === 0) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      config = next;
      revision++;
      return { ok: true };
    }
    return {};
  });
  const stop = mountSettingsUserCards(root, req);
  try {
    window.dispatchEvent(new Event("load"));
    const picker = () =>
      root.querySelector<HTMLButtonElement>(".pinkie-user-settings__model-button")!;
    await vi.waitFor(() => expect(picker()?.disabled).toBe(false));
    const modelStatus = picker()
      .closest("section")!
      .querySelector<HTMLElement>(".pinkie-user-settings__status")!;
    picker().click();
    root.querySelector<HTMLButtonElement>('[data-ref="test/two"]')!.click();
    await vi.waitFor(() => expect(applied).toHaveLength(1));
    expect(modelStatus.dataset.state).toBe("busy");
    expect(modelStatus.textContent).toBe("正在保存…");
    expect(picker().textContent).toBe("One");
    const btn = (name: string) =>
      [...root.querySelectorAll("button")].find((b) => b.textContent === name)!;
    btn("深").click();
    btn("快速").click();
    expect(applied).toHaveLength(1);
    release!();
    await vi.waitFor(() => expect(revision).toBe(3));
    await vi.waitFor(() => expect(modelStatus.dataset.state).toBe("success"));
    expect(picker().textContent).toBe("Two");
    expect(btn("深").getAttribute("aria-pressed")).toBe("true");
    expect(btn("快速").getAttribute("aria-pressed")).toBe("true");
    expect(applied.map((a) => a.baseHash)).toEqual(["rev-0", "rev-1", "rev-2"]);
    expect(config.agents).toEqual({
      defaults: {
        model: { primary: "test/two", fallbacks: ["test/fallback"] },
        thinkingDefault: "high",
        params: { fastMode: true, unrelated: "keep" },
      },
    });
    expect(config.unrelated).toBe("keep");
    const preset = root.querySelector<HTMLButtonElement>('[data-preset="work"]')!;
    const presetStatus = preset
      .closest("section")!
      .querySelector<HTMLElement>(".pinkie-user-settings__status")!;
    preset.click();
    await vi.waitFor(() => expect(revision).toBe(4));
    await vi.waitFor(() => expect(presetStatus.dataset.state).toBe("success"));
    expect(presetStatus.textContent).toBe(
      "预设已保存；高级设置里的单独权限规则仍保留，所以当前仍显示为自定义。",
    );
    expect(preset.getAttribute("aria-pressed")).toBe("false");
    expect(
      preset.closest("section")!.querySelector<HTMLElement>(".pinkie-user-settings__custom")!
        .hidden,
    ).toBe(false);
    expect(config.tools).toEqual({
      profile: "coding",
      exec: { security: "allowlist" },
      allow: ["custom_tool"],
    });
  } finally {
    release?.();
    stop();
  }
});

it("retains confirmed settings when the gateway reconnects after apply and safely reports rejection", async () => {
  document.documentElement.dataset.pinkieNativeGlass = "1";
  const root = document.body.appendChild(document.createElement("div"));
  let config = { agents: { defaults: { thinkingDefault: "low" } } };
  let reject = true;
  let disconnect = false;
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const req = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "config.get") {
      if (disconnect) {
        throw new Error("connection closed secret-fixture");
      }
      return { hash: "rev", config };
    }
    if (method === "config.apply") {
      if (reject) {
        return { ok: false, error: "gateway conflict secret-fixture" };
      }
      config = JSON.parse(String(params.raw)) as typeof config;
      disconnect = true;
      return { ok: true, restartRequired: true };
    }
    return {};
  });
  const stop = mountSettingsUserCards(root, req);
  try {
    window.dispatchEvent(new Event("load"));
    const btn = (name: string) =>
      [...root.querySelectorAll("button")].find((b) => b.textContent === name)!;
    await vi.waitFor(() => expect(btn("浅")?.getAttribute("aria-pressed")).toBe("true"));
    const status = btn("深")
      .closest("section")!
      .querySelector<HTMLElement>(".pinkie-user-settings__status")!;
    btn("深").click();
    await vi.waitFor(() => expect(status.dataset.state).toBe("error"));
    expect(status.textContent).toBe("保存失败：设置刚刚有变化，请重新打开后再试。");
    expect(warning.mock.calls).toEqual([["[pinkie] 设置操作没完成", "conflict"]]);
    expect(btn("浅").getAttribute("aria-pressed")).toBe("true");
    reject = false;
    btn("深").click();
    await vi.waitFor(() => expect(status.dataset.state).toBe("success"));
    expect(status.textContent).toBe("已保存；重启网关后生效。");
    expect(btn("深").getAttribute("aria-pressed")).toBe("true");
    expect(warning).toHaveBeenCalledTimes(1);
  } finally {
    warning.mockRestore();
    stop();
  }
});
