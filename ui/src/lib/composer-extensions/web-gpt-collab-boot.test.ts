// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWebGptCollab } from "./web-gpt-collab-boot.ts";
import { runWebGptBeforeSend } from "./web-gpt-collab-send-hook.ts";
import { appendActivity, type CollabEnv } from "./web-gpt-collab.ts";

type InstallHandle = NonNullable<ReturnType<typeof installWebGptCollab>>;
type Globals = Record<string, unknown>;
type CallLog = { mock: { calls: ReadonlyArray<ReadonlyArray<unknown>> } };

const LEGACY_SCRIPT_SELECTOR = 'script[src*="/laolao-web-gpt-collab.js"]';
const BUTTON_SELECTOR = ".laolao-web-gpt-collab";
const PANEL_SELECTOR = ".laolao-web-gpt-panel";
const ACTIONS_SELECTOR = ".agent-chat__composer-actions";
const DEEP_THINK_SELECTOR = ".laolao-deep-think-btn";
// Storage flag the send hook reads to decide whether collab mode is on.
const SESSION_KEY = "agent:project:test-1";
const COLLAB_FLAG_KEY = `laolao:web-gpt-collab:${SESSION_KEY}`;
const CONNECTION_METHOD = "pinkie.webGpt.connection.get";
const ACTIVITY_METHOD = "pinkie.webGpt.activity.get";
const ACTIVITY_TEXT = "已在 ChatGPT 网页发送第一轮";
const MANAGED_GLOBALS = [
  "Pinkie",
  "__laolaoSidebar",
  "__laolaoBrowserControlResult",
  "__laolaoWebGptPrepareNextTurn",
  "__laolaoWebGptAllowNextSend",
  "webkit",
] as const;

const globals = (): Globals => window as unknown as Globals;
const pinkie = (): Globals | undefined => globals()["Pinkie"] as Globals | undefined;
const publicApi = (): Globals | undefined => pinkie()?.["webGptCollab"] as Globals | undefined;

let readyState: DocumentReadyState = "complete";
let handles: InstallHandle[] = [];
let gatewayRequest = makeGateway();

function respond(method: string): unknown {
  if (method === CONNECTION_METHOD) {
    return {
      ok: true,
      started: { connectorName: "Pinkie Bridge" },
      connected: true,
      status: "connected",
      state: "connected",
      projectRequired: false,
      workspace: "合成项目",
      conversation: { connectorName: "合成连接器" },
      accountIdentity: "合成账号",
    };
  }
  if (method === ACTIVITY_METHOD) {
    return {
      v: 1,
      sessionKey: SESSION_KEY,
      events: [
        {
          id: "act-1",
          stage: "sent",
          label: "合成记录",
          text: ACTIVITY_TEXT,
          at: 1_765_000_000_000,
        },
      ],
      totalEvents: 3,
      latestStage: "received",
    };
  }
  return { ok: true };
}

function makeGateway() {
  return vi.fn(async (method: string, _params?: unknown): Promise<unknown> => respond(method));
}

function setReadyState(state: DocumentReadyState): void {
  readyState = state;
  Object.defineProperty(document, "readyState", {
    configurable: true,
    get: () => readyState,
  });
}

function install(): InstallHandle | null {
  const handle = installWebGptCollab();
  if (handle) {
    handles.push(handle);
  }
  return handle;
}

function mountComposer(): HTMLElement {
  document.body.innerHTML =
    '<div class="agent-chat__composer"><textarea></textarea>' +
    '<div class="agent-chat__composer-actions"></div></div>';
  const actions = document.querySelector<HTMLElement>(ACTIONS_SELECTOR);
  if (!actions) {
    throw new Error("composer actions not mounted");
  }
  return actions;
}

function appendLegacyScript(): void {
  const script = document.createElement("script");
  script.src = "/laolao-web-gpt-collab.js?v=1";
  document.head.appendChild(script);
}

function dispatchDomContentLoaded(): void {
  document.dispatchEvent(new Event("DOMContentLoaded"));
}

function dispatchLoad(): void {
  setReadyState("complete");
  window.dispatchEvent(new Event("load"));
}

const flush = (): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, 0);
  });

