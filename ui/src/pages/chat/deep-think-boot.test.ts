/* @vitest-environment jsdom */

// K6 deep-think boot: native composer picker for laolao-deep-think.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installDeepThink,
  startDeepThink,
  type DeepThinkBoot,
  type DeepThinkTarget,
} from "./deep-think-boot.ts";

type Call = { method: string; params: Record<string, unknown> };

const SESSION = "agent:main:one";
let boot: DeepThinkBoot | null = null;
let calls: Call[] = [];
let toasts: string[] = [];
let polls: Array<() => void> = [];
let stops = 0;
let sends = 0;

function gwRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
  calls.push({ method, params });
  if (method === "pinkie.deepThink.arm") {
    return Promise.resolve({ armed: true });
  }
  return Promise.resolve({});
}

function makeTarget(extra: Record<string, unknown> = {}): DeepThinkTarget {
  const events = new EventTarget();
  return {
    document,
    location: { search: `?session=${SESSION}` },
    localStorage: window.localStorage,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    Pinkie: {
      domWatch: {
        poll: (fn: () => void) => {
          polls.push(fn);
          return { stop: () => (stops += 1) };
        },
      },
    },
    __laolaoSidebar: { gwRequest },
    __laolaoToast: (text: string) => toasts.push(text),
    ...extra,
  };
}

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
const nativeBtn = () => document.querySelector<HTMLButtonElement>(".pinkie-deep-think__btn");
const menuItem = (tier: string) =>
  document.querySelector<HTMLButtonElement>(`.pinkie-deep-think__item[data-tier="${tier}"]`)!;
const sendBtn = () => document.querySelector<HTMLButtonElement>(".chat-send-btn")!;

beforeEach(() => {
  document.body.innerHTML =
    '<div class="agent-chat__composer-combobox"><textarea></textarea></div>' +
    '<div class="agent-chat__composer-actions">' +
    '<button class="chat-send-btn" type="button" aria-label="Send message"></button></div>';
  sendBtn().addEventListener("click", () => (sends += 1));
  window.localStorage.clear();
  calls = [];
  toasts = [];
  polls = [];
  stops = 0;
  sends = 0;
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.innerHTML = "";
  window.localStorage.clear();
});

describe("legacy accessible label parity", () => {
  it.each([
    ["chat", "极致思考：让碧琪多想几轮再答"],
    ["metre", "极致思考：多想几轮再答"],
  ])("keeps the deep-think control distinct from model effort in %s", (mode, label) => {
    document.documentElement.dataset.laolaoMode = mode;
    try {
      boot = startDeepThink(makeTarget());
      const button = nativeBtn()!;
      expect(button.getAttribute("aria-label")).toBe(label);
      expect(button.title).toBe(label);
      expect(button.getAttribute("aria-label")).not.toBe("选择思考强度");
      boot!.api.setTier("full");
      expect(button.getAttribute("aria-label")).toBe("极致思考已固定为全开档");
      expect(button.title).toBe("极致思考：全开档（点击调整或取消）");
      boot!.api.setTier("");
      expect(button.getAttribute("aria-label")).toBe(label);
    } finally {
      delete document.documentElement.dataset.laolaoMode;
    }
  });
});

