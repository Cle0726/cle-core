// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreHistoryAfterEach } from "../../test-helpers/restore-history.ts";
import {
  installMetreEngine,
  isLegacyMetreEngineInstalled,
  LEGACY_SCRIPT_SELECTOR,
} from "./metre-engine-boot.ts";
import { createEngineMenu, UPSTREAM_EVENT } from "./metre-engine-menu.ts";
import { mountEngineSettings, type SettingsHost } from "./metre-engine-settings.ts";
import { createEngineStore, type EngineCatalog } from "./metre-engine-store.ts";

const SESSION = "agent:metre:dashboard:current";
const SIDEBAR_KEY = "__laolaoSidebar";
const TOAST_KEY = "__laolaoToast";
// Same filter as the boot: only Metre sessions count.
const urlSession = () => {
  const key = new URL(location.href).searchParams.get("session") || "";
  return key.startsWith("agent:metre:") ? key : "";
};
const catalog: EngineCatalog = {
  enabled: true,
  engines: [
    {
      id: "claudeAgent",
      name: "Claude Code",
      state: "ready",
      plan: "Claude Max",
      models: [
        { slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isDefault: true },
        { slug: "claude-opus-5-5", name: "Opus 5.5" },
      ],
    },
    { id: "codex", name: "Codex", state: "signin", text: "还没登录" },
  ],
  levels: [
    { id: "full-access", name: "全放手" },
    { id: "approval-required", name: "每步都问" },
  ],
};

function makeRpc(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const rpc = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    calls.push(method);
    if (method in overrides) {
      const value = overrides[method];
      return typeof value === "function" ? (value as (p: unknown) => unknown)(params) : value;
    }
    switch (method) {
      case "pinkie.engines.catalog":
        return catalog;
      case "pinkie.engines.players":
        return { players: [] };
      case "pinkie.engines.session":
        return { pref: { engine: "metre" } };
      case "pinkie.engines.choose":
        return { pref: { engine: "metre", ...params } };
      case "pinkie.engines.status":
        return { enabled: true };
      case "pinkie.engines.enable":
        return { enabled: params?.on === true };
      default:
        return {};
    }
  });
  return { rpc, calls };
}

function setUrl(session: string | null) {
  history.replaceState(
    null,
    "",
    session ? `/chat?session=${encodeURIComponent(session)}` : "/chat",
  );
}

function composer() {
  document.body.innerHTML =
    '<div class="chat-main"><div class="agent-chat__input"><div class="agent-chat__composer-controls"><span class="pinkie-baton"></span></div></div></div>';
  return document.querySelector(".agent-chat__composer-controls") as HTMLElement;
}

restoreHistoryAfterEach();

beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  setUrl(SESSION);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.head.querySelectorAll("script").forEach((s) => s.remove());
  const scope = globalThis as unknown as Record<string, unknown>;
  delete scope.Pinkie;
  delete scope[SIDEBAR_KEY];
  delete scope[TOAST_KEY];
});

describe("metre-engine store", () => {
  it.each(["load", "choose", "choose-error"])(
    "drops a late %s after switching sessions",
    async (operation) => {
      let key = SESSION;
      const toast = vi.fn();
      let finish!: () => void;
      const rpc = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              finish = () =>
                operation === "choose" ? resolve({}) : reject(new Error("old error"));
            }),
        )
        .mockResolvedValue({});
      const store = createEngineStore({ rpc, toast, sessionKey: () => key });
      store.key = key;
      const old = operation === "load" ? store.loadView() : store.choose({ engine: "metre" });
      key = SESSION + "-next";
      await store.loadView();
      const current = store.view;
      const listener = vi.fn();
      store.onChange(listener);
      finish();
      await old;
      expect(store.view).toBe(current);
      expect(store.view).toEqual({});
      expect(toast).not.toHaveBeenCalled();
      expect(listener).not.toHaveBeenCalled();
    },
  );
  it("engine notes keep the injection's wording", async () => {
    const { rpc } = makeRpc();
    const store = createEngineStore({ rpc, toast: vi.fn(), sessionKey: () => SESSION });
    expect(store.engineNote(null)).toBe("外部引擎没打开");
    await store.loadCatalog();
    expect(store.engineNote(store.engineRow("claudeAgent"))).toBe("Claude Max");
    expect(store.engineNote(store.engineRow("codex"))).toBe("还没登录");
    expect(store.engineNote({ id: "x", state: "ready", quota: { state: "out" } })).toBe(
      "额度用完了",
    );
    expect(store.nameOf("kiro")).toBe("Kiro");
  });

  it("caches the catalog for 15s unless forced", async () => {
    let t = 1000;
    const { rpc, calls } = makeRpc();
    const store = createEngineStore({
      rpc,
      toast: vi.fn(),
      sessionKey: () => SESSION,
      now: () => t,
    });
    await store.loadCatalog();
    await store.loadCatalog();
    t += 16_000;
    await store.loadCatalog();
    await store.loadCatalog(true);
    expect(calls.filter((m) => m === "pinkie.engines.catalog")).toHaveLength(3);
  });

  it("choose toasts the hand-over and the level", async () => {
    const toast = vi.fn();
    const { rpc } = makeRpc();
    const store = createEngineStore({ rpc, toast, sessionKey: () => SESSION });
    await store.loadCatalog();
    await store.choose({ engine: "claudeAgent", model: "claude-opus-5-5" });
    expect(rpc).toHaveBeenCalledWith(
      "pinkie.engines.choose",
      { sessionKey: SESSION, engine: "claudeAgent", model: "claude-opus-5-5" },
      30000,
    );
    expect(toast).toHaveBeenCalledWith("这个会话交给 Claude Code");
    await store.choose({ level: "approval-required" });
    expect(toast).toHaveBeenLastCalledWith("放手程度：每步都问");
  });
});

