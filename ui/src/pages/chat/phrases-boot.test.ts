import { html, render } from "lit";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { i18n } from "../../i18n/index.ts";
import { createObserver as createNativeObserver } from "../../lib/dom-watch/dom-watch.ts";
import { installPhrases } from "./phrases-boot.ts";
import { TOOL_LABELS } from "./phrases.ts";

type InstallHandle = NonNullable<ReturnType<typeof installPhrases>>;

type PhrasesApi = {
  localizeWholePage: (root?: Node) => void;
  localizeAddedSubtree: (node: Node) => void;
  syncFailureCards: (root?: Node) => void;
};

type PinkieHost = {
  Pinkie?: Record<string, unknown>;
  __pinkieToolLabels?: Readonly<Record<string, string>>;
};

type ObserverHandle = Mock & {
  watch: Mock;
  observe: Mock;
  disconnect: Mock;
  stop: Mock;
  dispose: Mock;
};

const FAILURE_SENTINEL = "The agent run failed before producing a reply.";
const FAILURE_NOTICE = "这次模型调用失败，碧琪暂时没能完成回复。";
const MODE_ATTR = "data-laolao-mode";
const MODE_EVENT = "laolao:modechange";
const LEGACY_SCRIPT_SELECTOR = 'script[src*="/laolao-phrases.js"]';

let handle: InstallHandle | null = null;

function host(): PinkieHost {
  return window as unknown as PinkieHost;
}

function getPhrases(): PhrasesApi {
  const phrases = host().Pinkie?.["phrases"];
  if (typeof phrases !== "object" || phrases === null) {
    throw new Error("window.Pinkie.phrases is not installed");
  }
  return phrases as PhrasesApi;
}

function boot(): InstallHandle {
  const result = installPhrases({ win: window, doc: document });
  if (result === null) {
    throw new Error("installPhrases returned null unexpectedly");
  }
  handle = result;
  return result;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text: string,
  className = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== "") {
    node.className = className;
  }
  node.textContent = text;
  return node;
}

function assistantBubble(text: string): HTMLElement {
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  bubble.setAttribute("data-message-text", text);
  const body = el("div", text, "chat-text");
  bubble.append(body);
  group.append(bubble);
  return group;
}

function fireModeChange(mode: string): void {
  document.documentElement.setAttribute(MODE_ATTR, mode);
  window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: { mode } }));
}

function makeObserverHandle(): ObserverHandle {
  return Object.assign(vi.fn(), {
    watch: vi.fn(),
    observe: vi.fn(),
    disconnect: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
  });
}

function teardownCalls(h: ObserverHandle): number {
  return (
    h.mock.calls.length +
    h.disconnect.mock.calls.length +
    h.stop.mock.calls.length +
    h.dispose.mock.calls.length
  );
}

function installDomWatch() {
  const observers: ObserverHandle[] = [];
  const createObserver = vi.fn(() => {
    const observer = makeObserverHandle();
    observers.push(observer);
    return observer;
  });
  host().Pinkie = { domWatch: { createObserver } };
  return { createObserver, observers };
}

function appendLegacyScript(src: string): HTMLScriptElement {
  const script = document.createElement("script");
  script.setAttribute("src", src);
  document.head.append(script);
  return script;
}

function modeListenerAdds(...spies: Array<{ mock: { calls: unknown[][] } }>): number {
  return spies.flatMap((spy) => spy.mock.calls).filter((call) => call[0] === MODE_EVENT).length;
}

afterEach(() => {
  handle?.dispose();
  handle = null;
  vi.restoreAllMocks();
  for (const script of document.querySelectorAll(LEGACY_SCRIPT_SELECTOR)) {
    script.remove();
  }
  delete document.head.dataset.pinkieBrandTitleWatch;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute(MODE_ATTR);
  delete host().Pinkie;
  delete host()["__pinkieToolLabels"];
});