describe("four tiers", () => {
  it("publishes the four tiers and stores the choice per session", () => {
    const target = makeTarget();
    boot = startDeepThink(target);
    const api = (target.Pinkie as { deepThink: DeepThinkBoot["api"] }).deepThink;
    expect(api).toBe(boot!.api);
    expect(api.tiers.map((tier) => tier.label)).toEqual(["基础档", "加强档", "全开档", "长跑档"]);
    expect(api.getTier()).toBe("");
    expect(api.setTier("full")).toBe("full");
    expect(window.localStorage.getItem(`laolao:deep-think-tier:${SESSION}`)).toBe("full");
    expect(nativeBtn()!.dataset.tier).toBe("full");
    expect(nativeBtn()!.getAttribute("aria-pressed")).toBe("true");
    expect(api.setTier("nope")).toBe("");
    expect(window.localStorage.getItem(`laolao:deep-think-tier:${SESSION}`)).toBeNull();
  });

  it("opens the menu and fixes a tier on click", () => {
    boot = startDeepThink(makeTarget());
    nativeBtn()!.click();
    expect(nativeBtn()!.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelectorAll(".pinkie-deep-think__item")).toHaveLength(4);
    menuItem("boost").click();
    expect(boot!.api.getTier()).toBe("boost");
    expect(document.querySelector("#pinkie-deep-think-menu")).toBeNull();
    expect(toasts).toEqual(["加强档已固定，之后发送都会使用"]);
  });

  it("anchors the menu to the layout box rather than the trigger's transient press transform", () => {
    boot = startDeepThink(makeTarget());
    const button = nativeBtn()!;
    button.style.transform = "matrix(0.97, 0, 0, 0.97, 0, 1)";
    button.style.transformOrigin = "15px 14px";
    // A 30×28 layout at (870,300) is visually translated by 1px and
    // scaled around its center while the WebKit click is still settling.
    const buttonRect = vi
      .spyOn(button, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(870.45, 301.42, 29.1, 27.16));
    const readRect = HTMLElement.prototype.getBoundingClientRect;
    const shellRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return this.id === "pinkie-deep-think-menu"
          ? new DOMRect(0, 0, 334, 220)
          : readRect.call(this);
      });
    try {
      button.click();
      const shell = document.querySelector<HTMLElement>("#pinkie-deep-think-menu")!;
      expect(Number.parseFloat(shell.style.left)).toBeCloseTo(566, 6);
      expect(Number.parseFloat(shell.style.top)).toBeCloseTo(72, 6);
      expect(button.style.transform).toBe("matrix(0.97, 0, 0, 0.97, 0, 1)");
      expect(shell.querySelectorAll("[role='menu']")).toHaveLength(1);
    } finally {
      buttonRect.mockRestore();
      shellRect.mockRestore();
    }
  });

  it("restores the published legacy menu structure and live tier explanation without dropping native ownership", () => {
    boot = startDeepThink(makeTarget());
    nativeBtn()!.click();
    const menu = document.querySelector<HTMLElement>(".laolao-deep-think-menu")!;
    expect(menu).not.toBeNull();
    expect(menu.dataset.nativeDeepThink).toBe("");
    expect(menu.querySelector(".laolao-deep-think-menu__head > span:last-child")?.textContent).toBe(
      "思考强度",
    );
    expect(menu.querySelector(".laolao-deep-think-menu__mark svg")).not.toBeNull();
    expect(menu.querySelectorAll(".laolao-deep-think-menu__choices > button")).toHaveLength(4);
    expect(
      [...menu.querySelectorAll(".laolao-deep-think-menu__summary")].map(
        (node) => node.textContent,
      ),
    ).toEqual(boot!.api.tiers.map((tier) => tier.short));
    expect(
      [...menu.querySelectorAll(".laolao-deep-think-menu__recommended")].map(
        (node) => node.textContent,
      ),
    ).toEqual(["推荐", "长时"]);
    const hint = menu.querySelector(".laolao-deep-think-menu__hint")!;
    expect(hint.getAttribute("aria-live")).toBe("polite");
    expect(hint.textContent).toBe(boot!.api.tiers[1].short);
    menuItem("full").dispatchEvent(new Event("pointerenter"));
    expect(hint.textContent).toBe(boot!.api.tiers[2].short);
    menuItem("marathon").focus();
    expect(hint.textContent).toBe(boot!.api.tiers[3].short);
    expect(menu.querySelector(".laolao-deep-think-menu__footer")?.textContent).toBe(
      "先选档位，再正常输入和发送",
    );
    expect(boot!.mount()).toBe(true);
    expect(menu.isConnected).toBe(true);
  });

  it("uses all four exact tier assets and updates the armed button without losing its fallback", () => {
    const asset = (path: string) => `/assets${path}`;
    boot = startDeepThink(makeTarget({ __pinkieAsset: asset }));
    nativeBtn()!.click();
    for (const tier of boot!.api.tiers) {
      const item = menuItem(tier.id);
      const poster = item.querySelector("img")!;
      const art = item.querySelector("video")!;
      expect(poster.getAttribute("src")).toBe(asset(tier.artPath));
      expect(art.getAttribute("src")).toBe(asset(tier.motionPath));
      expect(art.getAttribute("poster")).toBe(asset(tier.artPath));
      expect(art.muted).toBe(true);
      expect(art.loop).toBe(true);
      expect(art.playsInline).toBe(true);
    }
    menuItem("boost").click();
    const poster = nativeBtn()!.querySelector("img")!;
    const art = nativeBtn()!.querySelector("video")!;
    expect(poster.getAttribute("src")).toBe(asset("/laolao-deep-think-boost.png"));
    poster.dispatchEvent(new Event("error"));
    art.dispatchEvent(new Event("error"));
    expect(poster.hidden).toBe(true);
    expect(art.hidden).toBe(true);
    expect(nativeBtn()!.querySelector(".pinkie-deep-think__badge")?.textContent).toBe("Ⅱ");
    boot!.api.setTier("full");
    const fullPoster = nativeBtn()!.querySelector("img")!;
    const fullArt = nativeBtn()!.querySelector("video")!;
    expect(fullPoster.getAttribute("src")).toBe(asset("/laolao-deep-think-full.png"));
    expect(fullArt.getAttribute("src")).toBe(asset("/laolao-deep-think-full.webm"));
    poster.dispatchEvent(new Event("load"));
    art.dispatchEvent(new Event("loadeddata"));
    expect(fullPoster.hidden).toBe(true);
    expect(fullArt.hidden).toBe(true);
    boot!.api.setTier("");
    expect(poster.hasAttribute("src")).toBe(false);
    expect(art.hasAttribute("src")).toBe(false);
    expect(fullPoster.hasAttribute("src")).toBe(false);
    expect(fullArt.hasAttribute("src")).toBe(false);
  });

  it("clicking the selected tier disarms and clears it", async () => {
    boot = startDeepThink(makeTarget());
    boot!.api.setTier("marathon");
    nativeBtn()!.click();
    expect(menuItem("marathon").getAttribute("aria-checked")).toBe("true");
    menuItem("marathon").click();
    await flush();
    expect(calls.map((call) => call.method)).toEqual(["pinkie.deepThink.disarm", "chat.abort"]);
    expect(boot!.api.getTier()).toBe("");
    expect(toasts).toEqual(["当前档位已停止，恢复普通发送"]);
  });
});

