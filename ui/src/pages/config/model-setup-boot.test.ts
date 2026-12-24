import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installModelSetup,
  type ModelSetupBootHandle,
  type ModelSetupBootRoot,
} from "./model-setup-boot.ts";
import { providerMeta } from "./model-setup-helpers.ts";
import type { ModelSetupListPayload, ModelSetupProviderRow } from "./model-setup-wizard.ts";

const SETUP_KEY = "__pinkieModelSetup";
const SIDEBAR_KEY = "__laolaoSidebar";

const managedRow = {
  id: "deepseek",
  label: "DeepSeek",
  enabled: true,
  managed: true,
  isDefault: true,
  models: [
    {
      id: "deepseek-chat",
      name: "DeepSeek Chat",
      vision: false,
      reasoning: false,
      contextWindow: 128000,
    },
  ],
} as unknown as ModelSetupProviderRow;

const existingRow = {
  id: "ollama",
  label: "Ollama",
  enabled: true,
  managed: false,
  isDefault: false,
  models: [],
} as unknown as ModelSetupProviderRow;

const readyPayload = {
  needsSetup: false,
  providers: [managedRow, existingRow],
  defaultModel: "deepseek/deepseek-chat",
} as unknown as ModelSetupListPayload;

const emptyPayload = {
  needsSetup: true,
  providers: [],
} as unknown as ModelSetupListPayload;

type GwMock = ReturnType<typeof makeGw>;

function makeGw(listPayload: ModelSetupListPayload, presets: { id: string; label: string }[] = []) {
  return vi.fn(async (method: string) => {
    if (method === "pinkie.modelSetup.presets") {
      return { presets };
    }
    if (method === "pinkie.modelSetup.list") {
      return listPayload;
    }
    throw new Error(`unexpected method ${method}`);
  });
}

function makeStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => {
      store.clear();
    },
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

function makeRoot(gw?: GwMock, pathname = "/chat") {
  const setTimeoutSpy = vi.fn((fn: () => void, ms?: number) => globalThis.setTimeout(fn, ms));
  const clearTimeoutSpy = vi.fn((id?: ReturnType<typeof setTimeout>) => {
    globalThis.clearTimeout(id);
  });
  const setIntervalSpy = vi.fn((fn: () => void, ms?: number) => globalThis.setInterval(fn, ms));
  const clearIntervalSpy = vi.fn((id?: ReturnType<typeof setInterval>) => {
    globalThis.clearInterval(id);
  });
  const root: ModelSetupBootRoot = {
    document,
    location: { pathname, hash: "", assign: vi.fn() } as unknown as Location,
    sessionStorage: makeStorage(),
    confirm: vi.fn(() => false),
    setTimeout: setTimeoutSpy as unknown as typeof setTimeout,
    clearTimeout: clearTimeoutSpy as unknown as typeof clearTimeout,
    setInterval: setIntervalSpy as unknown as typeof setInterval,
    clearInterval: clearIntervalSpy as unknown as typeof clearInterval,
    dispatchEvent: vi.fn(() => true),
  };
  if (gw) {
    root[SIDEBAR_KEY] = { gwRequest: gw };
  }
  return { root, setTimeoutSpy, clearTimeoutSpy, setIntervalSpy, clearIntervalSpy };
}

const handles: ModelSetupBootHandle[] = [];

function install(root: ModelSetupBootRoot): ModelSetupBootHandle {
  const handle = installModelSetup(root);
  if (!handle) {
    throw new Error("installModelSetup returned null");
  }
  handles.push(handle);
  return handle;
}

