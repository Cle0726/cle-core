import { describe, expect, it, vi } from "vitest";
import { install as installModelBoot } from "../../boot/210-model-name-util.ts";
import {
  formatModelContext,
  groupedPresentationModels,
  recentModels,
  rememberModel,
} from "../../lib/model-picker/catalog-order.ts";
import {
  createPickerCatalogLoader,
  installPickerCatalogGlobal,
  installPickerCatalogBoot,
  PICKER_CATALOG_GLOBAL_KEY,
} from "./model-catalog-presentation.ts";
import {
  hiddenPickerModel,
  idBrand,
  modelBrand,
  modelGroup,
  unnamedModel,
} from "./model-display.ts";

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("model brand and group recognition", () => {
  it("recognises vendors from the id, ignoring provider prefixes", () => {
    expect(idBrand("claude-opus-5-5")).toBe("claude");
    expect(idBrand("workbuddy/deepseek-v4.1")).toBe("deepseek");
    expect(idBrand("gpt-5.5")).toBe("openai");
    expect(idBrand("o3-mini")).toBe("openai");
    expect(idBrand("qwq32-x")).toBe("alibaba");
    expect(idBrand("hy3-pro")).toBe("hunyuan");
    expect(idBrand("auto")).toBe("");
    expect(idBrand("copilot-search-a")).toBe("");
  });

  it("falls back to workbuddy, the provider, then crossmodel", () => {
    expect(modelBrand("mm", "workbuddy/foo")).toBe("workbuddy");
    expect(modelBrand("anthropic", "mystery")).toBe("claude");
    expect(modelBrand("acme", "mystery")).toBe("crossmodel");
    expect(modelBrand("acme", "gemini-3")).toBe("gemini");
  });

  it("groups models for ordering", () => {
    expect(modelGroup({ id: "gpt-5" })).toBe("GPT");
    expect(modelGroup({ id: "kiro/claude-sonnet-5" })).toBe("Claude");
    expect(modelGroup({ id: "workbuddy/x" })).toBe("WorkBuddy");
    expect(modelGroup({ id: "auto" })).toBe("其他模型");
  });
});

describe("hidden models", () => {
  it("hides retired and unnamed models unless they are in use", () => {
    expect(hiddenPickerModel({ id: "gpt-5", provider: "a", available: false })).toBe(true);
    expect(hiddenPickerModel({ id: "auto", provider: "a" })).toBe(true);
    expect(hiddenPickerModel({ id: "auto", provider: "a" }, "a/auto")).toBe(false);
    expect(hiddenPickerModel({ id: "auto", provider: "a", sources: ["a/auto"] }, "a/auto")).toBe(
      false,
    );
    expect(hiddenPickerModel({ id: "gpt-5", provider: "a" })).toBe(false);
    expect(unnamedModel("auto")).toBe(true);
  });

  it("orders the presented catalog by brand group then name", () => {
    const models = [
      { id: "claude-sonnet-5", provider: "a", name: "Claude Sonnet 5" },
      { id: "auto", provider: "a", name: "Auto" },
      { id: "gpt-5", provider: "a", name: "GPT-5" },
      { id: "gemini-3", provider: "a", name: "Gemini 3", available: false },
      { id: "gpt-10", provider: "a", name: "GPT-10" },
    ];
    expect(groupedPresentationModels(models).map((model) => model.id)).toEqual([
      "gpt-5",
      "gpt-10",
      "claude-sonnet-5",
    ]);
    expect(groupedPresentationModels(models, "a/auto").map((model) => model.id)).toContain("auto");
  });
});

describe("recent models and context", () => {
  it("keeps six, newest first, no duplicates", () => {
    const storage = memory();
    for (const value of ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6", "a/7", "a/3"]) {
      rememberModel(storage, value);
    }
    expect(recentModels(storage)).toEqual(["a/3", "a/7", "a/6", "a/5", "a/4", "a/2"]);
    rememberModel(storage, "x".repeat(501));
    expect(recentModels(storage)).toHaveLength(6);
    expect(recentModels(null)).toEqual([]);
  });

  it("formats context windows", () => {
    expect(formatModelContext(128000)).toBe("128k");
    expect(formatModelContext(1_500_000)).toBe("1.5M");
    expect(formatModelContext(0)).toBe("");
    expect(formatModelContext("x")).toBe("");
  });
});

describe("catalog api", () => {
  it("loads once per agent for five minutes, drops retired entries, and forgets failures", async () => {
    let clock = 0;
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        models: [
          { id: "gpt-5", provider: "a" },
          { id: "old", provider: "a", available: false },
          { id: "", provider: "a" },
        ],
      })
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ models: [] });
    const load = createPickerCatalogLoader(
      () => request,
      () => clock,
    );
    expect(await load("main")).toEqual([{ id: "gpt-5", provider: "a" }]);
    await load("main");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]).toEqual(["chat.metadata", { agentId: "main" }, 15_000]);
    clock = 300_001;
    await expect(load("main")).rejects.toThrow("down");
    await expect(load("main")).resolves.toEqual([]);
  });

  it("keeps timeout out of the payload even without an agent id", async () => {
    const request = vi.fn().mockResolvedValue({ models: [] });
    await createPickerCatalogLoader(() => request)("");
    expect(request).toHaveBeenCalledWith("chat.metadata", {}, 15_000);
  });

  it("rejects while the gateway is not ready", async () => {
    const load = createPickerCatalogLoader(() => null);
    await expect(load()).rejects.toThrow("模型目录暂时不可用");
  });

  it("publishes the frozen api once under the legacy name", () => {
    const target: Record<string, unknown> = {};
    expect(installPickerCatalogGlobal(target, () => null)).toBe(true);
    expect(installPickerCatalogGlobal(target, () => null)).toBe(false);
    expect(PICKER_CATALOG_GLOBAL_KEY).toBe("__laolaoModelPickerCatalog");
    const api = target[PICKER_CATALOG_GLOBAL_KEY] as Record<string, unknown>;
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(api).toSorted()).toEqual(["brand", "group", "load", "present"]);
  });
});