describe("metre-engine menu", () => {
  const setup = (overrides: Record<string, unknown> = {}) => {
    const { rpc } = makeRpc(overrides);
    const store = createEngineStore({ rpc, toast: vi.fn(), sessionKey: urlSession });
    const menu = createEngineMenu({
      doc: document,
      win: window,
      store,
      isMetre: () => true,
      repaint: vi.fn(),
    });
    return { rpc, store, menu };
  };

  it("draws the injection's menu DOM: title, groups, levels", async () => {
    const controls = composer();
    const { menu } = setup();
    await menu.open(controls);
    const node = document.querySelector(".pk-eng-menu");
    expect(node?.getAttribute("role")).toBe("menu");
    expect(node?.querySelector(".pk-eng-menu__title")?.textContent).toBe("Engine");
    expect(node?.querySelector(".pk-eng-menu__sub")).toBeNull();
    const names = [...document.querySelectorAll(".pk-eng-menu__name")].map((n) => n.textContent);
    expect(names.slice(0, 3)).toEqual(["Metre", "Claude Code", "Codex"]);
    const groups = [...document.querySelectorAll(".pk-eng-menu__group")].map((n) => n.textContent);
    expect(groups).toEqual(["能用", "还要设置一下"]);
    expect(
      node?.querySelector(".pk-eng-menu__item[aria-checked='true'] .pk-eng-menu__name")
        ?.textContent,
    ).toBe("Metre");
    // levels live outside the scrolling body
    expect(node?.querySelector(":scope > .pk-eng-menu__levels .pk-eng-seg")?.textContent).toBe(
      "全放手",
    );
  });

  it("models step: sub title for metre-fav and the pk-eng-upstream event", async () => {
    const controls = composer();
    const { menu } = setup();
    const seen: unknown[] = [];
    document.addEventListener(UPSTREAM_EVENT, (event) => seen.push((event as CustomEvent).detail));
    await menu.open(controls, "models", "claudeAgent");
    expect(document.querySelector(".pk-eng-menu__sub")?.textContent).toBe("Claude Code 用哪个模型");
    const items = [
      ...document.querySelectorAll('.pk-eng-menu__body > .pk-eng-menu__item[role="menuitemradio"]'),
    ];
    expect(items.map((i) => i.querySelector(".pk-eng-menu__name")?.textContent)).toEqual([
      "Sonnet 5.5",
      "Opus 5.5",
    ]);
    expect(items[0].querySelector(".pk-eng-menu__note")?.textContent).toBe(
      "claude-sonnet-5-5 · 默认",
    );
    expect(seen).toHaveLength(1);
    expect((seen[0] as { row: { id: string } }).row.id).toBe("claudeAgent");
  });

  it("an engine that is not set up opens its setup card", async () => {
    const controls = composer();
    const { menu } = setup();
    await menu.open(controls);
    const codex = [...document.querySelectorAll<HTMLElement>(".pk-eng-menu__item")].find(
      (i) => i.querySelector(".pk-eng-menu__name")?.textContent === "Codex",
    );
    expect(codex?.classList.contains("pk-eng-menu__item--row")).toBe(true);
    codex?.click();
    await vi.waitFor(() =>
      expect(document.querySelector(".pk-eng-menu__sub")?.textContent).toBe("Codex 还要设置一下"),
    );
    expect(document.querySelector(".pk-eng-setup .pk-eng-cmd")).not.toBeNull();
  });

  it("Esc closes the menu and focuses the chip; no menu → Esc passes through", async () => {
    composer();
    const { menu } = setup();
    menu.attach();
    menu.paintComposerChip();
    const chip = document.querySelector<HTMLButtonElement>(".pk-eng-chip");
    expect(chip?.previousElementSibling?.classList.contains("pinkie-baton")).toBe(true);
    chip?.focus();
    await menu.open(chip as HTMLElement);
    const esc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(menu.isOpen()).toBe(false);
    expect(document.activeElement).toBe(chip);
    const again = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
    menu.detach();
  });

  it("composer chip shows the chosen engine and is not redrawn needlessly", async () => {
    const controls = composer();
    const { menu, store } = setup();
    menu.paintComposerChip();
    const first = controls.querySelector(".pk-eng-chip");
    expect(first?.querySelector(".pk-eng-chip__name")?.textContent).toBe("Metre");
    menu.paintComposerChip();
    expect(controls.querySelector(".pk-eng-chip")).toBe(first);
    await store.loadCatalog();
    store.view = { pref: { engine: "claudeAgent" } };
    menu.paintComposerChip();
    expect(controls.querySelectorAll(".pk-eng-chip")).toHaveLength(1);
    expect(controls.querySelector(".pk-eng-chip__name")?.textContent).toBe("Claude Code");
    setUrl("agent:main:x");
    menu.paintComposerChip();
    expect(controls.querySelector(".pk-eng-chip")).toBeNull();
  });
});

