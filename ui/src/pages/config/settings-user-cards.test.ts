/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isAbsoluteProjectPath,
  pickSettingsProjectFolder,
  type FolderWindow,
} from "./project-folder-picker.ts";
import { mountSettingsUserCards } from "./settings-user-cards.ts";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createRoot() {
  const root = document.createElement("div");
  document.body.append(root);
  return root;
}

function label(root: HTMLElement, text: string): HTMLButtonElement {
  const node = [...root.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!node) {
    throw new Error("Missing button: " + text);
  }
  return node;
}

describe("native quick settings cards", () => {
  it("does not provision cards or send RPCs if a deferred legacy owner wins", async () => {
    const root = createRoot();
    const request = vi.fn(async () => ({}));
    dispose = mountSettingsUserCards(root, request);
    vi.stubGlobal("__laolaoUserSettingsPageLoaded", true);
    window.dispatchEvent(new Event("load"));
    await Promise.resolve();
    expect(root.hidden).toBe(true);
    expect(root.childElementCount).toBe(0);
    expect(request).not.toHaveBeenCalled();
  });

  it("opens the shortcuts late, saves confirmed notify and quiet changes, shows guard backup and publishes the engine slot", async () => {
    const openShortcuts = vi.fn();
    const savePrefs = vi.fn(async () => ({ notify: { done: false, waiting: true } }));
    const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
      switch (method) {
        case "pinkie.prefs.get":
          return { notify: { done: true, waiting: true } };
        case "pinkie.guard.status":
          return { enabled: true, modified: true, lastChange: { backup: "/tmp/fixture" } };
        case "pinkie.quiet.status":
          return { pauseChannels: false };
        case "pinkie.quiet.prefs":
          return { pauseChannels: params.pauseChannels };
        case "pinkie.qq.status":
          return { available: true, agentId: "project", projectRoot: "/tmp/project" };
        default:
          return {};
      }
    });
    vi.stubGlobal("__pinkieNativeBridge", { savePrefs });
    const marks = { list: true, title: true };
    const setPrefs = vi.fn((patch: Partial<typeof marks>) => Object.assign(marks, patch));
    vi.stubGlobal("__pinkieRunNotify", { prefs: marks, setPrefs });
    const root = createRoot();
    const engines = vi.fn();
    window.addEventListener("pinkie:settings-engines", engines, { once: true });
    dispose = mountSettingsUserCards(root, request);
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(root.querySelectorAll("h3")).toHaveLength(4));
    vi.stubGlobal("PinkieArtifacts", { openShortcuts });
    label(root, "全部快捷键").click();
    expect(openShortcuts).toHaveBeenCalledTimes(1);
    label(root, "会话列表标记").click();
    expect(setPrefs).toHaveBeenCalledWith({ list: false });
    expect(label(root, "会话列表标记").getAttribute("aria-pressed")).toBe("false");
    expect(engines).toHaveBeenCalledTimes(1);
    const host = engines.mock.calls[0]?.[0].detail.host;
    expect(host.pinkieKit.row).toBeTypeOf("function");
    await vi.waitFor(() => expect(root.textContent).toContain("/tmp/fixture"));
    const done = root.querySelector<HTMLButtonElement>('[aria-label="做完时通知"]')!;
    expect(done.getAttribute("aria-checked")).toBe("true");
    done.click();
    await vi.waitFor(() => expect(done.getAttribute("aria-checked")).toBe("false"));
    expect(savePrefs).toHaveBeenCalledWith({ notify: { done: false } });
    label(root, "暂停").click();
    await vi.waitFor(() => expect(label(root, "暂停").getAttribute("aria-pressed")).toBe("true"));
    expect(request).toHaveBeenCalledWith("pinkie.quiet.prefs", { pauseChannels: true });
    vi.stubGlobal("__laolaoUserSettingsPageLoaded", true);
    label(root, "全部快捷键").click();
    expect(openShortcuts).toHaveBeenCalledTimes(1);
  });

  it("restores the About version, kernel credit, and explicit update entry", async () => {
    const root = createRoot();
    const request = vi.fn(async () => ({}));
    const stopConfig = vi.fn(),
      stopGateway = vi.fn();
    let refreshConfig: () => void = () => {};
    let refreshGateway: () => void = () => {};
    const config = {
      current: { serverVersion: "2027.1.5" as string | null },
      subscribe: (fn: () => void) => {
        refreshConfig = fn;
        return stopConfig;
      },
    };
    const gateway = {
      snapshot: { hello: { server: { version: "2027.1.4" } } },
      subscribe: (fn: () => void) => {
        refreshGateway = fn;
        return stopGateway;
      },
    };
    const runUpdate = vi.fn(async () => {});
    const shell = Object.assign(document.createElement("openclaw-app-shell"), {
      context: { config, gateway, overlays: { runUpdate } },
    });
    document.body.append(shell);
    const open = vi.fn(() => true);
    vi.stubGlobal("__pinkieUpdateDialog", { open });
    dispose = mountSettingsUserCards(root, request);
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(root.textContent).toContain("关于与更新"));
    const about = Array.from(root.querySelectorAll("section")).find(
      (section) => section.querySelector("h3")?.textContent === "关于与更新",
    )!;
    expect(about).toBeDefined();
    expect(about.textContent).toContain("C.le. 内核 2027.1.5");
    expect(about.textContent).toContain("版本");
    const version = [...about.querySelectorAll(".pinkie-user-settings__value")].find(
      (node) => node.textContent === "2027.1.5",
    )!;
    const credit = [...about.querySelectorAll(".pinkie-user-settings__soft-note")].find(
      (node) => node.textContent === "C.le. 内核 2027.1.5",
    )!;
    const nodes = [version, credit];
    const originalTextNodes = nodes.map((node) => node.firstChild);
    expect(originalTextNodes.every((node) => node instanceof Text)).toBe(true);
    const observer = new MutationObserver(() => {});
    for (const node of nodes) {
      observer.observe(node, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
    try {
      refreshConfig();
      refreshGateway();
      window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
      expect(observer.takeRecords()).toHaveLength(0);
      for (const [index, node] of nodes.entries()) {
        expect(node.firstChild).toBe(originalTextNodes[index]);
      }
    } finally {
      observer.disconnect();
    }
    expect(open).not.toHaveBeenCalled();
    expect(runUpdate).not.toHaveBeenCalled();
    config.current.serverVersion = null;
    refreshConfig();
    expect(about.textContent).toContain("C.le. 内核 2027.1.4");
    gateway.snapshot.hello.server.version = "2027.1.6";
    refreshGateway();
    expect(about.textContent).toContain("C.le. 内核 2027.1.6");
    label(about, "检查更新").click();
    await vi.waitFor(() => expect(about.textContent).toContain("更新窗口已打开。"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(runUpdate).not.toHaveBeenCalled();
    open.mockReturnValue(false);
    label(about, "检查更新").click();
    await vi.waitFor(() => expect(about.textContent).toContain("更新检查已启动"));
    expect(runUpdate).toHaveBeenCalledTimes(1);
    runUpdate.mockRejectedValueOnce(new Error("network disconnected"));
    label(about, "检查更新").click();
    await vi.waitFor(() => expect(about.textContent).toContain("连接暂时中断，请恢复连接后重试。"));
    expect(label(about, "检查更新").disabled).toBe(false);
    dispose?.();
    expect(stopConfig).toHaveBeenCalledTimes(1);
    expect(stopGateway).toHaveBeenCalledTimes(1);
  });

  it("keeps the single developer lock row in About and delegates only explicit actions", async () => {
    const root = createRoot();
    let state = { required: true, configured: true, unlocked: true };
    const lock = vi.fn(async () => {
      state = { ...state, unlocked: false };
    });
    const ensureUnlocked = vi.fn(async () => {
      state = { ...state, unlocked: true };
      return true;
    });
    const getStatus = vi.fn(async () => state);
    vi.stubGlobal("__pinkieMetreLock", {
      cachedStatus: () => state,
      status: getStatus,
      lock,
      ensureUnlocked,
    });
    const request = vi.fn(async () => ({}));
    dispose = mountSettingsUserCards(root, request);
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(root.textContent).toContain("关于与更新"));
    const about = Array.from(root.querySelectorAll("section")).find(
      (section) => section.querySelector("h3")?.textContent === "关于与更新",
    )!;
    expect(about).toBeDefined();
    const titles = Array.from(root.querySelectorAll(".pinkie-user-settings__row-title")).filter(
      (n) => n.textContent === "开发者模式",
    );
    expect(titles).toHaveLength(1);
    expect(about.contains(titles[0]!)).toBe(true);
    await vi.waitFor(() => expect(about.textContent).toContain("已解锁"));
    expect(lock).not.toHaveBeenCalled();
    expect(ensureUnlocked).not.toHaveBeenCalled();
    label(about, "重新上锁").click();
    await vi.waitFor(() => expect(about.textContent).toContain("已上锁"));
    expect(lock).toHaveBeenCalledTimes(1);
    label(about, "解锁").click();
    await vi.waitFor(() => expect(about.textContent).toContain("已解锁"));
    expect(ensureUnlocked).toHaveBeenCalledTimes(1);
    window.dispatchEvent(
      new CustomEvent("pinkie:metre-lock-change", { detail: { required: false } }),
    );
    expect(titles[0]?.closest<HTMLElement>(".pinkie-user-settings__row")?.hidden).toBe(true);
    window.dispatchEvent(
      new CustomEvent("pinkie:metre-lock-change", {
        detail: { required: true, configured: false, unlocked: false },
      }),
    );
    expect(label(about, "解锁").disabled).toBe(true);
    expect(about.textContent).toContain("未配置");
  });

  it("does not overwrite a typed directory with a later picker reply and uses the chosen project for explicit QQ connect", async () => {
    const post = vi.fn();
    vi.stubGlobal("webkit", { messageHandlers: { laolaoProjectFolder: { postMessage: post } } });
    const request = vi.fn(async (method: string) =>
      method === "pinkie.qq.status"
        ? { available: true, agentId: "project", projectRoot: "/tmp/old" }
        : {},
    );
    const root = createRoot();
    dispose = mountSettingsUserCards(root, request);
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(label(root, "连接QQ").disabled).toBe(false));
    const input = root.querySelector<HTMLInputElement>('[aria-label="QQ 绑定的项目"]')!;
    label(root, "选择文件夹").click();
    const data = post.mock.calls[0]?.[0];
    expect(data).toMatchObject({ context: "qq", action: "choose", path: "/tmp/old" });
    input.value = "/tmp/typed";
    input.dispatchEvent(new Event("input"));
    (window as FolderWindow)["__laolaoProjectFolderResult"]?.({
      requestId: data.requestId,
      path: "/tmp/late",
    });
    await vi.waitFor(() => expect(label(root, "连接QQ").disabled).toBe(false));
    expect(input.value).toBe("/tmp/typed");
    label(root, "连接QQ").click();
    expect(request).toHaveBeenCalledWith("pinkie.qq.login.start", { projectRoot: "/tmp/typed" });
  });
});