describe("installPhrases", () => {
  it("rebrands a replacement title after the initial title was already localized", async () => {
    // Use an isolated realm: other shell suites can intentionally leave
    // Metre selected, in which case phrases correctly refuses to rename.
    const frame = document.body.appendChild(document.createElement("iframe"));
    const fixtureDoc = frame.contentDocument!;
    const fixtureWin = frame.contentWindow! as Window & typeof globalThis & Record<string, unknown>;
    vi.spyOn(fixtureDoc, "readyState", "get").mockReturnValue("complete");
    fixtureDoc.documentElement.setAttribute(MODE_ATTR, "chat");
    fixtureDoc.title = "OpenClaw Control";
    fixtureWin.Pinkie = {
      domWatch: {
        createObserver: (callback: MutationCallback) =>
          createNativeObserver(callback, { MutationObserverCtor: fixtureWin.MutationObserver }),
      },
    };
    const installed = installPhrases({ win: fixtureWin, doc: fixtureDoc });
    try {
      expect(installed).not.toBeNull();
      expect(fixtureDoc.title).toBe("C.le. Control");
      expect(fixtureDoc.head.dataset.pinkieBrandTitleWatch).toBe("1");
      const replacement = fixtureDoc.createElement("title");
      replacement.textContent = "OpenClaw Updated";
      fixtureDoc.querySelector("title")!.replaceWith(replacement);
      await vi.waitFor(() => expect(fixtureDoc.title).toBe("C.le. Updated"));
    } finally {
      installed?.dispose();
      frame.remove();
    }
  });

  it("returns null and preserves a pre-existing window.Pinkie.phrases", () => {
    const existing = { marker: "keep-me" };
    host().Pinkie = { phrases: existing };

    const result = installPhrases({ win: window, doc: document });

    expect(result).toBeNull();
    expect(host().Pinkie?.["phrases"]).toBe(existing);
    expect(existing).toEqual({ marker: "keep-me" });
  });

  it.each([false, null, 0, ""])(
    "activates when the phrases namespace value is falsy (%s)",
    (value) => {
      vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
      const { createObserver } = installDomWatch();
      host().Pinkie!["phrases"] = value;
      const button = el("button", "New session");
      document.body.append(button);
      const installed = boot();
      expect(host().Pinkie?.["phrases"]).toBe(installed.publicApi);
      expect(button.textContent).toBe("新会话");
      expect(createObserver).toHaveBeenCalled();
    },
  );

  it("ignores a disabled legacy script and localizes immediately", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
    const script = document.createElement("script");
    script.type = "application/x-pinkie-legacy";
    script.src = "/laolao-phrases.js?v=1";
    document.head.append(script);
    const button = el("button", "New session");
    document.body.append(button);
    const installed = boot();
    expect(host().Pinkie?.["phrases"]).toBe(installed.publicApi);
    expect(button.textContent).toBe("新会话");
  });

  it("returns null immediately when the document is complete and the legacy script is present", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
    appendLegacyScript("/laolao-phrases.js");

    const result = installPhrases({ win: window, doc: document });

    expect(result).toBeNull();
    expect(host().Pinkie?.["phrases"]).toBeUndefined();
  });

  it("installs a frozen public api on window.Pinkie.phrases and removes it on dispose", () => {
    const result = boot();
    const installed = host().Pinkie?.["phrases"];

    expect(installed).toBe(result.publicApi);
    expect(Object.isFrozen(installed)).toBe(true);
    expect(Object.keys(result.publicApi).toSorted()).toEqual([
      "localizeAddedSubtree",
      "localizeWholePage",
      "syncFailureCards",
    ]);
    const api = getPhrases();
    expect(typeof api.localizeWholePage).toBe("function");
    expect(typeof api.localizeAddedSubtree).toBe("function");
    expect(typeof api.syncFailureCards).toBe("function");

    result.dispose();
    handle = null;

    expect(host().Pinkie?.["phrases"]).toBeUndefined();
    handle = installPhrases({ win: window, doc: document });
    expect(handle).not.toBeNull();
  });

  it("publishes the exact tool-label contract and releases only its own alias", () => {
    const installed = boot();
    expect(host()["__pinkieToolLabels"]).toEqual(TOOL_LABELS);
    installed.dispose();
    handle = null;
    expect(host()["__pinkieToolLabels"]).toBeUndefined();

    const foreign = { read: "foreign" };
    host()["__pinkieToolLabels"] = foreign;
    const second = boot();
    expect(host()["__pinkieToolLabels"]).toBe(foreign);
    second.dispose();
    handle = null;
    expect(host()["__pinkieToolLabels"]).toBe(foreign);
  });

  it("does not reclaim a late legacy tool-label assignment when disposing", () => {
    const installed = boot();
    const foreign = { exec: "legacy" };
    host()["__pinkieToolLabels"] = foreign;
    installed.dispose();
    handle = null;
    expect(host()["__pinkieToolLabels"]).toBe(foreign);
  });

  it("localizes queue, tool/count and sender text parts without destroying live Lit markers", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const draw = (count: number, tool: string, badge: string) =>
      render(
        html`
          <div class="chat-queue">
            <div class="chat-queue__title">Queued (${count})</div>
            <div class="chat-queue__badge">${badge}</div>
            <button class="chat-queue__steer"><span>Steer</span></button>
            <button class="chat-queue__retry"><span>Retry</span></button>
          </div>
          <div class="chat-activity-group">
            <div class="chat-activity-group__label">
              Activity: ${count} tool${count === 1 ? "" : "s"}
            </div>
          </div>
          <div class="chat-tool-msg-summary__label">${tool}</div>
          <div class="chat-group user"><div class="chat-sender-name">You</div></div>
          <div class="chat-group--activity"><div class="chat-sender-name">Activity</div></div>
          <div class="chat-group tool"><div class="chat-sender-name">Tool</div></div>
          <div class="chat-text">Steer</div>
        `,
        container,
      );
    const text = (selector: string) => container.querySelector(selector)?.textContent?.trim();
    draw(1, "web-search", "Steered");
    boot();
    expect(text(".chat-queue__title")).toBe("待发送（1）");
    expect(text(".chat-queue__badge")).toBe("正在确认追加");
    expect(text(".chat-queue__steer")).toBe("立即追加");
    expect(text(".chat-queue__retry")).toBe("重试");
    expect(text(".chat-activity-group__label")).toBe("工具进度 · 1 项");
    expect(text(".chat-tool-msg-summary__label")).toBe("搜索网页");
    expect(text(".user .chat-sender-name")).toBe("你");
    expect(text(".chat-group--activity .chat-sender-name")).toBe("碧琪的行动小记录");
    expect(text(".tool .chat-sender-name")).toBe("工具");
    expect(text(".chat-text")).toBe("Steer");

    // Lit now updates three dynamic bindings that the translator must preserve.
    draw(2, "ask_user", "Failed");
    const label = container.querySelector(".chat-tool-msg-summary__label")!;
    const badge = container.querySelector(".chat-queue__badge")!;
    const activity = container.querySelector(".chat-activity-group__label")!;
    for (const node of [...label.childNodes, ...badge.childNodes, ...activity.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) {
        getPhrases().localizeAddedSubtree(node);
      }
    }
    expect(text(".chat-queue__title")).toBe("待发送（2）");
    expect(text(".chat-queue__badge")).toBe("发送失败");
    expect(text(".chat-tool-msg-summary__label")).toBe("向你提问");
    expect(text(".chat-activity-group__label")).toBe("工具进度 · 2 项");
    draw(3, "read", "Waiting for reconnect");
    getPhrases().localizeWholePage();
    expect(text(".chat-queue__title")).toBe("待发送（3）");
    expect(text(".chat-queue__badge")).toBe("等待重新连接");
    expect(text(".chat-tool-msg-summary__label")).toBe("读取文件");

    fireModeChange("metre");
    expect(text(".chat-group--activity .chat-sender-name")).toBe("Activity");
    expect(text(".chat-text")).toBe("Steer");
  });

  it("localizes UI text on boot and in added subtrees while leaving protected content alone", () => {
    const newSession = el("button", "New session");
    const brand = el("span", "OpenClaw");
    const code = el("code", "New session");
    const pre = el("pre", "OpenClaw");
    const textarea = el("textarea", "New session");
    document.body.append(newSession, brand, code, pre, textarea);

    boot();

    expect(newSession.textContent).toBe("新会话");
    expect(brand.textContent).toBe("C.le.");
    expect(code.textContent).toBe("New session");
    expect(pre.textContent).toBe("OpenClaw");
    expect(textarea.value).toBe("New session");

    const added = document.createElement("div");
    const addedButton = el("button", "New session");
    const addedBrand = el("span", "OpenClaw");
    const addedCode = el("code", "OpenClaw");
    const addedPre = el("pre", "New session");
    const addedTextarea = el("textarea", "OpenClaw");
    added.append(addedButton, addedBrand, addedCode, addedPre, addedTextarea);
    document.body.append(added);

    getPhrases().localizeAddedSubtree(added);

    expect(addedButton.textContent).toBe("新会话");
    expect(addedBrand.textContent).toBe("C.le.");
    expect(addedCode.textContent).toBe("OpenClaw");
    expect(addedPre.textContent).toBe("New session");
    expect(addedTextarea.value).toBe("OpenClaw");
  });

  it("replaces the failure sentinel in assistant bubbles with the Chinese failure notice", () => {
    const first = assistantBubble(FAILURE_SENTINEL);
    document.body.append(first);

    boot();
    getPhrases().syncFailureCards();

    expect(first.textContent).toContain(FAILURE_NOTICE);
    expect(first.textContent).not.toContain(FAILURE_SENTINEL);

    const second = assistantBubble(FAILURE_SENTINEL);
    document.body.append(second);
    getPhrases().localizeAddedSubtree(second);
    getPhrases().syncFailureCards();

    expect(second.textContent).toContain(FAILURE_NOTICE);
    expect(second.textContent).not.toContain(FAILURE_SENTINEL);
  });

  it("reverts Pinkie wording and blocks new Pinkie wording in metre mode", () => {
    const first = assistantBubble(FAILURE_SENTINEL);
    document.body.append(first);

    boot();
    getPhrases().syncFailureCards();
    expect(first.textContent).toContain(FAILURE_NOTICE);

    fireModeChange("metre");

    expect(first.textContent).not.toContain("碧琪");
    expect(first.textContent).toContain(FAILURE_SENTINEL);

    const second = assistantBubble(FAILURE_SENTINEL);
    document.body.append(second);
    getPhrases().localizeAddedSubtree(second);
    getPhrases().syncFailureCards();
    getPhrases().localizeWholePage();

    expect(second.textContent).not.toContain("碧琪");
    expect(second.textContent).toContain(FAILURE_SENTINEL);
    expect(document.body.textContent).not.toContain("碧琪");
  });

  it("dispose removes the mode listener, stops domWatch observers and deletes the api", () => {
    const { createObserver, observers } = installDomWatch();

    const result = boot();
    expect(createObserver).toHaveBeenCalled();
    expect(observers.length).toBeGreaterThan(0);

    const winRemove = vi.spyOn(window, "removeEventListener");
    const docRemove = vi.spyOn(document, "removeEventListener");

    result.dispose();
    handle = null;

    const removedTypes = [...winRemove.mock.calls, ...docRemove.mock.calls].map((call) => call[0]);
    expect(removedTypes).toContain(MODE_EVENT);
    const totalTeardown = observers.reduce((sum, observer) => sum + teardownCalls(observer), 0);
    expect(totalTeardown).toBeGreaterThan(0);
    expect(host().Pinkie?.["phrases"]).toBeUndefined();
    expect(host().Pinkie?.["domWatch"]).toEqual({ createObserver });

    const bubble = assistantBubble(FAILURE_NOTICE);
    document.body.append(bubble);
    fireModeChange("metre");
    expect(bubble.textContent).toContain(FAILURE_NOTICE);
  });
});