async function beforeSend(message = "hello"): Promise<unknown> {
  return await runWebGptBeforeSend({
    sessionKey: SESSION_KEY,
    message,
    isCurrent: () => true,
  });
}

function spyListeners() {
  const docAdd = vi.spyOn(document, "addEventListener");
  const docRemove = vi.spyOn(document, "removeEventListener");
  const winAdd = vi.spyOn(window, "addEventListener");
  const winRemove = vi.spyOn(window, "removeEventListener");
  const listenersOf = (spy: CallLog, type: string): unknown[] =>
    spy.mock.calls.filter((call) => call[0] === type).map((call) => call[1]);
  return {
    added: (type: string): unknown[] => [
      ...listenersOf(docAdd, type),
      ...listenersOf(winAdd, type),
    ],
    removed: (type: string): unknown[] => [
      ...listenersOf(docRemove, type),
      ...listenersOf(winRemove, type),
    ],
    addCount: (): number => docAdd.mock.calls.length + winAdd.mock.calls.length,
  };
}

async function activate(): Promise<InstallHandle> {
  setReadyState("interactive");
  const handle = install();
  if (!handle) {
    throw new Error("installWebGptCollab() returned null on a clean page");
  }
  dispatchDomContentLoaded();
  dispatchLoad();
  await vi.waitFor(() => {
    expect(document.querySelector(`${ACTIONS_SELECTOR} ${BUTTON_SELECTOR}`)).not.toBeNull();
  });
  return handle;
}

function enableCollab(): void {
  localStorage.setItem(COLLAB_FLAG_KEY, "1");
  const api = publicApi();
  const setEnabled = api?.["setEnabled"];
  if (typeof setEnabled === "function") {
    Reflect.apply(setEnabled, api, [true]);
  }
}

function callFn(owner: Globals | undefined, key: string): unknown {
  const fn = owner?.[key];
  expect(typeof fn).toBe("function");
  return Reflect.apply(fn as () => unknown, owner, []);
}

beforeEach(() => {
  window.history.replaceState({}, "", `/chat?session=${SESSION_KEY}`);
  mountComposer();
  localStorage.clear();
  gatewayRequest = makeGateway();
  globals()["__laolaoSidebar"] = { gwRequest: gatewayRequest, request: gatewayRequest };
  globals()["Pinkie"] = { request: gatewayRequest, gateway: { request: gatewayRequest } };
});

afterEach(() => {
  for (const handle of handles.splice(0)) {
    try {
      handle.dispose();
    } catch {
      // Already disposed by the test.
    }
  }
  handles = [];
  for (const node of document.querySelectorAll(LEGACY_SCRIPT_SELECTOR)) {
    node.remove();
  }
  for (const node of document.head.querySelectorAll(
    '[class*="laolao-web-gpt"], [id*="laolao-web-gpt"]',
  )) {
    node.remove();
  }
  document.body.innerHTML = "";
  Reflect.deleteProperty(document, "readyState");
  localStorage.clear();
  for (const key of MANAGED_GLOBALS) {
    Reflect.deleteProperty(window, key);
  }
  window.history.replaceState({}, "", "/");
  vi.restoreAllMocks();
});