describe("settings project picker", () => {
  it("chains unrelated callbacks, accepts one matching reply and restores the prior owner", async () => {
    const post = vi.fn();
    const previous = vi.fn();
    vi.stubGlobal("webkit", { messageHandlers: { laolaoProjectFolder: { postMessage: post } } });
    vi.stubGlobal("__laolaoProjectFolderResult", previous);
    const win = window as FolderWindow;
    const result = pickSettingsProjectFolder("/tmp/start", win);
    const id = post.mock.calls[0]?.[0].requestId;
    win["__laolaoProjectFolderResult"]?.({ requestId: "unrelated", path: "/tmp/no" });
    expect(previous).toHaveBeenCalledTimes(1);
    win["__laolaoProjectFolderResult"]?.({ requestId: id, path: "C:\\Projects" });
    await expect(result).resolves.toBe("C:\\Projects");
    expect(win["__laolaoProjectFolderResult"]).toBe(previous);
    expect(isAbsoluteProjectPath("relative")).toBe(false);
  });
  it("aborts without removing a later callback owner", async () => {
    vi.stubGlobal("webkit", { messageHandlers: { laolaoProjectFolder: { postMessage: vi.fn() } } });
    const abort = new AbortController();
    const win = window as FolderWindow;
    const result = pickSettingsProjectFolder("/tmp/start", win, abort.signal);
    const later = vi.fn();
    vi.stubGlobal("__laolaoProjectFolderResult", later);
    abort.abort();
    await expect(result).resolves.toBeNull();
    expect(win["__laolaoProjectFolderResult"]).toBe(later);
  });
});