describe("legacy script coexistence after DOMContentLoaded", () => {
  it("yields completely when legacy /laolao-phrases.js script tag is present by DCL", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const winAdd = vi.spyOn(window, "addEventListener");
    const docAdd = vi.spyOn(document, "addEventListener");
    const { createObserver } = installDomWatch();
    const button = el("button", "New session");
    document.body.append(button);

    handle = installPhrases({ win: window, doc: document });

    expect(host().Pinkie?.["phrases"]).toBeUndefined();
    expect(createObserver).not.toHaveBeenCalled();
    expect(modeListenerAdds(winAdd, docAdd)).toBe(0);

    appendLegacyScript("/laolao-phrases.js?v=1");
    document.dispatchEvent(new Event("DOMContentLoaded"));

    expect(host().Pinkie?.["phrases"]).toBeUndefined();
    expect(host()["__pinkieToolLabels"]).toBeUndefined();
    expect(createObserver).toHaveBeenCalledTimes(0);
    expect(modeListenerAdds(winAdd, docAdd)).toBe(0);
    expect(button.textContent).toBe("New session");
  });

  it("honors a late falsy placeholder and disabled legacy tag at DCL", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    installDomWatch();
    const button = el("button", "New session");
    document.body.append(button);
    const installed = boot();
    host().Pinkie!["phrases"] = false;
    const script = document.createElement("script");
    script.type = "application/x-pinkie-legacy";
    script.src = "/laolao-phrases.js";
    document.head.append(script);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(host().Pinkie?.["phrases"]).toBe(installed.publicApi);
    expect(button.textContent).toBe("新会话");
  });

  it("activates once on DCL when no legacy script tag is present, and ignores subsequent load", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const winAdd = vi.spyOn(window, "addEventListener");
    const docAdd = vi.spyOn(document, "addEventListener");
    const { createObserver } = installDomWatch();
    const button = el("button", "New session");
    document.body.append(button);

    handle = installPhrases({ win: window, doc: document });
    document.dispatchEvent(new Event("DOMContentLoaded"));

    const published = host().Pinkie?.["phrases"];
    expect(published).toBeDefined();
    expect(Object.isFrozen(published)).toBe(true);
    expect(button.textContent).toBe("新会话");
    expect(document.head.dataset.pinkieBrandTitleWatch).toBe("1");
    const observersAfterDcl = createObserver.mock.calls.length;
    const modeListenersAfterDcl = modeListenerAdds(winAdd, docAdd);
    expect(observersAfterDcl).toBeGreaterThan(0);
    expect(modeListenersAfterDcl).toBe(1);

    window.dispatchEvent(new Event("load"));

    expect(createObserver).toHaveBeenCalledTimes(observersAfterDcl);
    expect(modeListenerAdds(winAdd, docAdd)).toBe(modeListenersAfterDcl);
    expect(host().Pinkie?.["phrases"]).toBe(published);
  });
});