describe("installWebGptCollab", () => {
  it("returns null and preserves a pre-existing window.Pinkie.webGptCollab", () => {
    const existing = Object.freeze({ owner: "legacy" });
    const host = pinkie();
    if (!host) {
      throw new Error("Pinkie global missing");
    }
    host["webGptCollab"] = existing;
    setReadyState("interactive");
    const listeners = spyListeners();

    expect(install()).toBeNull();

    expect(publicApi()).toBe(existing);
    expect(listeners.addCount()).toBe(0);
    expect(globals()["__laolaoWebGptPrepareNextTurn"]).toBeUndefined();
    expect(globals()["__laolaoWebGptAllowNextSend"]).toBeUndefined();
    expect(document.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(0);
  });

  it("returns null on a second install while active without mutating anything", async () => {
    await activate();
    const api = publicApi();
    const prepare = globals()["__laolaoWebGptPrepareNextTurn"];
    const allow = globals()["__laolaoWebGptAllowNextSend"];
    const listeners = spyListeners();

    expect(() => install()).not.toThrow();
    expect(install()).toBeNull();

    expect(publicApi()).toBe(api);
    expect(globals()["__laolaoWebGptPrepareNextTurn"]).toBe(prepare);
    expect(globals()["__laolaoWebGptAllowNextSend"]).toBe(allow);
    expect(listeners.addCount()).toBe(0);
    expect(document.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(1);
  });

  it("yields to the legacy script found at DOMContentLoaded in real page order", async () => {
    setReadyState("interactive");
    install();
    appendLegacyScript();
    dispatchDomContentLoaded();
    dispatchLoad();
    await flush();

    expect(pinkie()?.["webGptCollab"]).toBeUndefined();
    expect(globals()["__laolaoWebGptPrepareNextTurn"]).toBeUndefined();
    expect(document.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(0);
    expect(document.querySelectorAll(PANEL_SELECTOR)).toHaveLength(0);
    expect(await beforeSend()).toBe("native");
  });

  it("dispose() before DOMContentLoaded cancels activation and removes the listener", async () => {
    setReadyState("interactive");
    const listeners = spyListeners();
    const handle = install();
    if (!handle) {
      throw new Error("installWebGptCollab() returned null on a clean page");
    }
    const pending = listeners.added("DOMContentLoaded");
    expect(pending.length).toBeGreaterThan(0);

    handle.dispose();
    for (const listener of pending) {
      expect(listeners.removed("DOMContentLoaded")).toContain(listener);
    }

    dispatchDomContentLoaded();
    dispatchLoad();
    await flush();

    expect(pinkie()?.["webGptCollab"]).toBeUndefined();
    expect(globals()["__laolaoWebGptPrepareNextTurn"]).toBeUndefined();
    expect(document.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(0);
    expect(document.querySelectorAll(PANEL_SELECTOR)).toHaveLength(0);
    expect(await beforeSend()).toBe("native");
  });

  it("activates at DOMContentLoaded, publishes a frozen API and mounts one button", async () => {
    const listeners = spyListeners();
    await activate();

    const api = publicApi();
    expect(api).toBeDefined();
    expect(Object.isFrozen(api)).toBe(true);
    const actions = document.querySelector(ACTIONS_SELECTOR);
    expect(actions?.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(1);

    const addsBefore = listeners.addCount();
    dispatchLoad();
    dispatchLoad();
    await flush();

    expect(document.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(1);
    expect(listeners.addCount()).toBe(addsBefore);
    expect(publicApi()).toBe(api);
  });

  it("opens the panel with connection and activity, closes on Escape, and disposes cleanly", async () => {
    const content = document.createElement("main");
    document.body.prepend(content);
    const handle = await activate();
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(document.querySelector("main")).toBe(content);
    expect(document.querySelector(".laolao-web-gpt-panel__list")?.tagName).toBe("DIV");

    await Promise.resolve(callFn(publicApi(), "openPanel"));
    const panel = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>(PANEL_SELECTOR);
      expect(found).not.toBeNull();
      expect(found?.hidden).toBe(false);
      return found as HTMLElement;
    });
    expect(document.querySelectorAll("main")).toHaveLength(1);
    await vi.waitFor(() => {
      const methods = gatewayRequest.mock.calls.map((call) => call[0]);
      expect(methods).toContain(CONNECTION_METHOD);
      expect(methods).toContain(ACTIVITY_METHOD);
      expect(gatewayRequest).toHaveBeenCalledWith(
        ACTIVITY_METHOD,
        { sessionKey: SESSION_KEY, limit: 1, offset: 0 },
        8000,
      );
    });
    await vi.waitFor(() => {
      expect(panel.querySelector(".laolao-web-gpt-panel__status")?.textContent).toBe("已关闭");
      expect(panel.querySelector(".laolao-web-gpt-connection__state")?.textContent).toBe(
        "聊天模式可只读发送项目文本",
      );
      expect(
        panel.querySelector(".laolao-web-gpt-connection__state")?.getAttribute("data-tone"),
      ).toBe("received");
      expect(panel.textContent).toContain(ACTIVITY_TEXT);
      expect(panel.querySelector('[data-field="workspace"]')?.textContent).toBe("合成项目");
      expect(panel.querySelector('[data-field="connector"]')?.textContent).toBe("合成连接器");
      expect(panel.querySelector('[data-field="account"]')?.textContent).toBe("合成账号");
      expect(panel.querySelector(".laolao-web-gpt-panel__pager")?.textContent).toContain("1 / 3");
      expect(panel.querySelector('[data-page="older"]')).not.toBeNull();
    });

    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await vi.waitFor(() => {
      expect(panel.hidden).toBe(true);
    });

    localStorage.setItem(COLLAB_FLAG_KEY, "1");
    handle.dispose();

    expect(document.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(0);
    expect(document.querySelectorAll(PANEL_SELECTOR)).toHaveLength(0);
    expect(pinkie()?.["webGptCollab"]).toBeUndefined();
    expect(globals()["__laolaoWebGptPrepareNextTurn"]).toBeUndefined();
    expect(globals()["__laolaoWebGptAllowNextSend"]).toBeUndefined();
    expect(await beforeSend()).toBe("native");
  });

  it("matches the legacy disabled empty panel without claiming a connection failure", async () => {
    gatewayRequest.mockImplementation(async (method) =>
      method === ACTIVITY_METHOD ? {} : respond(method),
    );
    await activate();
    await Promise.resolve(callFn(publicApi(), "openPanel"));
    await vi.waitFor(() => {
      const panel = document.querySelector<HTMLElement>(PANEL_SELECTOR)!;
      expect(panel.tagName).toBe("ASIDE");
      expect(panel.querySelector(".laolao-web-gpt-panel__title strong")?.textContent).toBe(
        "网页 GPT",
      );
      expect(panel.querySelector(".laolao-web-gpt-panel__status")?.textContent).toBe("已关闭");
      expect(panel.querySelector(".laolao-web-gpt-connection summary span")?.textContent).toBe(
        "连接与账号",
      );
      expect(panel.querySelector(".laolao-web-gpt-panel__empty span")?.textContent).toBe(
        "发送后会在这里显示结果。",
      );
      expect(panel.querySelector(".laolao-web-gpt-panel__pager")).toBeNull();
    });
  });

  it("does not display another session's activity even when disabled", async () => {
    gatewayRequest.mockImplementation(async (method) =>
      method === ACTIVITY_METHOD
        ? {
            sessionKey: "agent:project:other",
            events: [{ stage: "sent", text: "另一会话私有内容" }],
          }
        : respond(method),
    );
    await activate();
    await Promise.resolve(callFn(publicApi(), "openPanel"));
    await vi.waitFor(() => {
      const panel = document.querySelector<HTMLElement>(PANEL_SELECTOR)!;
      expect(panel.textContent).not.toContain("另一会话私有内容");
      expect(panel.querySelector(".laolao-web-gpt-panel__empty span")?.textContent).toBe(
        "协作记录暂时不可用",
      );
    });
  });

  it("writes actual label/text activity fields without real service calls", async () => {
    const env = { gateway: () => ({ request: gatewayRequest }) } as unknown as CollabEnv;
    await appendActivity(env, "received", "合成标题", "合成正文", SESSION_KEY);
    expect(gatewayRequest).toHaveBeenCalledWith(
      "pinkie.webGpt.activity.append",
      {
        sessionKey: SESSION_KEY,
        stage: "received",
        label: "合成标题",
        text: "合成正文",
      },
      12000,
    );
  });

  it("shows project auto preference read-only and session disable overrides it", async () => {
    const scope = document.createElement("div");
    scope.id = "laolao-project-scope";
    scope.title = "当前项目 · synthetic";
    document.body.append(scope);
    await activate();
    await Promise.resolve(callFn(publicApi(), "openPanel"));
    const control = document.querySelector<HTMLButtonElement>('[data-action="project-auto"]')!;
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("laolao:web-gpt-collab:project:auto:synthetic")).toBeNull();
    expect(control.disabled).toBe(true);
    control.click();
    expect(localStorage.getItem("laolao:web-gpt-collab:project:auto:synthetic")).toBeNull();
    localStorage.setItem("laolao:web-gpt-collab:project:auto:synthetic", "1");
    callFn(publicApi(), "sync");
    expect(control.getAttribute("aria-checked")).toBe("true");
    localStorage.setItem(COLLAB_FLAG_KEY, "0");
    expect(callFn(publicApi(), "isEnabled")).toBe(false);
    expect(
      gatewayRequest.mock.calls.every(
        ([method]) => method === CONNECTION_METHOD || method === ACTIVITY_METHOD,
      ),
    ).toBe(true);
  });

  it("does not inherit the active sidebar opt-in on an explicit unsupported session", async () => {
    await activate();
    localStorage.setItem(COLLAB_FLAG_KEY, "1");
    const stale = document.createElement("div");
    stale.className = "sidebar-recent-session--active";
    stale.dataset.sessionKey = SESSION_KEY;
    document.body.append(stale);
    window.history.replaceState({}, "", "/chat?session=agent:metre:synthetic");
    expect(callFn(publicApi(), "isEnabled")).toBe(false);
    expect(gatewayRequest).not.toHaveBeenCalled();
  });

  it("ignores old connection and activity responses after a round-trip session switch", async () => {
    const finish: Array<() => void> = [];
    let seenConnection = 0;
    let seenActivity = 0;
    gatewayRequest.mockImplementation(async (method, params) => {
      const { sessionKey } = params as { sessionKey: string };
      const status = (label: string) => ({ workspace: label, projectRequired: false });
      const activity = (label: string) => ({
        sessionKey,
        events: [{ stage: "received", label, text: label, at: 1 }],
        totalEvents: 1,
        latestStage: "received",
      });
      if (method === CONNECTION_METHOD) {
        if (++seenConnection === 1) {
          return new Promise((done) => {
            finish.push(() => done(status("旧连接记录")));
          });
        }
        return status("当前连接记录");
      }
      if (method === ACTIVITY_METHOD) {
        if (++seenActivity === 1) {
          return new Promise((done) => {
            finish.push(() => done(activity("旧活动记录")));
          });
        }
        return activity("当前活动记录");
      }
      throw new Error("unexpected RPC");
    });
    await activate();
    const first = Promise.resolve(callFn(publicApi(), "openPanel"));
    await vi.waitFor(() => expect(finish).toHaveLength(2));
    window.history.replaceState({}, "", "/chat?session=agent:project:other");
    callFn(publicApi(), "sync");
    window.history.replaceState({}, "", `/chat?session=${SESSION_KEY}`);
    callFn(publicApi(), "sync");
    const panel = document.querySelector(PANEL_SELECTOR)!;
    await vi.waitFor(() => {
      expect(panel.textContent).toContain("当前连接记录");
      expect(panel.textContent).toContain("当前活动记录");
    });
    for (const done of finish) {
      done();
    }
    await first;
    expect(panel.textContent).not.toContain("旧连接记录");
    expect(panel.textContent).not.toContain("旧活动记录");
    expect(panel.textContent).toContain("当前活动记录");
  });

  it("dispose() leaves a foreign window.Pinkie.webGptCollab in place", async () => {
    const handle = await activate();
    const host = pinkie();
    if (!host) {
      throw new Error("Pinkie global missing");
    }
    const foreign = Object.freeze({ owner: "foreign" });
    Object.defineProperty(host, "webGptCollab", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: foreign,
    });

    handle.dispose();

    expect(pinkie()?.["webGptCollab"]).toBe(foreign);
    expect(document.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(0);
  });

  it("blocks sends with attachments when collab is enabled and leaves native send skipped", async () => {
    const toasts: string[] = [];
    const onToast = (e: Event) => {
      toasts.push((e as CustomEvent<{ message?: string }>).detail?.message ?? "");
    };
    window.addEventListener("laolao:toast", onToast);
    try {
      await activate();
      enableCollab();
      localStorage.setItem("laolao:web-gpt-collab:agent:main:main", "1");

      const result = await runWebGptBeforeSend({
        sessionKey: "agent:main:main",
        message: "看看这张图",
        hasAttachments: true,
        isCurrent: () => true,
      });

      expect(result).toBe("blocked");
      await vi.waitFor(() => {
        expect(toasts.join(" ")).toContain("附件");
      });
    } finally {
      window.removeEventListener("laolao:toast", onToast);
    }
  });

  it("bridges synchronous window.__laolaoStartupHome.delegateNativeSend when a .chat-send-btn exists", async () => {
    await activate();
    enableCollab();
    const sendBtn = document.createElement("button");
    sendBtn.className = "chat-send-btn";
    document.body.appendChild(sendBtn);
    let captured: (() => Promise<unknown>) | undefined;
    const delegateNativeSend = vi.fn((_btn: unknown, prepare: () => Promise<unknown>) => {
      captured = prepare;
      return true;
    });
    globals()["__laolaoStartupHome"] = { delegateNativeSend };
    try {
      const pending = runWebGptBeforeSend({
        sessionKey: SESSION_KEY,
        message: "看看这张图",
        hasAttachments: true,
        isCurrent: () => true,
      });
      // The bridge must hand off before the first await so the native click stays in the gesture.
      expect(delegateNativeSend).toHaveBeenCalled();
      expect(await pending).toBe("blocked");
      expect(captured).toBeTypeOf("function");
      expect(await captured?.()).toEqual({ status: "blocked", notified: true });
    } finally {
      Reflect.deleteProperty(window, "__laolaoStartupHome");
    }
  });

  it("expires __laolaoWebGptAllowNextSend() bypass after 1500ms TTL", async () => {
    await activate();
    enableCollab();
    // Fake timers only after activation so the DOM boot sequence runs on real timers.
    vi.useFakeTimers();
    try {
      callFn(globals(), "__laolaoWebGptAllowNextSend");
      vi.advanceTimersByTime(2000);

      const pending = beforeSend();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).not.toBe("native");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("runWebGptBeforeSend", () => {
  it("returns native when nothing is installed", async () => {
    localStorage.setItem(COLLAB_FLAG_KEY, "1");
    expect(await beforeSend()).toBe("native");
  });

  it("returns native while collab is disabled (default)", async () => {
    await activate();
    expect(localStorage.getItem(COLLAB_FLAG_KEY)).toBeNull();
    expect(await beforeSend()).toBe("native");
  });

  it("lets exactly one send through after __laolaoWebGptAllowNextSend()", async () => {
    await activate();
    enableCollab();

    callFn(globals(), "__laolaoWebGptAllowNextSend");

    expect(await beforeSend()).toBe("native");
    expect(await beforeSend()).not.toBe("native");
  });

  it("yields to a selected deep-think button", async () => {
    const actions = document.querySelector(ACTIONS_SELECTOR);
    const deepThink = document.createElement("button");
    deepThink.className = "laolao-deep-think-btn is-selected";
    actions?.appendChild(deepThink);
    await activate();
    enableCollab();

    expect(document.querySelector(`${DEEP_THINK_SELECTOR}.is-selected`)).not.toBeNull();
    expect(await beforeSend()).toBe("native");

    deepThink.classList.remove("is-selected");
    expect(await beforeSend()).not.toBe("native");
  });

  it("returns native after dispose() even when the storage flag is 1", async () => {
    const handle = await activate();
    enableCollab();

    handle.dispose();
    localStorage.setItem(COLLAB_FLAG_KEY, "1");

    expect(await beforeSend()).toBe("native");
    expect(await beforeSend()).toBe("native");
  });
});

describe("web GPT collab static invariants", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const read = (path: string): string => readFileSync(resolve(here, path), "utf8");

  it("imports the stylesheet and keeps it free of !important and :host-context", () => {
    const styles = read("../../styles/boot/170-chat-web-gpt-collab.css");
    const css = read("../../styles/chat/web-gpt-collab.css");

    expect(styles).toMatch(/@import\s+(?:url\(\s*)?["']\.\.\/chat\/web-gpt-collab\.css["']/);
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
  });

  it("does not create MutationObservers in the boot or turn modules", () => {
    for (const file of ["web-gpt-collab-boot.ts", "web-gpt-collab-turn.ts"]) {
      expect(read(file)).not.toContain("new MutationObserver");
    }
  });
});
