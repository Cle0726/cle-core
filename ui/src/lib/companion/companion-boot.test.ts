import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPANION_KEY, installCompanion, type CompanionBoot } from "./companion-boot.ts";

type Host = Window & Record<string, unknown>;
const host = window as unknown as Host;

const KEYS = [
  "__laolaoSidebar",
  "__pinkieRest",
  "__pinkieImmersion",
  "__pinkiePower",
  "__pinkieLibrary",
  "__pinkieCompanionPreview",
  "__pinkieBuddyRig",
  "__pinkieQuiet",
  "__pinkieSelectionActions",
  "PinkieTuning",
  "Pinkie",
  COMPANION_KEY,
];

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

function composerShell() {
  const shell = document.createElement("div");
  shell.className = "agent-chat__composer-shell";
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  shell.append(input);
  document.body.append(shell);
  return shell;
}

describe("K6-20 companion boot (laolao-companion.js)", () => {
  let boot: CompanionBoot | null = null;
  let perf = 0;

  const install = () => {
    boot = installCompanion(host, {
      storage: memoryStorage(),
      perfNow: () => perf,
      random: () => 0.5,
      isReducedMotion: () => true,
      autoStart: false,
      logger: { warn: () => {}, error: () => {} },
    });
    return boot;
  };

  beforeEach(() => {
    perf = 0;
  });

  afterEach(() => {
    boot?.dispose();
    boot = null;
    for (const key of KEYS) {
      delete host[key];
    }
    document.documentElement.removeAttribute("data-laolao-mode");
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("publishes the legacy window.__pinkieBuddy contract", () => {
    const installed = install();
    expect(installed).not.toBeNull();
    const api = host[COMPANION_KEY] as Record<string, unknown>;
    expect(api).toBe(installed?.api);
    expect(Object.keys(api).toSorted()).toEqual(
      [
        "ambient",
        "burst",
        "explain",
        "onSend",
        "openSettings",
        "prefs",
        "quotes",
        "rig",
        "say",
        "setState",
        "startFocus",
        "stopFocus",
        "toggleMenu",
      ].toSorted(),
    );
    expect(Object.isFrozen(api)).toBe(true);
    const descriptor = Object.getOwnPropertyDescriptor(host, COMPANION_KEY);
    expect(descriptor?.writable).toBe(true);
    expect(descriptor?.configurable).toBe(true);
  });

  it("is inert when the legacy injection already owns the global", () => {
    const legacy = { say: () => {} };
    host[COMPANION_KEY] = legacy;
    expect(installCompanion(host)).toBeNull();
    expect(host[COMPANION_KEY]).toBe(legacy);
  });

  it("yields to a pending classic script but mounts for a disabled placeholder", () => {
    const script = document.createElement("script");
    script.src = "/laolao-companion.js?v=1";
    script.defer = true;
    document.head.append(script);
    try {
      expect(install()).toBeNull();
      script.type = "application/x-pinkie-legacy";
      expect(install()).not.toBeNull();
    } finally {
      script.remove();
    }
  });

  it("stops retaining the quiet hook when its native registration can be removed", () => {
    const unregister = vi.fn();
    host["__pinkieQuiet"] = { register: vi.fn(), unregister };
    const installed = install()!;
    installed.dispose();
    installed.dispose();
    expect(unregister).toHaveBeenCalledExactlyOnceWith("companion");
  });

  it("prefs is a live view: power-settings' in-place write reaches the controller", () => {
    const installed = install()!;
    const prefs = installed.api.prefs;
    expect(prefs.ambient).toBe(installed.controller.getPrefs().ambient);
    const sync = vi.spyOn(installed.controller.ambient, "sync");
    prefs.ambient = false;
    expect(installed.controller.getPrefs().ambient).toBe(false);
    expect({ ...prefs, ambient: true }.ambient).toBe(true);
    expect(Object.keys({ ...prefs })).toEqual(Object.keys(installed.controller.getPrefs()));
    expect(sync).not.toHaveBeenCalled(); // setPref calls the internal sync, not the facade
  });

  it("registers 问碧琪 with the legacy selection registry, else the native one", () => {
    const legacy = { register: vi.fn() };
    host["__pinkieSelectionActions"] = legacy;
    install();
    expect(legacy.register).toHaveBeenCalledWith(
      "ask",
      expect.objectContaining({ id: "ask", order: 2 }),
    );
    boot?.dispose();
    delete host[COMPANION_KEY];
    delete host["__pinkieSelectionActions"];

    const native = { register: vi.fn() };
    host.Pinkie = { selectionActions: native };
    install();
    expect(native.register).toHaveBeenCalledWith("ask", expect.objectContaining({ id: "ask" }));
  });

  it("registers with window.__pinkieQuiet and forwards suspend / resume", () => {
    const register = vi.fn();
    host["__pinkieQuiet"] = { register };
    const installed = install()!;
    expect(register).toHaveBeenCalledWith("companion", expect.any(Object));
    const hooks = register.mock.calls[0][1] as { suspend(): void; resume(): void };
    hooks.suspend();
    expect(installed.controller.isSuspended()).toBe(true);
    hooks.resume();
    expect(installed.controller.isSuspended()).toBe(false);
  });

  it("mounts the buddy into the composer and speaks escaped text through say", () => {
    const shell = composerShell();
    const installed = install()!;
    installed.controller.mount();
    expect(shell.querySelector(".pinkie-buddy")).not.toBeNull();
    installed.api.say("<b>小心</b>");
    const bubble = shell.querySelector(".pinkie-buddy__bubble");
    expect(bubble?.textContent).toContain("<b>小心</b>");
    expect(bubble?.querySelector("b")).toBeNull();
  });

  it("attaches the rig through window.__pinkieBuddyRig once the page settles", () => {
    composerShell();
    const rig = { destroy: vi.fn(), setMood: vi.fn(), setImage: vi.fn(async () => true) };
    const attach = vi.fn((_figure: HTMLElement) => rig);
    const warm = vi.fn();
    host["__pinkieBuddyRig"] = { attach, warm };
    const installed = install()!;
    installed.controller.mount();
    expect(attach).not.toHaveBeenCalled();
    perf = 2000;
    installed.controller.mount();
    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls[0][0]).toBe(document.querySelector(".pinkie-buddy__figure"));
    expect(installed.api.rig).toBe(rig);
  });

  it("attaches after the rig bridge arrives past the first eligible mount", () => {
    composerShell();
    const installed = install()!;
    installed.controller.mount();
    perf = 2000;
    installed.controller.mount();
    const attach = vi.fn(() => ({
      destroy: vi.fn(),
      setMood: vi.fn(),
      setImage: vi.fn(async () => true),
    }));
    host["__pinkieBuddyRig"] = { attach };

    installed.controller.mount();
    expect(attach).toHaveBeenCalledTimes(1);
    expect(installed.api.rig).not.toBeNull();
  });

  it("reads __laolaoSidebar.gwRequest at call time", async () => {
    composerShell();
    const installed = install()!;
    installed.controller.mount();
    const gwRequest = vi.fn(async () => ({ text: "一种工具" }));
    host["__laolaoSidebar"] = { gwRequest, state: { projects: {} } };
    await installed.api.explain("Agent");
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.companion.ask",
      expect.objectContaining({ kind: "explain" }),
      expect.any(Number),
    );
  });

  it("shows 进阶调节 in the menu only while window.__pinkiePower is present", () => {
    composerShell();
    const installed = install()!;
    installed.controller.mount();
    installed.api.toggleMenu();
    const labels = () =>
      [...document.querySelectorAll(".pinkie-buddy__menu .pinkie-buddy__item")].map(
        (item) => item.textContent ?? "",
      );
    expect(labels().some((t) => t.includes("进阶调节"))).toBe(false);
    installed.controller.hideMenu();

    const open = vi.fn();
    host["__pinkiePower"] = { open };
    installed.api.toggleMenu();
    const item = [
      ...document.querySelectorAll<HTMLElement>(".pinkie-buddy__menu .pinkie-buddy__item"),
    ].find((el) => el.textContent?.includes("进阶调节"));
    expect(item).toBeDefined();
    item?.click();
    expect(open).toHaveBeenCalled();
  });

  it("dispose removes the buddy and the global", () => {
    composerShell();
    install()!.controller.mount();
    boot?.dispose();
    boot = null;
    expect(Object.hasOwn(host, COMPANION_KEY)).toBe(false);
    expect(document.querySelector(".pinkie-buddy")).toBeNull();
  });

  it("returns null without a document", () => {
    expect(installCompanion({} as Record<string, unknown>)).toBeNull();
  });
});
