/* @vitest-environment jsdom */

// K6: native update dialog boot (replaces laolao-update-dialog.js + .css).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installUpdateBackground } from "./update-background-boot.ts";
import { UPDATE_READY_NOTICE_KEY, UPDATE_READY_TOAST_ID } from "./update-background.ts";
import {
  UPDATE_DIALOG_ID,
  UPDATE_ROUTE_KEY,
  installUpdateDialog,
  type UpdateDialogBoot,
  type UpdateDialogTarget,
} from "./update-dialog-boot.ts";

const DIALOG_KEY = "__pinkieUpdateDialog";
const RESULT_KEY = "__pinkieUpdateResult";
const PROGRESS_KEY = "__pinkieUpdateProgress";
let boot: UpdateDialogBoot | null = null;

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

type Deferred = { resolve: (value: unknown) => void; reject: (error: unknown) => void };

/** pywebview-style API whose calls stay pending until the test settles them. */
function windowsApi() {
  const calls: { method: string; args: unknown[]; settle: Deferred }[] = [];
  const make =
    (method: string) =>
    (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        calls.push({ method, args, settle: { resolve, reject } });
      });
  return {
    calls,
    api: {
      check_for_updates: make("check"),
      prepare_update: make("prepare"),
      apply_update: make("apply"),
    },
  };
}

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
const dialog = () => document.getElementById(UPDATE_DIALOG_ID);
const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  dialog()?.querySelector(selector) as T;
const text = (selector: string) => $(selector)?.textContent ?? "";

beforeEach(() => {
  document.documentElement.dataset.laolaoMode = "chat";
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.innerHTML = "";
  delete document.documentElement.dataset.laolaoMode;
});

describe("installUpdateDialog ownership", () => {
  it("stays inert when a legacy injection owns any of the three bridge names", () => {
    for (const key of [DIALOG_KEY, RESULT_KEY, PROGRESS_KEY]) {
      const legacy = () => true;
      const target: UpdateDialogTarget = { document, [key]: legacy };
      expect(installUpdateDialog(target)).toBeNull();
      expect(target[key]).toBe(legacy);
    }
  });

  it("publishes writable bridges so a late legacy script can still assign them", () => {
    const target: UpdateDialogTarget = { document, localStorage: memoryStorage() };
    boot = installUpdateDialog(target);
    expect(target[DIALOG_KEY]).toBe(boot?.bridge);
    expect(typeof target[RESULT_KEY]).toBe("function");
    expect(typeof target[PROGRESS_KEY]).toBe("function");
    expect(() => {
      target[PROGRESS_KEY] = () => undefined;
    }).not.toThrow();
  });

  it("returns null without a document", () => {
    expect(installUpdateDialog({})).toBeNull();
  });
});

describe("open() support check", () => {
  it("refuses without an updater bridge or outside the real modes", () => {
    const bare: UpdateDialogTarget = { document, localStorage: memoryStorage() };
    boot = installUpdateDialog(bare);
    expect(boot?.bridge.open()).toBe(false);
    boot?.dispose();

    const { api } = windowsApi();
    boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
    document.documentElement.dataset.laolaoMode = "settings";
    expect(boot?.bridge.open()).toBe(false);
    expect(dialog()).toBeNull();
    for (const mode of ["chat", "project", "thinking", "learning", "unrestricted", "metre"]) {
      document.documentElement.dataset.laolaoMode = mode;
      expect(boot?.bridge.open()).toBe(true);
    }
  });
});