function requireApi(handle: ModelSetupBootHandle) {
  const api = handle.api;
  if (!api) {
    throw new Error("model setup api not published");
  }
  return api;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await new Promise<void>((resolve) => {
      globalThis.setTimeout(resolve, 0);
    });
  }
}

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("installModelSetup native publish", () => {
  it("synchronously publishes the setup key when absent", () => {
    const { root } = makeRoot();
    expect(Object.hasOwn(root, SETUP_KEY)).toBe(false);
    const api = requireApi(install(root));
    expect(root[SETUP_KEY]).toBe(api);
  });

  it("does not add a separate native flag key to root", () => {
    const { root } = makeRoot();
    install(root);
    expect(Object.getOwnPropertyNames(root)).not.toContain("__pinkieModelSetupNative");
  });

  it("stays inert when legacy already owns the setup key", () => {
    const { root } = makeRoot();
    const legacy = { legacy: true };
    root[SETUP_KEY] = legacy;
    const handle = install(root);
    expect(handle.api).toBeNull();
    expect(root[SETUP_KEY]).toBe(legacy);
    expect(Object.getOwnPropertyNames(root)).not.toContain("__pinkieModelSetupNative");
  });

  it("returns null without a document", () => {
    const { root } = makeRoot();
    delete root.document;
    expect(installModelSetup(root)).toBeNull();
    expect(root[SETUP_KEY]).toBeUndefined();
  });
});

describe("legacy injection guard", () => {
  it("stays inert when the legacy injection already owns the setup key", async () => {
    const gw = makeGw(emptyPayload);
    const { root } = makeRoot(gw);
    const legacy = { legacy: true };
    root[SETUP_KEY] = legacy;
    const handle = install(root);
    expect(handle.api).toBeNull();
    expect(root[SETUP_KEY]).toBe(legacy);
    await flush();
    expect(gw).not.toHaveBeenCalled();
    expect(document.querySelector(".pinkie-model-guide")).toBeNull();
    handle.dispose();
    expect(root[SETUP_KEY]).toBe(legacy);
  });
});