it("localizes the Metre footer compatibility labels on cron even in English locale", async () => {
  const previous = i18n.getLocale();
  const originalPath = location.pathname + location.search + location.hash;
  await i18n.setLocale("en");
  history.replaceState(null, "", "/cron");
  document.documentElement.setAttribute(MODE_ATTR, "metre");
  const footer = document.createElement("div");
  footer.className = "sidebar-footer-bar";
  footer.innerHTML =
    '<button aria-label="Settings" title="Settings">Settings</button><button aria-label="Pair mobile device" title="Pair mobile device">Pair mobile device</button>';
  const outside = el("button", "");
  outside.setAttribute("aria-label", "Settings");
  document.body.append(footer, outside);
  try {
    boot();
    getPhrases().localizeAddedSubtree(footer);
    expect(
      [...footer.querySelectorAll("button")].map((button) => [
        button.textContent,
        button.title,
        button.getAttribute("aria-label"),
      ]),
    ).toEqual([
      ["设置", "设置", "设置"],
      ["配对移动设备", "配对移动设备", "配对移动设备"],
    ]);
    expect(outside.getAttribute("aria-label")).toBe("Settings");
  } finally {
    footer.remove();
    outside.remove();
    history.replaceState(null, "", originalPath);
    await i18n.setLocale(previous);
  }
});