describe("booted legacy consumer contract", () => {
  it("boots the catalog for retained settings, resolves a late sidebar with receiver and clears the catalog on change", async () => {
    const events = new EventTarget();
    const target: Record<string, unknown> = {
      addEventListener: events.addEventListener.bind(events),
    };
    expect(installPickerCatalogBoot(target)).toBe(true);
    const api = target[PICKER_CATALOG_GLOBAL_KEY] as {
      load: ReturnType<typeof createPickerCatalogLoader>;
      present: typeof groupedPresentationModels;
      group: typeof modelGroup;
      brand: typeof modelBrand;
    };
    expect(Object.isFrozen(api)).toBe(true);
    await expect(api.load("main")).rejects.toThrow("模型目录暂时不可用");
    const rows = [
      { provider: "a", id: "claude-sonnet-5", name: "Claude Sonnet 5" },
      { provider: "a", id: "gpt-5", name: "GPT-5" },
      { provider: "a", id: "auto", name: "Auto" },
      { provider: "a", id: "gpt-4", available: false },
    ];
    const sidebar = {
      gwRequest: vi.fn(function (this: unknown, ..._args: unknown[]) {
        expect(this).toBe(sidebar);
        return Promise.resolve({ models: rows });
      }),
    };
    Reflect.set(target, "__laolaoSidebar", sidebar);
    const models = await api.load("main");
    const choices = api.present(models, "a/auto");
    expect(
      choices.map((model) => [model.id, api.group(model), api.brand(model.provider, model.id)]),
    ).toEqual([
      ["gpt-5", "GPT", "openai"],
      ["claude-sonnet-5", "Claude", "claude"],
      ["auto", "其他模型", "crossmodel"],
    ]);
    expect(sidebar.gwRequest).toHaveBeenCalledWith("chat.metadata", { agentId: "main" }, 15000);
    await api.load("main");
    expect(sidebar.gwRequest).toHaveBeenCalledTimes(1);
    await api.load("metre");
    expect(sidebar.gwRequest).toHaveBeenCalledTimes(2);
    events.dispatchEvent(new Event("pinkie:models-changed"));
    await api.load("main");
    expect(sidebar.gwRequest).toHaveBeenCalledTimes(3);
  });

  it("uses the connected native shell when no sidebar is mounted and enforces the legacy timeout", async () => {
    vi.useFakeTimers();
    try {
      const client = {
        request: vi.fn(function (this: unknown, ..._args: unknown[]) {
          expect(this).toBe(client);
          return new Promise<unknown>(() => {});
        }),
      };
      const snapshot = { connected: false, client };
      const target = {
        document: { querySelector: () => ({ runtime: { context: { gateway: { snapshot } } } }) },
      };
      installPickerCatalogBoot(target);
      const { load } = (target as Record<string, unknown>)[PICKER_CATALOG_GLOBAL_KEY] as {
        load: ReturnType<typeof createPickerCatalogLoader>;
      };
      await expect(load("main")).rejects.toThrow("模型目录暂时不可用");
      snapshot.connected = true;
      const failed = expect(load("main")).rejects.toThrow("gateway timeout");
      expect(client.request).toHaveBeenCalledWith("chat.metadata", { agentId: "main" });
      await vi.advanceTimersByTimeAsync(15000);
      await failed;
      client.request.mockResolvedValueOnce({ models: [{ provider: "a", id: "gpt-5" }] });
      await expect(load("main")).resolves.toEqual([{ provider: "a", id: "gpt-5" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("wires the real model boot and yields to legacy whether loaded before or after native", () => {
    const events = new EventTarget();
    const listen = vi.fn(events.addEventListener.bind(events));
    const legacy = Object.freeze({
      load: vi.fn(),
      present: vi.fn(),
      group: vi.fn(),
      brand: vi.fn(),
    });
    const old = { [PICKER_CATALOG_GLOBAL_KEY]: legacy, addEventListener: listen };
    expect(installPickerCatalogBoot(old)).toBe(false);
    expect(old[PICKER_CATALOG_GLOBAL_KEY]).toBe(legacy);
    expect(listen).not.toHaveBeenCalled();
    vi.stubGlobal("Pinkie", {});
    vi.stubGlobal(PICKER_CATALOG_GLOBAL_KEY, undefined);
    try {
      installModelBoot();
      const native = (globalThis as Record<string, unknown>)[PICKER_CATALOG_GLOBAL_KEY];
      expect(native).toBeTruthy();
      (globalThis as Record<string, unknown>)[PICKER_CATALOG_GLOBAL_KEY] = legacy;
      installModelBoot();
      expect((globalThis as Record<string, unknown>)[PICKER_CATALOG_GLOBAL_KEY]).toBe(legacy);
      // The native invalidator detaches once the legacy owner takes over.
      globalThis.dispatchEvent(new Event("pinkie:models-changed"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