describe("native mount and api surface", () => {
  it("publishes a frozen api with mount/refresh/openSettings/checkGuide", () => {
    const { root } = makeRoot(makeGw(readyPayload));
    const handle = install(root);
    const api = requireApi(handle);
    expect(root[SETUP_KEY]).toBe(api);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(api).toSorted()).toEqual(["checkGuide", "mount", "openSettings", "refresh"]);
    for (const key of ["mount", "refresh", "openSettings", "checkGuide"] as const) {
      expect(typeof api[key]).toBe("function");
    }
  });

  it("mounts the settings card with heading and add-provider button", () => {
    const { root } = makeRoot();
    const api = requireApi(install(root));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const card = api.mount(container);
    expect(card.id).toBe("pinkie-model-setup");
    expect(container.querySelector("#pinkie-model-setup")).toBe(card);
    expect(card.querySelector("h3")?.textContent).toBe("模型服务");
    const buttons = Array.from(card.querySelectorAll("button")).map((node) => node.textContent);
    expect(buttons).toContain("＋ 添加服务商");
    expect(card.querySelector(".pinkie-model-setup__list")).not.toBeNull();
  });

  it("uses the shared page key SVG instead of a platform-dependent emoji", () => {
    const { root } = makeRoot();
    const card = requireApi(install(root)).mount(document.body);
    const icon = card.querySelector(".pinkie-user-settings__icon");
    const svg = icon?.querySelector("svg.pinkie-page-mark");
    expect(icon?.textContent).toBe("");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(
      "M13 14a6 6 0 1 0-3-3l-7 7v3h4v-3h3Zm3-7h.1",
    );
  });

  it.each([false, true])("mount focus prefers an official card if present (%s)", (hasOfficial) => {
    const { root, setTimeoutSpy } = makeRoot();
    root.sessionStorage?.setItem("pinkie-model-setup-focus", "1");
    const card = requireApi(install(root)).mount(document.body);
    const cardScroll = vi.fn();
    card.scrollIntoView = cardScroll;
    // The Product extension may mount after native model setup has scheduled focus.
    const official = document.createElement("section");
    official.id = "pinkie-official-service";
    const officialScroll = vi.fn();
    official.scrollIntoView = officialScroll;
    if (hasOfficial) {
      document.body.prepend(official);
    }
    const focus = setTimeoutSpy.mock.calls.find(([, ms]) => ms === 300)?.[0];
    expect(focus).toBeTypeOf("function");
    focus?.();
    expect(root.sessionStorage?.getItem("pinkie-model-setup-focus")).toBeNull();
    expect(officialScroll).toHaveBeenCalledTimes(hasOfficial ? 1 : 0);
    expect(cardScroll).toHaveBeenCalledTimes(hasOfficial ? 0 : 1);
    expect(hasOfficial ? officialScroll : cardScroll).toHaveBeenCalledWith({
      block: "start",
      behavior: "smooth",
    });
  });

  it.each([false, true])(
    "guide navigation focuses official service before model setup (%s)",
    (hasOfficial) => {
      const { root, setTimeoutSpy } = makeRoot();
      const api = requireApi(install(root));
      const card = api.mount(document.body);
      const cardScroll = vi.fn();
      card.scrollIntoView = cardScroll;
      const official = document.createElement("section");
      official.id = "pinkie-official-service";
      const officialScroll = vi.fn();
      official.scrollIntoView = officialScroll;
      api.openSettings();
      if (hasOfficial) {
        document.body.prepend(official);
      }
      const focus = setTimeoutSpy.mock.calls.find(([, ms]) => ms === 600)?.[0];
      expect(focus).toBeTypeOf("function");
      focus?.();
      expect(root.location?.assign).toHaveBeenCalledWith("/settings/general");
      expect(root.sessionStorage?.getItem("pinkie-model-setup-focus")).toBe("1");
      expect(officialScroll).toHaveBeenCalledTimes(hasOfficial ? 1 : 0);
      expect(cardScroll).toHaveBeenCalledTimes(hasOfficial ? 0 : 1);
    },
  );

  it("refresh loads providers through gwRequest and renders rows", async () => {
    const gw = makeGw(readyPayload);
    const { root } = makeRoot(gw);
    const api = requireApi(install(root));
    const container = document.createElement("div");
    document.body.appendChild(container);
    api.mount(container);
    await api.refresh();
    await flush();

    expect(gw).toHaveBeenCalledWith("pinkie.modelSetup.list", {}, expect.any(Number));
    expect(gw).toHaveBeenCalledWith("pinkie.modelSetup.presets", {}, expect.any(Number));

    const rows = Array.from(
      container.querySelectorAll<HTMLElement>(".pinkie-model-setup__provider"),
    );
    expect(rows).toHaveLength(2);

    const [first, second] = rows;
    expect(first.querySelector(".pinkie-model-setup__provider-title")?.textContent).toContain(
      "DeepSeek",
    );
    expect(first.querySelector(".pinkie-model-setup__provider-title")?.textContent).toContain(
      "默认",
    );
    expect(first.querySelector(".pinkie-model-setup__provider-meta")?.textContent).toBe(
      providerMeta(managedRow),
    );
    expect(first.querySelector(".pinkie-model-setup__provider-actions")).not.toBeNull();
    expect(first.querySelector(".pinkie-model-setup__caps")).not.toBeNull();

    expect(second.querySelector(".pinkie-model-setup__provider-title")?.textContent).toContain(
      "本机已有",
    );
    expect(second.querySelector(".pinkie-model-setup__provider-meta")?.textContent).toBe(
      providerMeta(existingRow),
    );
    expect(second.querySelector(".pinkie-model-setup__provider-actions")).toBeNull();
  });

  it("renders the empty hint when no providers exist", async () => {
    const gw = makeGw({ needsSetup: false, providers: [] } as unknown as ModelSetupListPayload);
    const { root } = makeRoot(gw);
    const api = requireApi(install(root));
    const container = document.createElement("div");
    document.body.appendChild(container);
    api.mount(container);
    await api.refresh();
    expect(container.querySelector(".pinkie-model-setup__empty")).not.toBeNull();
    expect(container.querySelectorAll(".pinkie-model-setup__provider")).toHaveLength(0);
  });
});