describe("arm / disarm", () => {
  it("routes arm and disarm through the deep-think-arm controller", async () => {
    boot = startDeepThink(makeTarget());
    boot!.api.setTier("boost");
    expect(await boot!.api.arm()).toEqual({ status: "armed" });
    expect(await boot!.api.disarm()).toEqual({ status: "disarmed" });
    expect(calls).toEqual([
      { method: "pinkie.deepThink.arm", params: { sessionKey: SESSION, tier: "boost" } },
      { method: "pinkie.deepThink.disarm", params: { sessionKey: SESSION } },
      { method: "chat.abort", params: { sessionKey: SESSION, preserveSideRuns: false } },
    ]);
  });

  it("arms the fixed tier before letting the send click through", async () => {
    boot = startDeepThink(makeTarget());
    sendBtn().click();
    expect(sends).toBe(1);
    expect(calls).toEqual([]);
    boot!.api.setTier("base");
    sendBtn().click();
    expect(sends).toBe(1);
    await flush();
    expect(calls[0]).toEqual({
      method: "pinkie.deepThink.arm",
      params: { sessionKey: SESSION, tier: "base" },
    });
    expect(sends).toBe(2);
  });

  it("keeps the message unsent when arming fails", async () => {
    const target = makeTarget({
      __laolaoSidebar: { gwRequest: vi.fn(async () => ({ armed: false })) },
    });
    boot = startDeepThink(target);
    boot!.api.setTier("full");
    sendBtn().click();
    await flush();
    expect(sends).toBe(0);
    expect(toasts).toEqual(["极致思考没有挂上：思考档位没有挂载成功"]);
  });
});

describe("legacy yield", () => {
  it("stays inert when something already owns Pinkie.deepThink", () => {
    const legacy = { getTier: vi.fn() };
    const target = makeTarget({ Pinkie: { deepThink: legacy } });
    expect(startDeepThink(target)).toBeNull();
    expect((target.Pinkie as { deepThink: unknown }).deepThink).toBe(legacy);
    expect(nativeBtn()).toBeNull();
  });

  it("does not mount or hook sends while the legacy button is in the page", () => {
    const legacy = document.createElement("button");
    legacy.className = "laolao-deep-think-btn";
    document.querySelector(".agent-chat__composer-actions")!.append(legacy);
    boot = startDeepThink(makeTarget());
    expect(boot!.mount()).toBe(false);
    expect(nativeBtn()).toBeNull();
    boot!.api.setTier("boost");
    sendBtn().click();
    expect(sends).toBe(1);
    expect(calls).toEqual([]);
  });

  it("still yields to an executable legacy deep-think script", () => {
    const script = document.createElement("script");
    script.type = "text/javascript";
    script.src = "/laolao-deep-think.js?v=fixture";
    document.head.append(script);
    try {
      boot = startDeepThink(makeTarget());
      expect(boot!.mount()).toBe(false);
      expect(nativeBtn()).toBeNull();
      expect(calls).toEqual([]);
    } finally {
      script.remove();
    }
  });

  it("steps down once the legacy menu appears and stops polling", () => {
    boot = startDeepThink(makeTarget());
    expect(nativeBtn()).not.toBeNull();
    const menu = document.createElement("div");
    menu.id = "laolao-deep-think-menu";
    document.body.append(menu);
    polls[0]!();
    expect(nativeBtn()).toBeNull();
    expect(stops).toBe(2);
  });

  it("remounts after the composer is re-rendered", () => {
    boot = startDeepThink(makeTarget());
    const old = document.querySelector(".agent-chat__composer-actions")!;
    const fresh = document.createElement("div");
    fresh.className = "agent-chat__composer-actions";
    old.replaceWith(fresh);
    polls[0]!();
    expect(fresh.querySelector(".pinkie-deep-think__btn")).not.toBeNull();
  });
});

