import { afterEach, describe, expect, it, vi } from "vitest";
import { installStartupHome, STARTUP_HOME_KEY, type StartupHomeBoot } from "./startup-home-boot.ts";

type Host = Window & Record<string, unknown>;
const host = window as unknown as Host;
const SIDEBAR = "__laolaoSidebar";
const SESSION_TOOLS = "PinkieSessionTools";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const ROOT_ATTRS = [
  "data-laolao-startup-home",
  "data-laolao-startup-ready",
  "data-laolao-startup-reveal",
  "data-laolao-startup-busy",
  "data-laolao-mode",
];

describe("K6-20 startup-home boot (laolao-startup-home.js)", () => {
  let boot: StartupHomeBoot | null = null;

  const install = (href = "http://localhost/chat?session=agent:main:main") => {
    boot = installStartupHome(host, {
      sessionStorage: memoryStorage(),
      localStorage: memoryStorage(),
      getHref: () => href,
      getNavigationType: () => "navigate",
    });
    return boot;
  };

  afterEach(() => {
    boot?.dispose();
    boot = null;
    for (const key of [STARTUP_HOME_KEY, SIDEBAR, SESSION_TOOLS]) {
      delete host[key];
    }
    for (const attr of ROOT_ATTRS) {
      document.documentElement.removeAttribute(attr);
    }
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("publishes the legacy window.__laolaoStartupHome contract", () => {
    const installed = install();
    const api = host[STARTUP_HOME_KEY] as Record<string, unknown>;
    expect(api).toBe(installed?.api);
    expect(Object.keys(api).toSorted()).toEqual(
      [
        "active",
        "busy",
        "delegateNativeSend",
        "leave",
        "mount",
        "refreshRecent",
        "sendFromHome",
        "status",
      ].toSorted(),
    );
    expect(Object.isFrozen(api)).toBe(true);
    const descriptor = Object.getOwnPropertyDescriptor(host, STARTUP_HOME_KEY);
    expect(descriptor?.writable).toBe(true);
    expect(descriptor?.configurable).toBe(true);
  });

  it("is inert when the legacy injection already owns the global", () => {
    const legacy = { status: () => null };
    host[STARTUP_HOME_KEY] = legacy;
    expect(installStartupHome(host)).toBeNull();
    expect(host[STARTUP_HOME_KEY]).toBe(legacy);
  });

  it("activates on a cold /chat launch and reports the legacy status fields", () => {
    const installed = install()!;
    expect(installed.decision.active).toBe(true);
    expect(installed.api.active).toBe(true);
    expect(installed.api.busy).toBe(false);
    expect(document.documentElement.getAttribute("data-laolao-startup-home")).toBe("1");
    const status = installed.api.status();
    expect(status).toMatchObject({ active: true, busy: false, mode: "chat", draft: null });
    expect(status.sessionKey).toBe("agent:main:main");
  });

  it("updates the same home section's accessible name when switching Chat and Metre", async () => {
    const root = document.documentElement;
    root.setAttribute("data-laolao-mode", "chat");
    const main = document.createElement("div");
    main.className = "chat-main";
    document.body.append(main);
    install();
    const selector = ".laolao-startup-home";
    const home = main.querySelector(selector);
    expect(home?.getAttribute("aria-label")).toBe("碧琪的首页");

    for (const [mode, label] of [
      ["metre", "首页"],
      ["chat", "碧琪的首页"],
    ] as const) {
      root.setAttribute("data-laolao-mode", mode);
      window.dispatchEvent(new Event("laolao:modechange"));
      await vi.waitFor(() => {
        expect(home?.getAttribute("aria-label")).toBe(label);
        expect(main.querySelectorAll(selector)).toHaveLength(1);
        expect(main.querySelector(selector)).toBe(home);
      });
    }
  });

  it("stays inactive away from /chat", () => {
    const installed = install("http://localhost/settings")!;
    expect(installed.api.active).toBe(false);
    expect(document.documentElement.hasAttribute("data-laolao-startup-home")).toBe(false);
  });

  it("prepares the home under the splash once it starts leaving", async () => {
    const splash = document.createElement("div");
    splash.id = "laolao-splash";
    document.body.append(splash);
    install();
    expect(document.documentElement.hasAttribute("data-laolao-startup-reveal")).toBe(false);
    splash.classList.add("is-fx-leaving");
    await vi.waitFor(() =>
      expect(document.documentElement.getAttribute("data-laolao-startup-reveal")).toBe("1"),
    );
  });

  it("reads window.__laolaoSidebar.gwRequest when it is needed, not at install", async () => {
    const main = document.createElement("div");
    main.className = "chat-main";
    document.body.append(main);
    const installed = install()!;
    expect(main.querySelector(".laolao-startup-home")).not.toBeNull();
    const gwRequest = vi.fn(async (method: string) =>
      method === "sessions.list" ? { sessions: [] } : {},
    );
    host[SIDEBAR] = { gwRequest };
    installed.api.refreshRecent();
    await vi.waitFor(() =>
      expect(gwRequest).toHaveBeenCalledWith(
        "sessions.list",
        expect.objectContaining({ agentId: "main" }),
      ),
    );
  });

  it("does not send from home while PinkieSessionTools.dispatchSavePending says so", async () => {
    const installed = install()!;
    const dispatchSavePending = vi.fn(() => true);
    host[SESSION_TOOLS] = { dispatchSavePending };
    const input = document.createElement("textarea");
    input.value = "你好";
    await expect(installed.api.sendFromHome(input, null)).resolves.toBe(false);
    expect(dispatchSavePending).toHaveBeenCalledWith("agent:main:main");
  });

  it("re-mounts when the app swaps children under <body> while active", async () => {
    const installed = install()!;
    const mount = vi.spyOn(installed.controller, "mount");
    document.body.append(document.createElement("main"));
    await vi.waitFor(() => expect(mount).toHaveBeenCalled());
  });

  it("dispose clears the home and the global", () => {
    install();
    boot?.dispose();
    boot = null;
    expect(Object.hasOwn(host, STARTUP_HOME_KEY)).toBe(false);
  });

  it("returns null without a document", () => {
    expect(installStartupHome({} as Record<string, unknown>)).toBeNull();
  });
});