describe("model setup wizard entry points", () => {
  const presets = [{ id: "deepseek", label: "Example provider" }];

  function clickButton(card: HTMLElement, label: string) {
    const button = Array.from(card.querySelectorAll("button")).find(
      (item) => item.textContent === label,
    );
    if (!button) {
      throw new Error(`Missing button: ${label}`);
    }
    button.click();
  }

  it("opens the picker on first setup and lets the user reopen it after cancelling", async () => {
    const gw = makeGw(emptyPayload, presets);
    const { root } = makeRoot(gw, "/settings/general");
    const card = requireApi(install(root)).mount(document.body);
    await flush();
    const wizard = ".pinkie-model-setup__wizard";
    expect(
      card.querySelector(".pinkie-model-setup__list")?.nextElementSibling?.matches(wizard),
    ).toBe(true);
    expect(card.querySelector(wizard)?.textContent).toContain("Example provider");
    expect(card.querySelector<HTMLElement>(".pinkie-model-setup__status")?.hidden).toBe(true);
    clickButton(card, "取消");
    expect(card.querySelector(wizard)).toBeNull();
    clickButton(card, "＋ 添加服务商");
    expect(card.querySelectorAll(wizard)).toHaveLength(1);
    expect(card.querySelector(wizard)?.textContent).toContain("Example provider");
    expect(
      gw.mock.calls.every(([method]) =>
        ["pinkie.modelSetup.list", "pinkie.modelSetup.presets"].includes(method),
      ),
    ).toBe(true);
  });

  it("opens the selected provider in edit mode and closes on back", async () => {
    const gw = makeGw({ providers: [{ ...managedRow, preset: "deepseek" }] }, presets);
    const { root } = makeRoot(gw, "/settings/general");
    const card = requireApi(install(root)).mount(document.body);
    await flush();
    expect(card.querySelector(".pinkie-model-setup__wizard")).toBeNull();
    clickButton(card, "编辑");
    expect(card.querySelector(".pinkie-model-setup__step")?.textContent).toBe("编辑 · DeepSeek");
    clickButton(card, "返回");
    expect(card.querySelector(".pinkie-model-setup__wizard")).toBeNull();
    expect(card.querySelector(".pinkie-model-setup__provider")).not.toBeNull();
  });
});

describe("checkGuide", () => {
  it("shows the guide dialog on /chat when setup is needed", async () => {
    const gw = makeGw(emptyPayload);
    const { root } = makeRoot(gw);
    const api = requireApi(install(root));
    await api.checkGuide();
    await flush();
    const guides = document.querySelectorAll(".pinkie-model-guide");
    expect(guides).toHaveLength(1);
    const guide = guides[0];
    expect(guide.getAttribute("role")).toBe("dialog");
    expect(guide.textContent).toContain("先给碧琪接上一个模型");
    expect(guide.querySelector(".pinkie-model-guide__text")?.textContent).toBe(
      "现在还没有能用的模型。登录官方服务，或者接上自己的服务商，就能开始聊天。",
    );
    expect(gw).toHaveBeenCalledWith("pinkie.modelSetup.list", {}, 10000);
  });

  it("does not show the guide when a model is ready", async () => {
    const gw = makeGw(readyPayload);
    const { root } = makeRoot(gw);
    const api = requireApi(install(root));
    await api.checkGuide();
    await flush();
    expect(gw).toHaveBeenCalledWith("pinkie.modelSetup.list", {}, 10000);
    expect(document.querySelector(".pinkie-model-guide")).toBeNull();
  });

  it("does not show the guide on settings pages", async () => {
    const { root } = makeRoot(makeGw(emptyPayload), "/settings/general");
    const api = requireApi(install(root));
    await api.checkGuide();
    await flush();
    expect(document.querySelector(".pinkie-model-guide")).toBeNull();
  });

  it("stays hidden after the user dismissed it this session", async () => {
    const { root } = makeRoot(makeGw(emptyPayload));
    root.sessionStorage?.setItem("pinkie-model-setup-later", "1");
    const api = requireApi(install(root));
    await api.checkGuide();
    await flush();
    expect(document.querySelector(".pinkie-model-guide")).toBeNull();
  });
});