describe("native settings integration parity", () => {
  it("mounts official, model and capabilities in order and publishes the attached host", async () => {
    const root = createRoot();
    const order: string[] = [];
    const mount = (key: string) =>
      vi.fn((host: HTMLElement) => {
        expect(host).toBe(root);
        order.push(key);
      });
    vi.stubGlobal("Pinkie", { official: { mount: mount("official") } });
    vi.stubGlobal("__pinkieModelSetup", { mount: mount("model") });
    vi.stubGlobal("__pinkieCapabilities", { mount: mount("capabilities") });
    const ready = vi.fn((event: Event) => {
      expect((event as CustomEvent).detail).toBe(root);
      order.push("ready");
    });
    window.addEventListener("pinkie:settings-ready", ready, { once: true });
    dispose = mountSettingsUserCards(
      root,
      vi.fn(async () => ({})),
    );
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(order).toEqual(["official", "model", "capabilities", "ready"]));
  });
  it("delegates phone pairing only to the enabled native security button", async () => {
    const root = createRoot();
    const native = document.createElement("div");
    native.className = "qs-card--security";
    const pair = document.createElement("button");
    pair.className = "qs-row__value--action";
    const click = vi.fn();
    pair.addEventListener("click", click);
    native.append(pair);
    document.body.append(native);
    dispose = mountSettingsUserCards(
      root,
      vi.fn(async () => ({})),
    );
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(label(root, "配对移动设备")).toBeTruthy());
    pair.disabled = true;
    label(root, "配对移动设备").click();
    expect(click).not.toHaveBeenCalled();
    pair.disabled = false;
    label(root, "配对移动设备").click();
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("renders current usage and refreshes without inventing a zero request count", async () => {
    const root = createRoot();
    const usage = {
      view: { input: 24800, output: 9600, cacheRead: 6400, requests: null, cost: 0.08 },
      refresh: vi.fn(async () => {}),
    };
    vi.stubGlobal("__laolaoUsage", usage);
    dispose = mountSettingsUserCards(
      root,
      vi.fn(async () => ({})),
    );
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(root.textContent).toContain("24.8K"));
    expect(root.textContent).toContain("$0.08");
    expect(root.querySelector('[data-usage-key="requests"]')?.textContent).toBe("—");
    expect(usage.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("settings channel and proxy boundaries", () => {
  it("rejects non-official Feishu QR hosts and keeps a stale read from replacing current preferences", async () => {
    const root = createRoot();
    let finishPrefs!: (value: unknown) => void;
    const prefs = new Promise((resolve) => {
      finishPrefs = resolve;
    });
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.prefs.get") {
        return prefs;
      }
      if (method === "pinkie.feishu.status") {
        return { available: true, agentId: "learning" };
      }
      if (method === "pinkie.feishu.login.start") {
        return {
          available: true,
          agentId: "learning",
          job: { id: "test", state: "waiting", qrUrl: "http://accounts.feishu.cn.bad.invalid/" },
        };
      }
      return {};
    });
    dispose = mountSettingsUserCards(root, request);
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(label(root, "连接飞书").disabled).toBe(false));
    window.dispatchEvent(
      new CustomEvent("pinkie:prefs-change", { detail: { notify: { done: false } } }),
    );
    finishPrefs({ notify: { done: true } });
    label(root, "连接飞书").click();
    await vi.waitFor(() =>
      expect(
        root
          .querySelector('[data-messaging-channel="feishu"] .pinkie-user-settings__messaging-panel')
          ?.hasAttribute("hidden"),
      ).toBe(false),
    );
    expect(root.querySelector('[data-messaging-channel="feishu"] a')?.hasAttribute("href")).toBe(
      false,
    );
    expect(root.querySelector('[aria-label="做完时通知"]')?.getAttribute("aria-checked")).toBe(
      "false",
    );
  });
  it("mounts late host proxy and ignores IME Enter", async () => {
    const root = createRoot();
    dispose = mountSettingsUserCards(
      root,
      vi.fn(async () => ({})),
    );
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(label(root, "配对移动设备")).toBeTruthy());
    expect(root.textContent).not.toContain("浏览器网络");
    const get = vi.fn(async () => ({ mode: "system" }));
    let finish!: (value: unknown) => void;
    const set = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal("pywebview", { api: { browser_proxy_get: get, browser_proxy_set: set } });
    window.dispatchEvent(new Event("pywebviewready"));
    await vi.waitFor(() => expect(label(root, "自定义代理")).toBeTruthy());
    label(root, "自定义代理").click();
    const input = root.querySelector<HTMLInputElement>('[aria-label="代理地址"]')!;
    input.value = "127.0.0.1:7890";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    expect(set).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await vi.waitFor(() =>
      expect(set).toHaveBeenCalledWith({ mode: "custom", server: "127.0.0.1:7890" }),
    );
    const card = input.closest("section")!;
    const note = card.querySelector<HTMLElement>(".pinkie-user-settings__status")!;
    const save = label(card, "保存");
    expect(note.textContent).toBe("正在保存…");
    expect(save.disabled).toBe(true);
    finish({ ok: false, message: "不认识的代理方式" });
    await vi.waitFor(() => expect(note.dataset.state).toBe("error"));
    expect(note.textContent).toBe("不认识的代理方式");
    expect(save.disabled).toBe(false);
    save.click();
    finish({ ok: true, mode: "custom" });
    await vi.waitFor(() => expect(note.dataset.state).toBe("success"));
    expect(note.textContent).toBe("已保存。");
  });
});