describe("independent status cadence", () => {
  it("reads status every 900ms independent of composer ticks and RPC completion", async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const start = Date.now();
    const statusAt: number[] = [];
    let hold = false;
    let finish: (() => void) | undefined;
    const request = vi.fn(async (method: string) => {
      if (method !== "pinkie.deepThink.status") {
        return { sessionKey: SESSION };
      }
      statusAt.push(Date.now() - start);
      if (hold) {
        return new Promise((resolve) => {
          finish = () => resolve({});
        });
      }
      return new Promise((resolve) => {
        setTimeout(() => resolve({}), 25);
      });
    });
    const periods: number[] = [];
    const stopped: number[] = [];
    const target = makeTarget({ __laolaoSidebar: { gwRequest: request } });
    Object.assign((target.Pinkie as { domWatch: object }).domWatch, {
      poll: (fn: () => void, ms: number) => {
        periods.push(ms);
        const timer = setInterval(fn, ms);
        return {
          stop() {
            stopped.push(ms);
            clearInterval(timer);
          },
        };
      },
    });
    try {
      boot = startDeepThink(target);
      await vi.advanceTimersByTimeAsync(2725);
      expect(statusAt).toEqual([900, 1800, 2700]);
      expect(periods).toEqual([700, 900]);
      hold = true;
      await vi.advanceTimersByTimeAsync(2700);
      expect(statusAt).toEqual([900, 1800, 2700, 3600]);
      hold = false;
      finish?.();
      await vi.advanceTimersByTimeAsync(900);
      expect(statusAt).toEqual([900, 1800, 2700, 3600, 6300]);
      hidden.mockReturnValue(true);
      await vi.advanceTimersByTimeAsync(1800);
      expect(statusAt).toHaveLength(5);
      hidden.mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(900);
      expect(statusAt.at(-1)).toBe(9000);
      boot!.dispose();
      expect(stopped).toEqual([700, 900]);
      await vi.advanceTimersByTimeAsync(1800);
      expect(statusAt).toHaveLength(6);
    } finally {
      boot?.dispose();
      boot = null;
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("cleanup (isolate: false)", () => {
  it("dispose retracts the global, button and listeners so a new boot can start", () => {
    const target = makeTarget();
    boot = startDeepThink(target);
    boot!.api.setTier("boost");
    boot!.dispose();
    boot = null;
    expect(Object.hasOwn(target.Pinkie as object, "deepThink")).toBe(false);
    expect(nativeBtn()).toBeNull();
    expect(stops).toBe(2);
    sendBtn().click();
    expect(sends).toBe(1);
    expect(calls).toEqual([]);
    boot = installDeepThink(target);
    expect(boot).not.toBeNull();
    expect(nativeBtn()).not.toBeNull();
  });
});

describe("busy follow-up (laolao-deep-think.js isBusyFollowUp)", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  const wrapInPane = (state: Record<string, unknown>) => {
    const pane = document.createElement("openclaw-chat-pane") as unknown as HTMLElement & {
      state?: Record<string, unknown>;
    };
    pane.state = state;
    pane.append(...document.body.childNodes);
    document.body.append(pane);
  };

  it.each(["chatRunId", "chatSending", "chatStream"])(
    "lets a send click and Enter steer the running task while %s is set",
    async (field) => {
      wrapInPane({ [field]: field === "chatSending" ? true : "run-1" });
      boot = startDeepThink(makeTarget());
      boot!.api.setTier("boost");
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
      sendBtn().dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
      expect(sends).toBe(1);
      const input = document.querySelector("textarea")!;
      input.value = "再补一句";
      const enter = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      const seen = vi.fn();
      document.body.addEventListener("keydown", seen);
      input.dispatchEvent(enter);
      document.body.removeEventListener("keydown", seen);
      expect(enter.defaultPrevented).toBe(false);
      expect(seen).toHaveBeenCalledTimes(1);
      await flush();
      expect(calls).toEqual([]);
    },
  );

  it("still arms in metre mode even while the pane is running", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    wrapInPane({ chatRunId: "run-1" });
    boot = startDeepThink(makeTarget());
    boot!.api.setTier("base");
    sendBtn().click();
    expect(sends).toBe(0);
    await flush();
    expect(calls[0]?.method).toBe("pinkie.deepThink.arm");
    expect(sends).toBe(1);
  });
});

describe("startup home delegation (__laolaoStartupHome.delegateNativeSend)", () => {
  type Prepare = (
    replay: () => unknown,
    isCurrent?: () => boolean,
    draft?: { text: string; input: HTMLTextAreaElement },
  ) => Promise<unknown>;
  let prepare: Prepare | null = null;

  afterEach(() => {
    prepare = null;
    // isolate: false — never leave a startup-home stub on the shared window.
    Reflect.deleteProperty(window, "__laolaoStartupHome");
  });

  const homeTarget = (accept: boolean) => {
    const delegateNativeSend = vi.fn((_button: HTMLButtonElement, fn: Prepare) => {
      prepare = fn;
      return accept;
    });
    return {
      target: makeTarget({ __laolaoStartupHome: { delegateNativeSend } }),
      delegateNativeSend,
    };
  };

  it("hands the send to the startup home and arms inside its replay lease", async () => {
    const { target, delegateNativeSend } = homeTarget(true);
    boot = startDeepThink(target);
    boot!.api.setTier("full");
    sendBtn().click();
    expect(delegateNativeSend).toHaveBeenCalledWith(sendBtn(), expect.any(Function));
    await flush();
    expect(sends).toBe(0);
    expect(calls).toEqual([]);
    const result = await prepare!(() => {
      sendBtn().click();
      return true;
    });
    expect(result).toEqual({ status: "native" });
    expect(calls[0]).toEqual({
      method: "pinkie.deepThink.arm",
      params: { sessionKey: SESSION, tier: "full" },
    });
    expect(sends).toBe(1);
    expect("__laolaoStartupHome" in window).toBe(false);
  });

  it("disarms and reports cancelled when the lease is gone before the replay", async () => {
    const { target } = homeTarget(true);
    boot = startDeepThink(target);
    boot!.api.setTier("boost");
    sendBtn().click();
    const replay = vi.fn(() => true);
    expect(await prepare!(replay, () => false)).toEqual({ status: "cancelled" });
    expect(replay).not.toHaveBeenCalled();
    expect(calls.map((call) => call.method)).toEqual([
      "pinkie.deepThink.arm",
      "pinkie.deepThink.disarm",
      "chat.abort",
    ]);
    expect(sends).toBe(0);
  });

  it("honors a current startup-home lease after its original textarea is replaced", async () => {
    const { target } = homeTarget(true);
    const webPrepare = vi.fn(async () => true);
    const allow = vi.fn();
    Object.assign(target, {
      __laolaoWebGptPrepareNextTurn: webPrepare,
      __laolaoWebGptAllowNextSend: allow,
    });
    boot = startDeepThink(target);
    boot!.api.setTier("full");
    const input = document.querySelector("textarea")!;
    input.value = "原始草稿";
    sendBtn().click();
    const replacement = document.createElement("textarea");
    replacement.value = input.value;
    input.replaceWith(replacement);
    expect(input.isConnected).toBe(false);
    const replay = vi.fn(() => {
      sendBtn().click();
      return true;
    });
    expect(await prepare!(replay, () => true, { text: "原始草稿", input })).toEqual({
      status: "native",
    });
    expect(webPrepare).toHaveBeenCalledWith("原始草稿", expect.any(Function));
    expect(allow).toHaveBeenCalledTimes(1);
    expect(replay).toHaveBeenCalledTimes(1);
    expect(sends).toBe(1);
    expect(calls.map(({ method }) => method)).toEqual(["pinkie.deepThink.arm"]);
  });

  it("falls back to arming locally when the startup home declines", async () => {
    const { target, delegateNativeSend } = homeTarget(false);
    boot = startDeepThink(target);
    boot!.api.setTier("base");
    sendBtn().click();
    expect(delegateNativeSend).toHaveBeenCalledTimes(1);
    await flush();
    expect(calls[0]?.method).toBe("pinkie.deepThink.arm");
    expect(sends).toBe(1);
  });
});

describe("laolao-web-gpt-collab.js coexistence", () => {
  const GLOBALS = ["__laolaoWebGptPrepareNextTurn", "__laolaoWebGptAllowNextSend"];

  afterEach(() => {
    // isolate: false — never leave a web-gpt script tag or global on the shared window.
    for (const node of document.querySelectorAll('script[src*="laolao-web-gpt-collab"]')) {
      node.remove();
    }
    for (const name of GLOBALS) {
      Reflect.deleteProperty(window, name);
    }
  });

  const pressEnter = () => {
    const input = document.querySelector("textarea")!;
    input.value = "深入想想";
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    const seen = vi.fn();
    document.body.addEventListener("keydown", seen);
    input.dispatchEvent(enter);
    document.body.removeEventListener("keydown", seen);
    return { enter, seen };
  };

  const expectUntouchedSends = async () => {
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
    sendBtn().dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(sends).toBe(1);
    const { enter, seen } = pressEnter();
    expect(enter.defaultPrevented).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    await flush();
    expect(calls).toEqual([]);
  };

  it("keeps the tier picker and arm path with an installed but disabled legacy collaboration", async () => {
    const prepare = vi.fn(async () => true);
    const allow = vi.fn();
    const target = makeTarget({
      __laolaoWebGptPrepareNextTurn: prepare,
      __laolaoWebGptAllowNextSend: allow,
    });
    boot = installDeepThink(target);
    expect(boot).not.toBeNull();
    expect(nativeBtn()).not.toBeNull();
    boot!.api.setTier("boost");
    const input = document.querySelector("textarea")!;
    input.value = "合成草稿";
    sendBtn().click();
    expect(sends).toBe(0);
    await flush();
    expect(calls.map(({ method }) => method)).toEqual(["pinkie.deepThink.arm"]);
    expect(prepare).toHaveBeenCalledWith("合成草稿", expect.any(Function));
    expect(allow).toHaveBeenCalledTimes(1);
    expect(sends).toBe(1);
  });

  it.each(GLOBALS)("keeps the picker and normal sends when only %s is present", async (name) => {
    const target = makeTarget({ [name]: () => true });
    boot = installDeepThink(target);
    expect(boot).not.toBeNull();
    expect(nativeBtn()).not.toBeNull();
    expect(Object.hasOwn(target.Pinkie as object, "deepThink")).toBe(true);
    expect(polls).toHaveLength(2);
    await expectUntouchedSends();
  });

  it("keeps native selection available when old deep-think and collaboration tags are parked", () => {
    const scripts = ["deep-think", "web-gpt-collab"].map((name) => {
      const script = document.createElement("script");
      script.type = "application/x-pinkie-legacy";
      script.src = `/laolao-${name}.js?v=fixture`;
      document.head.append(script);
      return script;
    });
    try {
      const target = makeTarget();
      boot = installDeepThink(target);
      expect(boot).not.toBeNull();
      expect(nativeBtn()).not.toBeNull();
      expect(boot!.api.setTier("boost")).toBe("boost");
      expect(nativeBtn()!.dataset.tier).toBe("boost");
      for (const poll of polls) {
        poll();
      }
      expect(nativeBtn()).not.toBeNull();
    } finally {
      scripts.forEach((script) => script.remove());
    }
  });

  it("keeps selected tier when the web-gpt-collab script tag is present at install", async () => {
    window.localStorage.setItem(`laolao:deep-think-tier:${SESSION}`, "full");
    const script = document.createElement("script");
    script.src = "/laolao-web-gpt-collab.js?v=1";
    document.head.append(script);
    boot = installDeepThink(makeTarget());
    expect(boot?.api.getTier()).toBe("full");
    expect(nativeBtn()).not.toBeNull();
    sendBtn().click();
    await flush();
    expect(calls.map(({ method }) => method)).toEqual(["pinkie.deepThink.arm"]);
    expect(sends).toBe(1);
  });

  it("keeps the native picker beside the legacy web-gpt composer button", () => {
    const collab = document.createElement("button");
    collab.className = "laolao-web-gpt-collab";
    document.querySelector(".agent-chat__composer-actions")!.append(collab);
    const target = makeTarget();
    boot = installDeepThink(target);
    expect(boot).not.toBeNull();
    expect(nativeBtn()).not.toBeNull();
    expect(collab.isConnected).toBe(true);
    expect(Object.hasOwn(target.Pinkie as object, "deepThink")).toBe(true);
  });

  // The real legacy click and Enter listeners both yield on exactly this
  // selected marker. Simulate their capture phase, not a second native hook.
  it.each(["legacy-first", "native-first"] as const)(
    "coordinates one replay with %s registration, for click and Enter",
    async (order) => {
      const target = makeTarget();
      let bypassOnce = false;
      const prepare = vi.fn(async () => true);
      const allow = vi.fn(() => {
        bypassOnce = true;
      });
      const claimed = vi.fn();
      const capture = (event: Event) => {
        if (bypassOnce) {
          bypassOnce = false;
          return;
        }
        if (document.querySelector(".laolao-deep-think-btn.is-selected")) {
          return;
        }
        if (
          !(event.target instanceof Element) ||
          !(
            event.target.matches(".chat-send-btn") ||
            (event instanceof KeyboardEvent &&
              event.key === "Enter" &&
              event.target.matches("textarea"))
          )
        ) {
          return;
        }
        claimed();
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      const loadLegacy = () => {
        Object.assign(target, {
          __laolaoWebGptPrepareNextTurn: prepare,
          __laolaoWebGptAllowNextSend: allow,
        });
        document.addEventListener("click", capture, true);
        document.addEventListener("keydown", capture, true);
      };
      try {
        if (order === "legacy-first") {
          loadLegacy();
        }
        boot = installDeepThink(target);
        expect(nativeBtn()).not.toBeNull();
        boot!.api.setTier("boost");
        if (order === "native-first") {
          loadLegacy();
        }
        const input = document.querySelector("textarea")!;
        input.value = "合成草稿";
        const keySends = vi.fn();
        input.addEventListener("keydown", keySends);
        sendBtn().click();
        await flush();
        const marker = document.querySelector<HTMLElement>(
          "span.laolao-deep-think-btn.is-selected",
        );
        expect(marker?.hidden).toBe(true);
        expect(marker?.closest(".agent-chat__composer-actions")).toBeNull();
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
        await flush();
        expect(sends).toBe(1);
        expect(keySends).toHaveBeenCalledTimes(1);
        expect(claimed).not.toHaveBeenCalled();
        expect(prepare).toHaveBeenCalledTimes(2);
        expect(allow).toHaveBeenCalledTimes(2);
        expect(calls.map(({ method }) => method)).toEqual([
          "pinkie.deepThink.arm",
          "pinkie.deepThink.arm",
        ]);
        boot!.api.setTier("");
        expect(document.querySelector(".laolao-deep-think-btn.is-selected")).toBeNull();
        sendBtn().click();
        expect(claimed).toHaveBeenCalledTimes(1);
      } finally {
        document.removeEventListener("click", capture, true);
        document.removeEventListener("keydown", capture, true);
      }
    },
  );

  it("keeps the same picker and poll when a legacy collaboration script appears later", () => {
    const target = makeTarget();
    boot = installDeepThink(target);
    boot!.api.setTier("marathon");
    const before = nativeBtn();
    const script = document.createElement("script");
    script.src = "/laolao-web-gpt-collab.js?v=2";
    document.head.append(script);
    polls[0]!();
    expect(nativeBtn()).toBe(before);
    expect(Object.hasOwn(target.Pinkie as object, "deepThink")).toBe(true);
    expect(stops).toBe(0);
    expect(document.querySelector(".laolao-deep-think-btn.is-selected")).not.toBeNull();
  });

  it.each(["cancelled", "blocked", "web-direct"] as const)(
    "handles legacy preparation %s with disarm, no local replay, and correct draft",
    async (result) => {
      const prepare = vi.fn(async () => result);
      const allow = vi.fn();
      const refresh = vi.fn();
      const target = makeTarget({
        __laolaoWebGptPrepareNextTurn: prepare,
        __laolaoWebGptAllowNextSend: allow,
        __laolaoRefreshCurrentChat: refresh,
      });
      boot = installDeepThink(target);
      boot!.api.setTier("base");
      const input = document.querySelector("textarea")!;
      input.value = "原始草稿";
      sendBtn().click();
      await flush();
      expect(calls.map(({ method }) => method)).toEqual([
        "pinkie.deepThink.arm",
        "pinkie.deepThink.disarm",
        "chat.abort",
      ]);
      expect(allow).not.toHaveBeenCalled();
      expect(sends).toBe(0);
      expect(input.value).toBe(result === "web-direct" ? "" : "原始草稿");
      expect(refresh).toHaveBeenCalledTimes(result === "web-direct" ? 1 : 0);
    },
  );

  it.each(["changed-draft", "changed-session", "disposed", "web-direct-new-draft"] as const)(
    "does not arm/replay a new gesture after stale %s",
    async (scenario) => {
      let resolvePending!: (value: unknown) => void;
      const pending = new Promise<unknown>((resolve) => {
        resolvePending = resolve;
      });
      const prepare = vi.fn(() => pending);
      const allow = vi.fn();
      const target = makeTarget({
        __laolaoWebGptPrepareNextTurn: prepare,
        __laolaoWebGptAllowNextSend: allow,
      });
      boot = installDeepThink(target);
      boot!.api.setTier("base");
      const input = document.querySelector("textarea")!;
      input.value = "原始草稿";
      sendBtn().click();
      await flush();
      expect(prepare).toHaveBeenCalledTimes(1);
      if (scenario === "changed-session") {
        target.location!.search = "?session=agent:main:two";
      } else if (scenario === "disposed") {
        boot!.dispose();
      } else {
        input.value = "新草稿";
      }
      resolvePending(scenario === "web-direct-new-draft" ? "web-direct" : true);
      await flush();
      expect(calls.map(({ method }) => method)).toEqual([
        "pinkie.deepThink.arm",
        "pinkie.deepThink.disarm",
        "chat.abort",
      ]);
      expect(calls[1]?.params.sessionKey).toBe(SESSION);
      expect(sends).toBe(0);
      expect(allow).not.toHaveBeenCalled();
      expect(input.value).toBe(scenario.endsWith("draft") ? "新草稿" : "原始草稿");
    },
  );

  it("observes only direct head/script ownership while a selected tier yields legacy WebGPT", () => {
    const seen: Array<[Node, MutationObserverInit]> = [];
    const disconnect = vi.fn();
    let observed: MutationCallback | undefined;
    const watchNode = (node: Node, options: MutationObserverInit) => {
      seen.push([node, options]);
    };
    const target = makeTarget({ __laolaoWebGptPrepareNextTurn: () => true });
    Object.assign((target.Pinkie as { domWatch: object }).domWatch, {
      observe: (node: Node, callback: MutationCallback, options: MutationObserverInit) => {
        observed = callback;
        watchNode(node, options);
        return { observe: watchNode, disconnect };
      },
    });
    const parked = document.createElement("script");
    parked.type = "application/x-pinkie-legacy";
    parked.src = "/laolao-deep-think.js";
    document.head.append(parked);
    try {
      boot = installDeepThink(target);
      boot!.api.setTier("base");
      const marker = document.querySelector("span.laolao-deep-think-btn.is-selected")!;
      expect(marker.isConnected).toBe(true);
      expect(seen).toContainEqual([document.head, { childList: true }]);
      expect(seen).toContainEqual([parked, { attributes: true, attributeFilter: ["src", "type"] }]);
      expect(
        seen.every(([node, options]) => node !== document.documentElement && !options.subtree),
      ).toBe(true);
      // An unrelated head mutation must not suppress the selected tier.
      const incoming = document.createElement("script");
      incoming.type = "application/x-pinkie-legacy";
      document.head.append(incoming);
      try {
        observed!([], {} as MutationObserver);
        expect(marker.isConnected).toBe(true);
        expect(seen).toContainEqual([
          incoming,
          { attributes: true, attributeFilter: ["src", "type"] },
        ]);
        const subscriptions = seen.length;
        observed!([], {} as MutationObserver);
        polls[0]!();
        expect(seen).toHaveLength(subscriptions);
      } finally {
        incoming.remove();
      }
      // Promoting a parked legacy script must yield immediately, before the
      // normal composer poll or another user send has a chance to run.
      parked.type = "text/javascript";
      observed!([], {} as MutationObserver);
      expect(marker.isConnected).toBe(false);
      expect(disconnect).toHaveBeenCalledTimes(1);
      polls[0]!();
      expect(nativeBtn()).toBeNull();
      expect(parked.isConnected).toBe(true);
    } finally {
      parked.remove();
    }
  });

  it("drops its hidden marker on genuine legacy deep-think ownership", () => {
    const disconnect = vi.fn();
    let observed: MutationCallback | undefined;
    const target = makeTarget({ __laolaoWebGptPrepareNextTurn: () => true });
    Object.assign((target.Pinkie as { domWatch: object }).domWatch, {
      observe: (_node: Node, callback: MutationCallback) => {
        observed = callback;
        return { disconnect };
      },
    });
    boot = installDeepThink(target);
    boot!.api.setTier("base");
    const marker = document.querySelector("span.laolao-deep-think-btn.is-selected")!;
    expect(marker.isConnected).toBe(true);
    const oldStyle = document.createElement("style");
    oldStyle.id = "laolao-deep-think-style";
    document.head.append(oldStyle);
    try {
      observed!([], {} as MutationObserver);
      expect(marker.isConnected).toBe(false);
      expect(disconnect).toHaveBeenCalledTimes(1);
      polls[0]!();
      expect(nativeBtn()).toBeNull();
      expect(oldStyle.isConnected).toBe(true);
    } finally {
      oldStyle.remove();
    }
  });
});
