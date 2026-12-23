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
