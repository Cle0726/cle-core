/* @vitest-environment jsdom */
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import { renderNativeAssistantActions, type SideBySideStarter } from "./message-actions-view.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const runtime = { rating: () => null } as unknown as MessageActionsRuntime;

function mount(
  extra: Partial<Parameters<typeof renderNativeAssistantActions>[0]> = {},
  host: HTMLElement = document.createElement("div"),
) {
  render(
    renderNativeAssistantActions({
      runtime,
      userId: "user",
      ownId: "own",
      markdown: "hi",
      busy: false,
      editable: true,
      models: [],
      sessionKey: "agent:main:s1",
      ...extra,
    }),
    host,
  );
  return host;
}

const labels = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLButtonElement>(".pinkie-msg-btn")].map((button) =>
    button.getAttribute("aria-label"),
  );
const sbsButton = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('.pinkie-msg-btn--sbs[aria-label="并排再答"]');
const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const pinkieHost = globalThis as { Pinkie?: unknown };
let savedPinkie: unknown;
let hadPinkie = false;

beforeEach(() => {
  // vitest runs this file with `isolate: false`, so other files may have installed
  // a live `Pinkie`; keep their value and give each case a clean slate.
  hadPinkie = Object.hasOwn(pinkieHost, "Pinkie");
  savedPinkie = pinkieHost.Pinkie;
  delete pinkieHost.Pinkie;
});