describe("metre-engine settings switch", () => {
  it("turning off takes two clicks; the host mounts once", async () => {
    const { rpc } = makeRpc();
    const store = createEngineStore({ rpc, toast: vi.fn(), sessionKey: () => SESSION });
    const host = document.createElement("div") as SettingsHost;
    const control = document.createElement("div");
    host.pinkieKit = { row: () => ({ control }), setPressed: vi.fn() };
    document.body.append(host);
    const deps = { doc: document, store, repaint: vi.fn() };
    expect(mountEngineSettings(host, deps)).toBe(true);
    expect(mountEngineSettings(host, deps)).toBe(false);
    const [, off] = [...control.querySelectorAll<HTMLButtonElement>("button")];
    await vi.waitFor(() => expect(off.disabled).toBe(false));
    off.click();
    await Promise.resolve();
    expect(off.textContent).toBe("再点一次关掉");
    expect(rpc).not.toHaveBeenCalledWith("pinkie.engines.enable", { on: false }, 30000);
    off.click();
    await vi.waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("pinkie.engines.enable", { on: false }, 30000),
    );
  });
});

describe("metre-engine boot", () => {
  const legacyTag = () => {
    const script = document.createElement("script");
    script.setAttribute("src", "/laolao-metre-engine.js?v=1");
    document.head.append(script);
    return script;
  };
  const scope = globalThis as unknown as Record<string, unknown>;

  it("detects only the main injection, not the upstream file", () => {
    const upstream = document.createElement("script");
    upstream.setAttribute("src", "/laolao-metre-engine-upstream.js");
    document.head.append(upstream);
    expect(isLegacyMetreEngineInstalled(document)).toBe(false);
    legacyTag();
    expect(document.querySelector(LEGACY_SCRIPT_SELECTOR)).not.toBeNull();
    expect(isLegacyMetreEngineInstalled(document)).toBe(true);
  });

  it("stands down while the legacy injection is on the page, takes over once it is gone", async () => {
    vi.useFakeTimers();
    const tag = legacyTag();
    const { rpc, calls } = makeRpc();
    scope[SIDEBAR_KEY] = { gwRequest: rpc };
    const controls = composer();
    const boot = installMetreEngine();
    expect(boot).not.toBeNull();
    window.dispatchEvent(new CustomEvent("pinkie:composer-chips"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toEqual([]);
    expect(controls.querySelector(".pk-eng-chip")).toBeNull();

    tag.remove();
    await vi.advanceTimersByTimeAsync(3100);
    expect(calls).toContain("pinkie.engines.session");
    expect(controls.querySelectorAll(".pk-eng-chip")).toHaveLength(1);
    boot?.dispose();
  });

  it("publishes Pinkie.metreEngine; a taken slot keeps it inert", () => {
    const boot = installMetreEngine();
    const slot = (scope.Pinkie as Record<string, unknown>).metreEngine as Record<string, unknown>;
    expect(slot.store).toBe(boot?.store);
    expect(installMetreEngine()).toBeNull();
    boot?.dispose();
  });

  it("reports a missing gateway with the injection's text", async () => {
    const toast = vi.fn();
    scope[TOAST_KEY] = toast;
    const boot = installMetreEngine();
    await boot?.store.choose({ engine: "metre" });
    expect(toast).toHaveBeenCalledWith("还没连上本机服务");
    boot?.dispose();
  });
});