it("submits synthetic Feishu credentials once, clears password immediately and keeps rejection private", async () => {
  const root = createRoot();
  let rejectManual!: (error: Error) => void;
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.feishu.status") {
      return { available: true, agentId: "learning", accounts: [] };
    }
    if (method === "pinkie.feishu.login.manual") {
      return new Promise((_resolve, reject) => {
        rejectManual = reject;
      });
    }
    return {};
  });
  dispose = mountSettingsUserCards(root, request);
  window.dispatchEvent(new Event("load"));
  await vi.waitFor(() => expect(label(root, "连接飞书").disabled).toBe(false));
  const section = root.querySelector<HTMLElement>('[data-messaging-channel="feishu"]')!;
  const form = section.querySelector<HTMLFormElement>("form")!;
  const id = section.querySelector<HTMLInputElement>('[aria-label="App ID"]')!;
  const secret = section.querySelector<HTMLInputElement>('[aria-label="App Secret"]')!;
  expect(secret.type).toBe("password");
  id.value = "fixture-app";
  secret.value = "fixture-secret";
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(secret.value).toBe("");
  expect(request).toHaveBeenCalledWith("pinkie.feishu.login.manual", {
    appId: "fixture-app",
    appSecret: "fixture-secret",
  });
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(
    request.mock.calls.filter(([method]) => method === "pinkie.feishu.login.manual"),
  ).toHaveLength(1);
  rejectManual(new Error("private fixture-secret"));
  await vi.waitFor(() => expect(section.textContent).toContain("连接未完成"));
  expect(section.textContent).not.toContain("fixture-secret");
  expect(secret.value).toBe("");
});

it("stops querying a missing optional messaging RPC", async () => {
  const root = createRoot();
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.feishu.status") {
      throw new Error("unknown method: pinkie.feishu.status");
    }
    return {};
  });
  vi.useFakeTimers();
  try {
    dispose = mountSettingsUserCards(root, request);
    window.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(7500);
    expect(request.mock.calls.filter(([method]) => method === "pinkie.feishu.status")).toHaveLength(
      1,
    );
    expect(root.querySelector('[data-messaging-channel="feishu"]')?.hasAttribute("hidden")).toBe(
      true,
    );
  } finally {
    vi.useRealTimers();
  }
});