afterEach(() => {
  if (hadPinkie) {
    pinkieHost.Pinkie = savedPinkie;
  } else {
    delete pinkieHost.Pinkie;
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("native assistant action icons", () => {
  it("draws every button icon as SVG-namespace paths", () => {
    const host = mount({ sideBySide: { supported: () => true, startComparison: vi.fn() } });
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".pinkie-msg-btn")];
    expect(labels(host)).toEqual([
      "重新回答",
      "换个模型重新回答",
      "并排再答",
      "复制",
      "复制方式",
      "有帮助",
      "不太好",
    ]);
    for (const button of buttons) {
      const paths = [...button.querySelectorAll("svg > *")];
      expect(paths.length, button.getAttribute("aria-label") ?? "").toBeGreaterThan(0);
      for (const path of paths) {
        expect(path.namespaceURI).toBe(SVG_NS);
        expect(path).toBeInstanceOf(SVGElement);
      }
    }
  });
});

describe("native retry model catalog presentation", () => {
  it("uses the picker catalog order, omits unavailable/unnamed models, and sends the chosen qualified id", async () => {
    const act = vi.fn(async () => undefined);
    const host = mount({
      runtime: { rating: () => null, act } as unknown as MessageActionsRuntime,
      models: [
        { provider: "google", id: "gemini-3-pro", name: "Gemini 3 Pro" },
        { provider: "google", id: "gemini-3-flash", name: "Gemini 3 Flash" },
        { provider: "openai", id: "gpt-5.2", name: "GPT-5.2" },
        { provider: "anthropic", id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
        { provider: "retired", id: "gpt-4", name: "Old model", available: false },
        { provider: "router", id: "auto", name: "Auto" },
        { provider: "anthropic", id: "model-a", name: "Model A" },
      ],
    });
    host.querySelector<HTMLButtonElement>('[aria-label="换个模型重新回答"]')!.click();
    const rows = Array.from(document.querySelectorAll<HTMLButtonElement>(".pinkie-msg-menu__item"));
    expect(rows.map((row) => [row.firstChild?.textContent, row.lastChild?.textContent])).toEqual([
      ["GPT-5.2", "openai"],
      ["Gemini 3 Flash", "google"],
      ["Gemini 3 Pro", "google"],
      ["Claude Sonnet 4.6", "anthropic"],
    ]);
    rows[1].click();
    expect(act).toHaveBeenCalledExactlyOnceWith("pinkie.chat.regenerate", {
      entryId: "user",
      model: "google/gemini-3-flash",
    });
    await flush();
  });
});

describe("native message menu dismissal lifecycle", () => {
  const connectedActions = () => {
    const act = vi.fn(async () => undefined);
    const rate = vi.fn(async () => undefined);
    const host = mount({
      runtime: { rating: () => null, act, rate } as unknown as MessageActionsRuntime,
      models: [{ provider: "openai", id: "gpt-5.2", name: "GPT-5.2" }],
    });
    document.body.append(host);
    return { host, act, rate };
  };
  const retry = (host: HTMLElement) =>
    host.querySelector<HTMLButtonElement>('[aria-label="换个模型重新回答"]')!;
  const menu = () => document.querySelector<HTMLElement>(".pinkie-msg-menu");
  const pointer = (target: Element) =>
    target.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
  const escape = (target: Element) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  it("keeps inside pointerdown, captures Escape with opener focus, and releases Escape afterward", () => {
    const { host, act } = connectedActions();
    const opener = retry(host);
    opener.click();
    const popup = menu()!;
    const first = popup.querySelector<HTMLButtonElement>(".pinkie-msg-menu__item")!;
    expect(document.activeElement).toBe(first);
    pointer(first);
    expect(menu()).toBe(popup);

    const afterCapture = vi.fn();
    document.body.addEventListener("keydown", afterCapture);
    try {
      escape(first);
      expect(menu()).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(afterCapture).not.toHaveBeenCalled();
      expect(act).not.toHaveBeenCalled();
      escape(opener);
      expect(afterCapture).toHaveBeenCalledOnce();
    } finally {
      document.body.removeEventListener("keydown", afterCapture);
    }
  });

  it("dismisses on outside pointerdown without consuming the event or stealing focus", () => {
    const { host, act } = connectedActions();
    const outside = document.createElement("button");
    document.body.append(outside);
    retry(host).click();
    const afterCapture = vi.fn();
    outside.addEventListener("pointerdown", afterCapture);
    outside.focus();
    expect(pointer(outside)).toBe(true);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(outside);
    expect(afterCapture).toHaveBeenCalledOnce();
    expect(act).not.toHaveBeenCalled();
  });

  it("replaces the old listeners, ignores a detached stale row, and closes feedback without rating", () => {
    const { host, act, rate } = connectedActions();
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    retry(host).click();
    const old = menu()!;
    const stale = old.querySelector<HTMLButtonElement>(".pinkie-msg-menu__item")!;
    const feedback = host.querySelector<HTMLButtonElement>('[aria-label="不太好"]')!;
    feedback.click();
    const current = menu()!;
    expect(current).not.toBe(old);
    expect(old.isConnected).toBe(false);
    const calls = (spy: typeof add, type: string) =>
      spy.mock.calls.filter(([event, , capture]) => event === type && capture === true).length;
    for (const type of ["keydown", "pointerdown"]) {
      expect(calls(add, type)).toBe(2);
      expect(calls(remove, type)).toBe(1);
    }
    stale.click();
    expect(menu()).toBe(current);
    expect(act).not.toHaveBeenCalled();
    const field = current.querySelector("textarea")!;
    expect(document.activeElement).toBe(field);
    escape(field);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(feedback);
    expect(rate).not.toHaveBeenCalled();
    for (const type of ["keydown", "pointerdown"]) {
      expect(calls(remove, type)).toBe(2);
    }
  });

  it.each(["opener", "popup"])(
    "tears down when the %s is removed from the document",
    async (which) => {
      const { host, act } = connectedActions();
      const remove = vi.spyOn(document, "removeEventListener");
      retry(host).click();
      if (which === "opener") {
        host.remove();
      } else {
        menu()!.remove();
      }
      await flush();
      expect(menu()).toBeNull();
      for (const type of ["keydown", "pointerdown"]) {
        expect(
          remove.mock.calls.filter(([event, , capture]) => event === type && capture === true),
        ).toHaveLength(1);
      }
      expect(act).not.toHaveBeenCalled();
    },
  );
});

describe("并排再答 key", () => {
  it("sits after the regenerate split, before copy, with the legacy two-column icon", () => {
    const host = mount({ sideBySide: { startComparison: vi.fn() } });
    const sbs = sbsButton(host)!;
    expect(sbs.previousElementSibling?.classList.contains("pinkie-msg-split")).toBe(true);
    expect(sbs.nextElementSibling?.querySelector('[aria-label="复制"]')).not.toBeNull();
    expect(sbs.title).toBe("并排再答");
    expect([...sbs.querySelectorAll("svg > rect")].map((rect) => rect.getAttribute("x"))).toEqual([
      "3.5",
      "13.5",
    ]);
  });

  it("is absent without side-by-side, when unsupported, or when the turn is not editable", () => {
    expect(sbsButton(mount({ sideBySide: null }))).toBeNull();
    expect(sbsButton(mount({ sideBySide: { supported: () => false } }))).toBeNull();
    expect(
      sbsButton(mount({ sideBySide: { startComparison: vi.fn() }, editable: false })),
    ).toBeNull();
    expect(sbsButton(mount({ sideBySide: { startComparison: vi.fn() }, userId: "" }))).toBeNull();
  });

  it("counts an undefined supported() as supported, like the legacy probe", () => {
    expect(
      sbsButton(mount({ sideBySide: { supported: () => undefined, startComparison: vi.fn() } })),
    ).not.toBeNull();
  });

  it("is absent when the bridge exposes neither start nor startComparison", () => {
    expect(sbsButton(mount({ sideBySide: { supported: () => true } }))).toBeNull();
    expect(sbsButton(mount({ sideBySide: { supported: () => undefined } }))).toBeNull();
  });

  it("reads the live Pinkie.sideBySide by default", () => {
    expect(sbsButton(mount({ sideBySide: undefined }))).toBeNull();
    (globalThis as { Pinkie?: unknown }).Pinkie = {
      sideBySide: { supported: () => true, startComparison: vi.fn() },
    };
    expect(sbsButton(mount({ sideBySide: undefined }))).not.toBeNull();
  });

  it("is disabled while the pane is busy, like regenerate", () => {
    expect(
      sbsButton(mount({ sideBySide: { startComparison: vi.fn() }, busy: true }))!.disabled,
    ).toBe(true);
  });

  it("explains why the mutating message actions are disabled during an active comparison", () => {
    const host = mount({
      sideBySide: { startComparison: vi.fn() },
      busy: true,
    });
    for (const label of ["重新回答", "换个模型重新回答", "并排再答"]) {
      const action = host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
      expect(action.disabled).toBe(true);
      expect(action.title).toBe("这轮跑完再改");
    }
    expect(host.querySelector<HTMLButtonElement>('[aria-label="复制"]')!.disabled).toBe(false);
  });

  it("hands the legacy start the pane, key, user entry and message group", () => {
    const pane = document.createElement("openclaw-chat-pane");
    const group = document.createElement("div");
    group.className = "chat-group";
    const host = document.createElement("div");
    group.append(host);
    pane.append(group);
    // This fixture verifies ancestor forwarding, not ChatPane lifecycle.
    // Keep it detached: another non-isolated suite may have registered the
    // actual pane under this tag, whose connectedCallback needs an app host.
    const start = vi.fn();
    const startComparison = vi.fn();
    mount({ sideBySide: { start, startComparison } as SideBySideStarter }, host);
    sbsButton(host)!.click();
    expect(start).toHaveBeenCalledWith({
      pane,
      key: "agent:main:s1",
      entryId: "user",
      anchor: group,
    });
    expect(startComparison).not.toHaveBeenCalled();
  });

  it("starts the native comparison for the user entry and toasts why it did not start", async () => {
    const startComparison = vi.fn(async () => ({ ok: false, message: "先选两个模型" }));
    const host = mount({ sideBySide: { startComparison } });
    sbsButton(host)!.click();
    expect(startComparison).toHaveBeenCalledWith({ key: "agent:main:s1", entryId: "user" });
    await flush();
    expect(document.querySelector(".pinkie-msg-toast")?.textContent).toBe("先选两个模型");
  });

  it("survives a startComparison that resolves nothing", async () => {
    const startComparison = vi.fn(() => undefined as unknown as Promise<never>);
    const host = mount({ sideBySide: { startComparison } as SideBySideStarter });
    expect(() => sbsButton(host)!.click()).not.toThrow();
    await flush();
    expect(startComparison).toHaveBeenCalledWith({ key: "agent:main:s1", entryId: "user" });
    expect(document.querySelector(".pinkie-msg-toast")).toBeNull();
  });

  it("toasts a thrown start error instead of breaking the row", async () => {
    const host = mount({
      sideBySide: {
        start: () => {
          throw new Error("当前内核暂不支持并排对比回答");
        },
      },
    });
    sbsButton(host)!.click();
    await flush();
    expect(document.querySelector(".pinkie-msg-toast")?.textContent).toBe(
      "当前内核暂不支持并排对比回答",
    );
  });
});