describe("Windows updater flow (pywebview api)", () => {
  it("check → available → download with progress → verify → ready → install", async () => {
    const { api, calls } = windowsApi();
    const target: UpdateDialogTarget = {
      document,
      localStorage: memoryStorage({ [UPDATE_ROUTE_KEY]: "official" }),
      pywebview: { api },
    };
    boot = installUpdateDialog(target);
    expect(boot?.bridge.open()).toBe(true);
    expect(dialog()?.dataset.stage).toBe("check");
    expect(document.activeElement).toBe($(".pinkie-upd"));
    expect(calls[0]).toMatchObject({ method: "check", args: ["official"] });

    calls[0].settle.resolve({ available: true, version: "3.0.0" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("available");
    expect(text("#pinkie-upd-title")).toBe("有新版本啦");
    expect(text(".pinkie-upd__version")).toBe("新版本 3.0.0");
    expect($(".pinkie-upd__route").hidden).toBe(false);

    $(".pinkie-upd__primary").click();
    expect(calls[1]).toMatchObject({ method: "prepare", args: ["official"] });
    const progress = target[PROGRESS_KEY] as (event: unknown) => void;
    progress({
      stage: "download",
      downloaded: 1048576,
      total: 4194304,
      bytesPerSecond: 1048576,
      etaSeconds: 3,
    });
    expect(text(".pinkie-upd__measure strong")).toBe("1.0 MB / 4.0 MB");
    expect(text(".pinkie-upd__measure span")).toBe("25%");
    expect($(".pinkie-upd__track").getAttribute("aria-valuenow")).toBe("25");
    expect(($(".pinkie-upd__track").firstElementChild as HTMLElement).style.width).toBe("25%");
    progress({ stage: "download", downloaded: 2097152, total: null });
    expect($(".pinkie-upd__track").classList.contains("is-indeterminate")).toBe(true);
    expect(($(".pinkie-upd__track").firstElementChild as HTMLElement).style.width).toBe("");
    progress({ stage: "verify" });
    progress({ stage: "metadata", version: "3.0.0", notes: "一\n二\n三\n四" });
    expect(dialog()?.dataset.stage).toBe("verify");
    expect($(".pinkie-upd__notes").hidden).toBe(false);

    calls[1].settle.resolve({ ready: true });
    await flush();
    expect(dialog()?.dataset.stage).toBe("ready");
    expect(text(".pinkie-upd__primary")).toBe("安装并重启");

    $(".pinkie-upd__primary").click();
    expect(calls[2]).toMatchObject({ method: "apply" });
    expect($<HTMLButtonElement>(".pinkie-upd__close").disabled).toBe(true);
    calls[2].settle.resolve({ started: false, message: "安装暂不可用" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("error");
    expect(text("#pinkie-upd-intro")).toBe("安装暂不可用");
    expect(boot?.state().errorAt).toBe(3);
    expect($(".pinkie-upd__manual").hidden).toBe(false);
    expect($(".pinkie-upd__steps li.failed span").textContent).toBe("安装");
  });

  it.each(["v3.0.0.0", "2.9.9", "not-a-release"])(
    "rejects stale or invalid offers for a known installed version (%s)",
    async (version) => {
      const { api, calls } = windowsApi();
      boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
      const stale = { available: true, ready: true, version, currentVersion: "3.0" };
      boot?.bridge.open(stale);
      expect(calls[0]?.method).toBe("check");
      calls[0].settle.resolve(stale);
      await flush();
      expect(dialog()?.dataset.stage).toBe("current");
      expect(calls.map(({ method }) => method)).toEqual(["check"]);
    },
  );

  it.each([
    ["Windows", { summary: "碧琪的新安装版", details: ["更新后会自动打开"] }],
    ["portable", { notes: "碧琪的新便携版\n设置会自动保留" }],
  ])(
    "renders the verified %s offer and its release notes without another download",
    async (platform, notes) => {
      const { api, calls } = windowsApi();
      boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
      boot?.bridge.open();
      calls[0].settle.resolve({
        available: true,
        ready: true,
        version: "3.1.0",
        currentVersion: "v3.0.0.0",
        ...notes,
      });
      await flush();
      expect(dialog()?.dataset.stage).toBe("ready");
      expect(text(".pinkie-upd__summary > span")).toBe(
        platform === "Windows" ? "碧琪的新安装版" : "碧琪的新便携版",
      );
      expect(text(".pinkie-upd__notes li span")).toBe(
        platform === "Windows" ? "更新后会自动打开" : "设置会自动保留",
      );
      expect(calls.map(({ method }) => method)).toEqual(["check"]);
    },
  );

  it("clears a ready offer when the native bridge now reports that version installed", async () => {
    const { api, calls } = windowsApi();
    boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
    const offer = { available: true, ready: true, version: "3.1", currentVersion: "3.0" };
    boot?.bridge.open(offer);
    expect(dialog()?.dataset.stage).toBe("ready");
    boot?.bridge.open({ ...offer, currentVersion: "3.1.0" });
    expect(dialog()?.dataset.stage).toBe("check");
    calls[0].settle.resolve({ available: false, currentVersion: "3.1.0" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("current");
  });

  it("rejects clicks from detached dialogs and never paints or closes a replacement DOM owner", async () => {
    const { api, calls } = windowsApi();
    boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
    const offer = { available: true, ready: true, version: "3.1", currentVersion: "3.0" };
    expect(boot?.bridge.open(offer)).toBe(true);
    const stalePrimary = $(".pinkie-upd__primary");
    const staleClose = $(".pinkie-upd__close");
    staleClose.click();
    expect(boot?.bridge.open(offer)).toBe(true);
    stalePrimary.click();
    staleClose.click();
    expect(dialog()?.dataset.stage).toBe("ready");
    expect(calls).toHaveLength(0);
    const currentPrimary = $(".pinkie-upd__primary");
    currentPrimary.click();
    expect(calls.map(({ method }) => method)).toEqual(["apply"]);
    calls[0].settle.resolve({ started: false, message: "not started" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("error");
    const old = dialog()!;
    const foreign = document.createElement("div");
    foreign.id = UPDATE_DIALOG_ID;
    foreign.textContent = "replacement";
    old.replaceWith(foreign);
    currentPrimary.click();
    expect(boot?.bridge.open(offer)).toBe(false);
    boot?.dispose();
    expect(foreign.isConnected).toBe(true);
    expect(foreign.textContent).toBe("replacement");
    expect(calls).toHaveLength(1);
  });

  it("ignores progress when no request is running", () => {
    const { api } = windowsApi();
    const target: UpdateDialogTarget = {
      document,
      localStorage: memoryStorage(),
      pywebview: { api },
    };
    boot = installUpdateDialog(target);
    (target[PROGRESS_KEY] as (event: unknown) => void)({ stage: "verify" });
    expect(boot?.state().stage).toBe("check");
  });

  it("remembers a route change and re-checks on the new route", async () => {
    const { api, calls } = windowsApi();
    const storage = memoryStorage({ [UPDATE_ROUTE_KEY]: "official" });
    boot = installUpdateDialog({ document, localStorage: storage, pywebview: { api } });
    boot?.bridge.open({ available: true, version: "3.0.0" });
    expect(calls).toHaveLength(0);
    const mirror = $(`.pinkie-upd__segments button[data-route="mirror"]`);
    expect(mirror.getAttribute("aria-checked")).toBe("false");
    mirror.click();
    expect(storage.data.get(UPDATE_ROUTE_KEY)).toBe("mirror");
    expect(calls[0]).toMatchObject({ method: "check", args: ["mirror"] });
    expect(text("#pinkie-upd-intro")).toBe("正在通过国内线路连接更新服务。");
    calls[0].settle.reject(new Error("offline"));
    await flush();
    expect(dialog()?.dataset.stage).toBe("error");
    expect($(".pinkie-upd__switch").hidden).toBe(true);
    expect(mirror.getAttribute("aria-checked")).toBe("true");
  });

  it("does not change the selected route through hidden controls during an in-flight or verified update", async () => {
    const { api, calls } = windowsApi();
    const storage = memoryStorage({ [UPDATE_ROUTE_KEY]: "official" });
    boot = installUpdateDialog({ document, localStorage: storage, pywebview: { api } });
    boot?.bridge.open({ available: true, version: "3.0.0" });
    $(".pinkie-upd__primary").click();
    const mirror = $('[data-route="mirror"]');
    mirror.click();
    expect(calls.map(({ method, args }) => [method, args])).toEqual([["prepare", ["official"]]]);
    expect(storage.data.get(UPDATE_ROUTE_KEY)).toBe("official");
    calls[0].settle.resolve({ ready: true });
    await flush();
    expect(dialog()?.dataset.stage).toBe("ready");
    mirror.click();
    expect(calls).toHaveLength(1);
    expect(dialog()?.dataset.stage).toBe("ready");
    expect(storage.data.get(UPDATE_ROUTE_KEY)).toBe("official");
  });

  it("closes on Escape and returns focus to the opener, except while installing", async () => {
    const { api, calls } = windowsApi();
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
    boot?.bridge.open({ available: true });
    dialog()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);

    boot?.bridge.open({ available: true });
    $(".pinkie-upd__primary").click();
    calls[0].settle.resolve({ ready: true });
    await flush();
    $(".pinkie-upd__primary").click();
    expect(dialog()?.dataset.stage).toBe("install");
    dialog()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(dialog()).not.toBeNull();
  });
});

describe("update dialog keyboard navigation", () => {
  function openAvailable() {
    const { api, calls } = windowsApi();
    const localStorage = memoryStorage({ [UPDATE_ROUTE_KEY]: "official" });
    boot = installUpdateDialog({ document, localStorage, pywebview: { api } });
    boot?.bridge.open({ available: true, version: "3.0.0" });
    return { calls, localStorage };
  }

  function press(key: string, options?: KeyboardEventInit) {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key,
      ...options,
    });
    document.activeElement?.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("wraps the opening Shift+Tab and lets Escape return focus to the launcher", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { calls } = openAvailable();
    const close = $(".pinkie-upd__close");
    const primary = $(".pinkie-upd__primary");
    // jsdom has no layout. Only these two buttons are needed to exercise the focus boundary.
    for (const button of [close, primary]) {
      Object.defineProperty(button, "offsetParent", { value: dialog() });
    }
    expect(document.activeElement).toBe($(".pinkie-upd"));
    expect(press("Tab", { shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(primary);
    expect(press("Tab")).toBe(true);
    expect(document.activeElement).toBe(close);
    press("Escape");
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(calls).toHaveLength(0);
  });

  it("moves route focus with arrows without choosing a different source or checking again", () => {
    const { calls, localStorage } = openAvailable();
    const official = $('[data-route="official"]');
    const mirror = $('[data-route="mirror"]');
    official.focus();
    for (const [key, next] of [
      ["ArrowRight", mirror],
      ["ArrowRight", official],
      ["ArrowLeft", mirror],
      ["ArrowDown", official],
      ["ArrowUp", mirror],
    ] as const) {
      expect(press(key)).toBe(true);
      expect(document.activeElement).toBe(next);
    }
    for (const options of [{ altKey: true }, { metaKey: true }, { isComposing: true }]) {
      expect(press("ArrowLeft", options)).toBe(false);
      expect(document.activeElement).toBe(mirror);
    }
    expect(official.getAttribute("aria-checked")).toBe("true");
    expect(mirror.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem(UPDATE_ROUTE_KEY)).toBe("official");
    expect(calls).toHaveLength(0);
  });

  it("keeps focus inside during a route recheck and lets Escape return it after a failure", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { calls, localStorage } = openAvailable();
    const official = $('[data-route="official"]');
    const mirror = $('[data-route="mirror"]');
    const panel = $(".pinkie-upd");
    official.focus();
    expect(press("ArrowRight")).toBe(true);
    expect(document.activeElement).toBe(mirror);
    // jsdom does not synthesize a click from Enter.
    mirror.click();
    expect(localStorage.getItem(UPDATE_ROUTE_KEY)).toBe("mirror");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "check", args: ["mirror"] });
    expect(dialog()?.dataset.stage).toBe("check");
    expect($(".pinkie-upd__route").hidden).toBe(true);
    expect(document.activeElement).toBe(panel);

    calls[0].settle.reject(new Error("offline"));
    await flush();
    expect(dialog()?.dataset.stage).toBe("error");
    expect($(".pinkie-upd__route").hidden).toBe(false);
    expect(document.activeElement).toBe(panel);
    expect(press("Escape")).toBe(true);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("marks the route recheck busy before focus listeners can reopen it", async () => {
    const { calls } = openAvailable();
    const mirror = $('[data-route="mirror"]');
    const busyOnFocus: boolean[] = [];
    $(".pinkie-upd").addEventListener(
      "focus",
      () => {
        busyOnFocus.push(boot?.state().busy === true);
        boot?.bridge.open();
      },
      { once: true },
    );
    mirror.focus();
    mirror.click();
    expect(calls).toHaveLength(1);
    expect(busyOnFocus).toEqual([true]);
    calls[0].settle.resolve({ available: false });
    await flush();
    expect(dialog()?.dataset.stage).toBe("current");
  });

  it("keeps focus inside when the alternate route button disappears during a check", async () => {
    const { calls } = openAvailable();
    boot?.bridge.open();
    calls[0].settle.resolve({ temporaryError: true });
    await flush();
    const alternate = $(".pinkie-upd__switch");
    expect(alternate.hidden).toBe(false);
    alternate.focus();
    alternate.click();
    expect(calls[1]).toMatchObject({ method: "check", args: ["mirror"] });
    expect(alternate.hidden).toBe(true);
    expect(document.activeElement).toBe($(".pinkie-upd"));
    calls[1].settle.resolve({ available: true, version: "3.0.1" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("available");
    expect(document.activeElement).toBe($(".pinkie-upd"));
  });

  it.each(["the close button", "outside the dialog"])(
    "does not steal focus from %s during a route recheck",
    async (location) => {
      const { calls } = openAvailable();
      const outside = document.createElement("button");
      document.body.append(outside);
      const focused = location === "the close button" ? $(".pinkie-upd__close") : outside;
      focused.focus();
      $('[data-route="mirror"]').click();
      expect(dialog()?.dataset.stage).toBe("check");
      expect(document.activeElement).toBe(focused);
      calls[0].settle.reject(new Error("offline"));
      await flush();
      expect(dialog()?.dataset.stage).toBe("error");
      expect(document.activeElement).toBe(focused);
    },
  );

  it("does not move focus or recheck when activating the already selected route", () => {
    const { calls } = openAvailable();
    const official = $('[data-route="official"]');
    official.focus();
    official.click();
    expect(dialog()?.dataset.stage).toBe("available");
    expect(document.activeElement).toBe(official);
    expect(calls).toHaveLength(0);
  });
});

describe("macOS updater flow (laolaoUpdate message handler)", () => {
  it("posts check requests and resolves them through __pinkieUpdateResult", async () => {
    const messages: { action: string; request: number; route?: string }[] = [];
    const target: UpdateDialogTarget = {
      document,
      localStorage: memoryStorage({ [UPDATE_ROUTE_KEY]: "mirror" }),
      __pinkieMacUpdaterV2: true,
      webkit: {
        messageHandlers: { laolaoUpdate: { postMessage: (m) => void messages.push(m as never) } },
      },
    };
    boot = installUpdateDialog(target);
    expect(boot?.bridge.open()).toBe(true);
    expect(messages[0]).toMatchObject({ action: "check", route: "mirror" });
    const result = target[RESULT_KEY] as (id: unknown, value: unknown) => void;
    result(messages[0].request, { supported: true, available: true, unchangedCheckout: true });
    await flush();
    expect(text("#pinkie-upd-title")).toBe("源码没有新提交");
    result(messages[0].request, { available: false });
    await flush();
    expect(dialog()?.dataset.stage).toBe("available");
  });

  it("renders unknown-size progress and final macOS notes without using stale events", async () => {
    const messages: { action: string; request: number }[] = [];
    const target: UpdateDialogTarget = {
      document,
      localStorage: memoryStorage(),
      __pinkieMacUpdaterV2: true,
      webkit: {
        messageHandlers: { laolaoUpdate: { postMessage: (m) => void messages.push(m as never) } },
      },
    };
    boot = installUpdateDialog(target);
    const respond = target[RESULT_KEY] as (id: number, value: unknown) => void;
    const progress = target[PROGRESS_KEY] as (value: unknown) => void;
    boot?.bridge.open();
    progress({ stage: "download", downloaded: 31, total: null });
    expect(dialog()?.dataset.stage).toBe("check");
    respond(messages[0].request, { available: true, version: "3.0.0", summary: "旧的检查说明" });
    await flush();
    $(".pinkie-upd__primary").click();
    expect(messages[1].action).toBe("prepare");
    progress({ stage: "download", downloaded: 3145728, total: null, etaSeconds: 4 });
    expect(text(".pinkie-upd__measure strong")).toBe("已下载 3.0 MB");
    expect($(".pinkie-upd__track").getAttribute("aria-valuenow")).toBeNull();
    expect(text(".pinkie-upd__detail span:last-child")).toBe("暂时拿不到文件总大小");
    progress({ stage: "verify" });
    progress({ stage: "download", downloaded: 4194304, total: null });
    expect(dialog()?.dataset.stage).toBe("verify");
    progress({
      stage: "metadata",
      version: "3.1.0",
      notes: "碧琪的 macOS 新变化\n安装完成后自动回来",
    });
    respond(messages[1].request, { ready: true, version: "3.1.0" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("ready");
    expect(text(".pinkie-upd__summary > span")).toBe("碧琪的 macOS 新变化");
    expect(text(".pinkie-upd__notes li span")).toBe("安装完成后自动回来");
  });

  it("preserves the final platform receipt, keeps the same prepare in background, and does not restart a check after install is accepted", async () => {
    const messages: { action: string; request: number; route?: string }[] = [];
    const target: UpdateDialogTarget = {
      document,
      localStorage: memoryStorage({ [UPDATE_ROUTE_KEY]: "mirror" }),
      __pinkieMacUpdaterV2: true,
      webkit: {
        messageHandlers: { laolaoUpdate: { postMessage: (m) => void messages.push(m as never) } },
      },
    };
    boot = installUpdateDialog(target);
    const respond = target[RESULT_KEY] as (id: number, value: unknown) => void;
    const progress = target[PROGRESS_KEY] as (value: unknown) => void;
    boot?.bridge.open();
    respond(messages[0].request, { available: true, version: "3.0.0", currentVersion: "2.9.0" });
    await flush();
    $(".pinkie-upd__primary").click();
    expect(messages[1]).toMatchObject({ action: "prepare", route: "mirror" });
    progress({
      stage: "download",
      downloaded: 1048576,
      total: 4194304,
      bytesPerSecond: 1048576,
      etaSeconds: 3,
    });
    expect($(".pinkie-upd__track").getAttribute("aria-valuenow")).toBe("25");
    $(".pinkie-upd__primary").click();
    expect(dialog()).toBeNull();
    boot?.bridge.open();
    expect(dialog()?.dataset.stage).toBe("download");
    expect(messages).toHaveLength(2);
    progress({ stage: "verify" });
    progress({ stage: "metadata", version: "3.1.0", notes: "新说明\n第二条" });
    respond(messages[1].request, {
      ready: true,
      available: true,
      version: "3.1.0",
      currentVersion: "3.0.0",
      manualUrl: "https://example.invalid/manual-fixture",
    });
    await flush();
    expect(dialog()?.dataset.stage).toBe("ready");
    expect(boot?.state().info).toMatchObject({
      currentVersion: "3.0.0",
      manualUrl: "https://example.invalid/manual-fixture",
      version: "3.1.0",
      notes: "新说明\n第二条",
    });
    $(".pinkie-upd__primary").click();
    expect(messages[2].action).toBe("apply");
    respond(messages[2].request, { started: false, message: "暂时无法安装" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("error");
    expect($<HTMLAnchorElement>(".pinkie-upd__manual").href).toBe(
      "https://example.invalid/manual-fixture",
    );
    $(".pinkie-upd__primary").click();
    expect(messages[3].action).toBe("apply");
    respond(messages[3].request, { started: true });
    await flush();
    expect(dialog()?.dataset.stage).toBe("install");
    boot?.bridge.open();
    expect(messages).toHaveLength(4);
    expect(dialog()?.dataset.stage).toBe("install");
    expect(boot?.bridge.showInstalled({ version: "3.1.0", notes: "新的安装" })).toBe(false);
  });

  it("never lets a disposed bridge delete a replacement, reopen, or accept its old result ID in a new owner", async () => {
    const messages: { action: string; request: number }[] = [];
    const target: UpdateDialogTarget = {
      document,
      localStorage: memoryStorage(),
      __pinkieMacUpdaterV2: true,
      webkit: {
        messageHandlers: { laolaoUpdate: { postMessage: (m) => void messages.push(m as never) } },
      },
    };
    const old = installUpdateDialog(target)!;
    old.bridge.open();
    const staleId = messages[0].request;
    const foreign = () => undefined;
    target[PROGRESS_KEY] = foreign;
    old.dispose();
    expect(target[PROGRESS_KEY]).toBe(foreign);
    expect(old.bridge.open()).toBe(false);
    expect(dialog()).toBeNull();
    delete target[PROGRESS_KEY];
    boot = installUpdateDialog(target);
    boot?.bridge.open();
    expect(messages[1].request).not.toBe(staleId);
    const respond = target[RESULT_KEY] as (id: unknown, value: unknown) => void;
    respond(staleId, { available: true, version: "9.9" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("check");
    respond(messages[1].request, { available: false });
    await flush();
    expect(dialog()?.dataset.stage).toBe("current");
  });

  it("times a request out into the error stage", async () => {
    const timers: { handler: () => void; ms: number }[] = [];
    const target: UpdateDialogTarget = {
      document,
      localStorage: memoryStorage(),
      __pinkieMacUpdaterV2: true,
      webkit: { messageHandlers: { laolaoUpdate: { postMessage: () => undefined } } },
      setTimeout: (handler, ms) => timers.push({ handler, ms }),
      clearTimeout: () => undefined,
    };
    boot = installUpdateDialog(target);
    boot?.bridge.open();
    expect(timers[0].ms).toBe(150_000);
    timers[0].handler();
    await flush();
    expect(dialog()?.dataset.stage).toBe("error");
    expect(boot?.state().errorAt).toBe(0);
  });

  it("needs the mac updater flag before it will use the message handler", () => {
    boot = installUpdateDialog({
      document,
      localStorage: memoryStorage(),
      webkit: { messageHandlers: { laolaoUpdate: { postMessage: () => undefined } } },
    });
    expect(boot?.bridge.open()).toBe(false);
  });
});

describe("showInstalled()", () => {
  it("shows the installed card only when there are notes", () => {
    const { api } = windowsApi();
    boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
    expect(boot?.bridge.showInstalled({ version: "1" })).toBe(false);
    expect(dialog()).toBeNull();
    expect(
      boot?.bridge.showInstalled({
        version: "2.5.48",
        summary: "碧琪变快了。",
        details: ["图标更清楚了"],
      }),
    ).toBe(true);
    expect(dialog()?.dataset.stage).toBe("installed");
    expect(text(".pinkie-upd__version")).toBe("现在是 2.5.48");
    expect($(".pinkie-upd__panel").hidden).toBe(true);
    expect(text(".pinkie-upd__notes li span")).toBe("图标更清楚了");
    $(".pinkie-upd__primary").click();
    expect(dialog()).toBeNull();
  });

  it("toggles long notes behind 听碧琪一件件说", () => {
    const { api } = windowsApi();
    boot = installUpdateDialog({ document, localStorage: memoryStorage(), pywebview: { api } });
    boot?.bridge.showInstalled({ notes: "一\n二\n三\n四" });
    const more = $(".pinkie-upd__more");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect($(".pinkie-upd__notes ul").hidden).toBe(true);
    more.click();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.textContent).toBe("先说到这儿");
    expect(dialog()?.querySelectorAll(".pinkie-upd__notes li")).toHaveLength(3);
  });
});

describe("update-dialog.css", () => {
  const css = readFileSync(join(import.meta.dirname, "../../styles/update-dialog.css"), "utf8");
  it("follows the K6 CSS rules", () => {
    expect(css).not.toMatch(/!important/);
    expect(css).not.toMatch(/light-dark\(/);
    expect(css).not.toMatch(/:host-context/);
    expect(css).not.toMatch(/data-pinkie-night/);
    expect(css).toMatch(/:root\[data-theme-mode="dark"\] #pinkie-update-v2 \.pinkie-upd \{/);
  });

  it("lets [hidden] beat every single-id display rule", () => {
    expect(css).toMatch(/#pinkie-update-v2#pinkie-update-v2 \[hidden\] \{\s*display: none;/);
  });
});

describe("manual preparation publishes the existing background-ready badge", () => {
  const offer = { available: true, version: "3.1.0", currentVersion: "3.0.0", notes: "合成说明" };

  it("marks the native window update button only after a newer verified package, with no extra prepare/apply", async () => {
    const { api, calls } = windowsApi();
    const storage = memoryStorage();
    const target: UpdateDialogTarget = { document, localStorage: storage, pywebview: { api } };
    document.body.innerHTML =
      '<div id="pinkie-native-window-controls"><button data-act="update" title="检查更新" aria-label="检查更新"></button></div>';
    const button = document.querySelector<HTMLButtonElement>('[data-act="update"]')!;
    boot = installUpdateDialog(target);
    const background = installUpdateBackground(target, boot);
    try {
      boot?.bridge.open(offer);
      $(".pinkie-upd__primary").click();
      boot?.bridge.open(offer); // reopening during prepare does not start another request
      expect(calls.map((call) => call.method)).toEqual(["prepare"]);
      expect(button.classList.contains("has-update")).toBe(false);
      expect(storage.data.has(UPDATE_READY_NOTICE_KEY)).toBe(false);
      const progress = target[PROGRESS_KEY] as (event: unknown) => void;
      progress({ stage: "verify" });
      expect(button.classList.contains("has-update")).toBe(false);
      // Prepare may return just the verification flag, without repeating offer metadata.
      calls[0].settle.resolve({ ready: true });
      await flush();
      expect(dialog()?.dataset.stage).toBe("ready");
      expect(boot?.state().info).toMatchObject({ ...offer, ready: true });
      expect(button.classList.contains("has-update")).toBe(true);
      expect(button.title).toBe("新版 3.1.0 已就绪，点击查看安装选项");
      expect(button.getAttribute("aria-label")).toBe(button.title);
      expect(storage.data.get(UPDATE_READY_NOTICE_KEY)).toBe("3.1.0");
      expect(document.getElementById(UPDATE_READY_TOAST_ID)).toBeNull(); // already in foreground dialog
      $(".pinkie-upd__later").click();
      boot?.bridge.open();
      expect(dialog()?.dataset.stage).toBe("ready");
      expect(calls.map((call) => call.method)).toEqual(["prepare"]);
    } finally {
      background?.dispose();
    }
  });

  it("uses the current compatible receiver after a retry, and does not publish on errors or stale packages", async () => {
    const { api, calls } = windowsApi();
    const old = vi.fn();
    const target: UpdateDialogTarget = {
      document,
      pywebview: { api },
      Pinkie: { updates: { ready: old } },
    };
    boot = installUpdateDialog(target);
    boot?.bridge.open(offer);
    $(".pinkie-upd__primary").click();
    calls[0].settle.resolve({ ready: false, message: "校验失败" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("error");
    expect(old).not.toHaveBeenCalled();
    $(".pinkie-upd__primary").click();
    calls[1].settle.reject(new Error("offline"));
    await flush();
    expect(old).not.toHaveBeenCalled();
    $(".pinkie-upd__primary").click();
    calls[2].settle.resolve({ ready: true, version: "3.0.0", currentVersion: "3.0.0" });
    await flush();
    expect(dialog()?.dataset.stage).toBe("current");
    expect(old).not.toHaveBeenCalled();
    boot?.bridge.open(offer);
    $(".pinkie-upd__primary").click();
    const receiver = {
      ready: vi.fn(function (this: unknown) {
        expect(this).toBe(receiver);
        throw new Error("notice unavailable");
      }),
    };
    target.Pinkie = { updates: receiver }; // owner may be loaded/replaced during prepare
    calls[3].settle.resolve({ ready: true, version: "3.1.0" });
    await flush();
    expect(old).not.toHaveBeenCalled();
    expect(receiver.ready).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ...offer, ready: true }),
    );
    expect(dialog()?.dataset.stage).toBe("ready"); // notification failure is not verification failure
    expect(calls.map((call) => call.method)).toEqual(Array(4).fill("prepare"));
  });

  it("does not announce a late successful prepare after disposal", async () => {
    const { api, calls } = windowsApi();
    const ready = vi.fn();
    boot = installUpdateDialog({ document, pywebview: { api }, Pinkie: { updates: { ready } } });
    boot?.bridge.open(offer);
    $(".pinkie-upd__primary").click();
    boot?.dispose();
    calls[0].settle.resolve({ ready: true });
    await flush();
    expect(ready).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("uses the same successful prepare notification via the existing Mac result bridge", async () => {
    const messages: { action: string; request: number }[] = [];
    const ready = vi.fn();
    const target: UpdateDialogTarget = {
      document,
      __pinkieMacUpdaterV2: true,
      Pinkie: { updates: { ready } },
      webkit: {
        messageHandlers: {
          laolaoUpdate: { postMessage: (message) => void messages.push(message as never) },
        },
      },
    };
    boot = installUpdateDialog(target);
    boot?.bridge.open(offer);
    $(".pinkie-upd__primary").click();
    const respond = target[RESULT_KEY] as (id: number, value: unknown) => void;
    respond(messages[0].request, { ready: true });
    await flush();
    expect(messages.map((message) => message.action)).toEqual(["prepare"]);
    expect(ready).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ...offer, ready: true }),
    );
    respond(messages[0].request, { ready: true });
    await flush();
    expect(ready).toHaveBeenCalledTimes(1);
  });
});