describe("dispose", () => {
  it("removes the guide overlay and deletes the published api", async () => {
    const { root } = makeRoot(makeGw(emptyPayload));
    const handle = install(root);
    const api = requireApi(handle);
    await api.checkGuide();
    await flush();
    expect(document.querySelector(".pinkie-model-guide")).not.toBeNull();

    handle.dispose();
    expect(document.querySelector(".pinkie-model-guide")).toBeNull();
    expect(Object.hasOwn(root, SETUP_KEY)).toBe(false);
    expect(handle.api).toBeNull();
  });

  it("clears pending timers and intervals", () => {
    const { root, setTimeoutSpy, clearTimeoutSpy, setIntervalSpy, clearIntervalSpy } = makeRoot();
    const handle = install(root);
    const api = requireApi(handle);
    // No gateway yet: checkGuide retries via a timeout, mount polls via an interval.
    expect(setTimeoutSpy).toHaveBeenCalled();
    const container = document.createElement("div");
    document.body.appendChild(container);
    api.mount(container);
    expect(setIntervalSpy).toHaveBeenCalled();

    const timeoutIds = setTimeoutSpy.mock.results.map((result) => result.value);
    const intervalIds = setIntervalSpy.mock.results.map((result) => result.value);

    handle.dispose();
    for (const id of timeoutIds) {
      expect(clearTimeoutSpy).toHaveBeenCalledWith(id);
    }
    for (const id of intervalIds) {
      expect(clearIntervalSpy).toHaveBeenCalledWith(id);
    }
    expect(Object.hasOwn(root, SETUP_KEY)).toBe(false);
  });

  it("is idempotent and leaves a foreign setup key alone", () => {
    const { root } = makeRoot();
    const handle = install(root);
    const foreign = { foreign: true };
    root[SETUP_KEY] = foreign;
    handle.dispose();
    handle.dispose();
    expect(root[SETUP_KEY]).toBe(foreign);
  });
});

describe("model-setup.css guardrails", () => {
  const candidates = [
    path.resolve(process.cwd(), "ui/src/styles/model-setup.css"),
    path.resolve(process.cwd(), "src/styles/model-setup.css"),
  ];
  const cssPath = candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[1];
  const css = fs.readFileSync(cssPath, "utf8");

  it("uses zero !important", () => {
    expect(css.match(/!\s*important/gi) ?? []).toHaveLength(0);
  });

  it("scopes the provider list under the user settings page", () => {
    expect(css).toContain("#laolao-user-settings .pinkie-model-setup__list");
  });

  it("styles the main-screen guide", () => {
    expect(css).toContain(".pinkie-model-guide");
  });
});

it("does not retry the model guide between beforeunload and pagehide", async () => {
  const gw = makeGw(readyPayload);
  const { root } = makeRoot(gw);
  const api = requireApi(install(root));
  await flush();
  gw.mockClear();
  window.dispatchEvent(new Event("beforeunload"));
  await api.checkGuide(1);
  expect(gw).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("pagehide"));
  const show = new Event("pageshow");
  Object.defineProperty(show, "persisted", { value: true });
  window.dispatchEvent(show);
  await api.checkGuide();
  expect(gw).toHaveBeenCalledWith("pinkie.modelSetup.list", {}, 10_000);
});

it("does not retry a definitive unsupported guide read, but still retries a transient failure", async () => {
  vi.useFakeTimers();
  try {
    const gw = vi.fn(async () => {
      throw new Error("unknown method: pinkie.modelSetup.list");
    });
    const { root } = makeRoot(gw as unknown as GwMock);
    const api = requireApi(install(root));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(gw).toHaveBeenCalledTimes(1);
    gw.mockRejectedValueOnce(new Error("gateway unavailable"));
    await api.checkGuide();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(gw).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