function themeFixture(mode: "Light" | "Dark" | "System") {
  const footer = document.createElement("div");
  footer.className = "sidebar-footer-bar";
  const tip = document.createElement("openclaw-tooltip") as HTMLElement & { content: string };
  const toggle = document.createElement("button");
  toggle.className = "theme-mode-toggle";
  const source = `Color mode: ${mode}`;
  tip.content = source;
  toggle.setAttribute("aria-label", source);
  toggle.title = source;
  tip.append(toggle);
  footer.append(tip);
  document.body.append(footer);
  return {
    footer,
    tip,
    toggle,
    source,
    get values() {
      return [toggle.getAttribute("aria-label"), toggle.title, tip.content];
    },
  };
}

describe("cold sidebar appearance chrome", () => {
  it.each([
    ["Light", "配色：浅色"],
    ["Dark", "配色：深色"],
    ["System", "配色：跟随系统"],
  ] as const)(
    "localizes %s before the requested zh-CN locale chunk is ready, without touching other chrome",
    async (mode, expected) => {
      const previous = i18n.getLocale();
      const saved = localStorage.getItem("openclaw.i18n.locale");
      await i18n.setLocale("en");
      localStorage.setItem("openclaw.i18n.locale", "zh-CN");
      vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
      const theme = themeFixture(mode);
      const unrelated = el("button", "");
      unrelated.setAttribute("aria-label", theme.source);
      document.body.append(unrelated);
      try {
        boot();
        expect(i18n.getLocale()).toBe("en");
        expect(theme.values).toEqual([expected, expected, expected]);
        expect(unrelated.getAttribute("aria-label")).toBe(theme.source);
        await i18n.setLocale("zh-CN");
        expect(theme.values).toEqual([expected, expected, expected]);
      } finally {
        await i18n.setLocale(previous);
        if (saved === null) {
          localStorage.removeItem("openclaw.i18n.locale");
        } else {
          localStorage.setItem("openclaw.i18n.locale", saved);
        }
      }
    },
  );

  it("honors an explicitly English locale, repairs a later Chinese locale once, and unsubscribes on disposal", async () => {
    const previous = i18n.getLocale();
    const saved = localStorage.getItem("openclaw.i18n.locale");
    await i18n.setLocale("en");
    localStorage.setItem("openclaw.i18n.locale", "en");
    vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
    const theme = themeFixture("Dark");
    try {
      const installed = boot();
      expect(theme.values).toEqual([theme.source, theme.source, theme.source]);
      await i18n.setLocale("zh-CN");
      expect(theme.values).toEqual(["配色：深色", "配色：深色", "配色：深色"]);
      installed.dispose();
      await i18n.setLocale("en");
      theme.toggle.setAttribute("aria-label", theme.source);
      theme.toggle.title = theme.source;
      theme.tip.content = theme.source;
      await i18n.setLocale("zh-CN");
      expect(theme.values).toEqual([theme.source, theme.source, theme.source]);
    } finally {
      await i18n.setLocale(previous);
      if (saved === null) {
        localStorage.removeItem("openclaw.i18n.locale");
      } else {
        localStorage.setItem("openclaw.i18n.locale", saved);
      }
    }
  });
});
