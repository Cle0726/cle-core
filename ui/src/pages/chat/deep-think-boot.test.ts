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

  it("steps down once the legacy menu appears and stops polling", () => {
    boot = startDeepThink(makeTarget());
    expect(nativeBtn()).not.toBeNull();
    const menu = document.createElement("div");
    menu.id = "laolao-deep-think-menu";
    document.body.append(menu);
    polls[0]!();
    expect(nativeBtn()).toBeNull();
    expect(stops).toBe(1);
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

describe("cleanup (isolate: false)", () => {
  it("dispose retracts the global, button and listeners so a new boot can start", () => {
    const target = makeTarget();
    boot = startDeepThink(target);
    boot!.api.setTier("boost");
    boot!.dispose();
    boot = null;
    expect(Object.hasOwn(target.Pinkie as object, "deepThink")).toBe(false);
    expect(nativeBtn()).toBeNull();
    expect(stops).toBe(1);
    sendBtn().click();
    expect(sends).toBe(1);
    expect(calls).toEqual([]);
    boot = installDeepThink(target);
    expect(boot).not.toBeNull();
    expect(nativeBtn()).not.toBeNull();
  });
});
