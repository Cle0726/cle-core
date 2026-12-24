/* @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// K6-18 feedback boot: native replacement for laolao-feedback.js (帮碧琪变好).
import { PAGE_ICON_PATHS } from "../../lib/icons-page-tools.ts";
import {
  installFeedback,
  startFeedback,
  type FeedbackBoot,
  type FeedbackStatusReply,
  type FeedbackTarget,
} from "./feedback-boot.ts";

type Call = { method: string; params: Record<string, unknown> };

const S = "pinkie-user-settings__";
const LEGACY_OWNER = "__pinkieFeedback";
let boot: FeedbackBoot | null = null;
let calls: Call[] = [];
let status: FeedbackStatusReply;
let preview: unknown;
let failNext: Error | null = null;

function gwRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
  calls.push({ method, params });
  if (failNext) {
    const error = failNext;
    failNext = null;
    return Promise.reject(error);
  }
  if (method === "pinkie.feedback.status") {
    return Promise.resolve({ ...status });
  }
  if (method === "pinkie.feedback.setPrefs") {
    status = { ...status, ...params };
    return Promise.resolve({ ...status });
  }
  if (method === "pinkie.feedback.preview") {
    return Promise.resolve(preview);
  }
  if (method === "pinkie.feedback.clear") {
    const cleared = status.queueCount ?? 0;
    status = { ...status, queueCount: 0 };
    return Promise.resolve({ cleared, status: { ...status } });
  }
  return Promise.reject(new Error(`unexpected ${method}`));
}

function makeTarget(
  extra: Record<string, unknown> = {},
): FeedbackTarget & { fire(type: string, detail?: unknown): void } {
  const events = new EventTarget();
  return {
    document,
    location: { search: "" },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    fire: (type: string, detail?: unknown) =>
      events.dispatchEvent(new CustomEvent(type, { detail })),
    Pinkie: {},
    __laolaoSidebar: { gwRequest },
    ...extra,
  };
}

function settingsScroll(hidden = false): HTMLElement {
  const page = document.createElement("div");
  page.id = "laolao-user-settings";
  page.hidden = hidden;
  const scroll = document.createElement("div");
  scroll.className = `${S}scroll`;
  const footer = document.createElement("footer");
  footer.className = `${S}footer`;
  scroll.append(footer);
  page.append(scroll);
  document.body.append(page);
  return scroll;
}

const flush = async () => {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};
const card = () => document.querySelector<HTMLElement>("#pinkie-feedback-card")!;
const sw = () => card().querySelector<HTMLButtonElement>('[role="switch"]')!;
const statusLine = () => card().querySelector<HTMLElement>(`.${S}status`)!;
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;

beforeEach(() => {
  calls = [];
  failNext = null;
  status = {
    ok: true,
    isRelease: true,
    consent: true,
    asked: true,
    queueCount: 3,
    uploadedCount: 12,
  };
  preview = { count: 1, items: [{ kind: "task", mode: "project" }] };
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-workspace-dock");
});

describe("feedback boot — settings card", () => {
  it("mounts before the settings footer and renders the release status", async () => {
    const scroll = settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    expect(card().nextElementSibling).toBe(scroll.querySelector(`.${S}footer`));
    expect(card().querySelector(`.${S}card-title`)!.textContent).toBe("帮碧琪变好");
    const icon = card().querySelector(`.${S}icon`)!;
    expect(icon.textContent).toBe("");
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.querySelector("svg.pinkie-page-mark")?.getAttribute("aria-hidden")).toBe("true");
    expect(icon.querySelector("svg.pinkie-page-mark path")?.getAttribute("d")).toBe(
      PAGE_ICON_PATHS.feedback,
    );
    expect(card().querySelector(`.${S}row-title`)!.textContent).toBe("帮碧琪变好（上传脱敏摘要）");
    expect(sw().getAttribute("aria-checked")).toBe("true");
    expect(card().querySelector(".pinkie-feedback-card__meta")!.textContent).toBe(
      "本机待传记录：3 条累计已上报：12 条",
    );
    expect(button("删除本机还没上传的记录").disabled).toBe(false);
  });

  it("mounts once on pinkie:settings-ready", async () => {
    const target = makeTarget();
    boot = startFeedback(target);
    const scroll = settingsScroll();
    target.fire("pinkie:settings-ready", scroll);
    target.fire("pinkie:settings-ready", scroll);
    await flush();
    expect(document.querySelectorAll("#pinkie-feedback-card")).toHaveLength(1);
  });

  it("toggles consent with asked:true on release builds", async () => {
    settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    sw().click();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: "pinkie.feedback.setPrefs",
      params: { consent: false, asked: true },
    });
    expect(sw().getAttribute("aria-checked")).toBe("false");
    expect(statusLine().textContent).toBe("已关闭。");
    expect(statusLine().dataset.state).toBe("success");
  });

  it("toggles localDebug on dev builds", async () => {
    status = { ok: true, isRelease: false, localDebug: false, queueCount: 0 };
    settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    expect(card().querySelector(".pinkie-feedback-card__meta")!.textContent).toContain(
      "开发版仅限本机查看，不上报",
    );
    expect(button("删除本机还没上传的记录").disabled).toBe(true);
    sw().click();
    await flush();
    expect(calls.at(-1)?.params).toEqual({ localDebug: true });
    expect(statusLine().textContent).toBe("已开启本机调试记录（不会上传）。");
  });

  it("shows the save error and keeps the old switch state", async () => {
    settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    failNext = new Error("网关忙");
    sw().click();
    await flush();
    expect(statusLine().textContent).toBe("网关忙");
    expect(statusLine().dataset.state).toBe("error");
    expect(sw().getAttribute("aria-checked")).toBe("true");
    expect(sw().disabled).toBe(false);
  });

  it("clears the local queue", async () => {
    settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    button("删除本机还没上传的记录").click();
    await flush();
    expect(statusLine().textContent).toBe("已删除 3 条本机还没上传的记录。");
    expect(card().querySelector(".pinkie-feedback-card__meta span")!.textContent).toBe(
      "本机待传记录：0 条",
    );
    expect(button("删除本机还没上传的记录").disabled).toBe(true);
  });

  it("shows the upload delay reason when consent is on", async () => {
    status = { ...status, lastErrorCode: "offline" };
    settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    expect(statusLine().textContent).toBe("网络暂时不通，记录已先留在本机，下次联网会再试。");
  });

  it("previews the queue in a dialog that closes on 知道了 / Escape", async () => {
    settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    button("看看会上传什么").click();
    await flush();
    const dialog = document.querySelector<HTMLElement>(".pinkie-feedback-modal--wide")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.querySelector(".pinkie-feedback-modal__copy")!.textContent).toBe(
      "本机队列里目前有 1 条待传摘要（下面按最新顺序展示）：",
    );
    expect(JSON.parse(dialog.querySelector("pre")!.textContent!)).toEqual([
      { kind: "task", mode: "project" },
    ]);
    expect(document.activeElement).toBe(button("知道了"));
    button("知道了").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".pinkie-feedback-modal-backdrop")).toBeNull();
  });

  it("refreshes when the settings page becomes visible (domWatch.poll)", async () => {
    let tick: (() => void) | null = null;
    const stop = vi.fn();
    const scroll = settingsScroll(true);
    boot = startFeedback(
      makeTarget({
        Pinkie: {
          domWatch: {
            poll: (fn: () => void) => {
              tick = fn;
              return { stop };
            },
          },
        },
      }),
    );
    await flush();
    const before = calls.length;
    tick!();
    expect(calls.length).toBe(before);
    (scroll.parentElement as HTMLElement).hidden = false;
    tick!();
    await flush();
    expect(calls.length).toBe(before + 1);
    boot!.dispose();
    boot = null;
    expect(stop).toHaveBeenCalled();
  });
});

describe("feedback boot — keyboard and preview ownership", () => {
  function key(target: Element, keyName: string, shiftKey = false): boolean {
    return target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: keyName,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  it("cycles preview focus both ways, exposes the pre, and restores its opener without leaking Escape", async () => {
    settingsScroll();
    boot = startFeedback(makeTarget());
    await flush();
    const opener = button("看看会上传什么");
    opener.focus();
    await boot!.openPreview();
    const dialog = document.querySelector<HTMLElement>(".pinkie-feedback-modal--wide")!;
    const pre = dialog.querySelector<HTMLElement>("pre")!;
    const close = dialog.querySelector<HTMLButtonElement>(".pinkie-feedback-modal__close")!;
    const ok = button("知道了");
    expect(pre.tabIndex).toBe(0);
    expect(document.activeElement).toBe(ok);
    for (const [from, to, reverse] of [
      [ok, close, false],
      [close, pre, false],
      [pre, ok, false],
      [ok, pre, true],
      [pre, close, true],
      [close, ok, true],
    ] as const) {
      expect(key(from, "Tab", reverse)).toBe(false);
      expect(document.activeElement).toBe(to);
    }
    const bubbled = vi.fn();
    document.addEventListener("keydown", bubbled);
    try {
      expect(key(ok, "Escape")).toBe(false);
      expect(bubbled).not.toHaveBeenCalled();
      expect(dialog.isConnected).toBe(false);
      expect(document.activeElement).toBe(opener);
    } finally {
      document.removeEventListener("keydown", bubbled);
    }
  });

  it("does not steal focus when the opener loses focus, becomes hidden, or is disposed during preview", async () => {
    const scroll = settingsScroll();
    const pending: ((value: unknown) => void)[] = [];
    boot = startFeedback(
      makeTarget({
        __laolaoSidebar: {
          gwRequest(method: string, params: Record<string, unknown>) {
            return method === "pinkie.feedback.preview"
              ? new Promise((resolve) => {
                  pending.push(resolve);
                })
              : gwRequest(method, params);
          },
        },
      }),
    );
    await flush();
    const opener = button("看看会上传什么");
    opener.focus();
    const old = boot!.openPreview();
    const current = boot!.openPreview();
    pending[1](preview);
    await current;
    const dialog = document.querySelector<HTMLElement>(".pinkie-feedback-modal--wide")!;
    pending[0]({ sample: { stale: true } });
    await old;
    expect(document.querySelectorAll(".pinkie-feedback-modal--wide")).toHaveLength(1);
    expect(dialog.querySelector("pre")!.textContent).not.toContain("stale");
    sw().focus();
    dialog.querySelector<HTMLButtonElement>(".pinkie-feedback-modal__close")!.click();
    expect(document.activeElement).toBe(sw());
    opener.focus();
    const moved = boot!.openPreview();
    sw().focus();
    pending[2](preview);
    await moved;
    expect(document.querySelector(".pinkie-feedback-modal--wide")).toBeNull();
    opener.focus();
    const hidden = boot!.openPreview();
    scroll.parentElement!.hidden = true;
    pending[3](preview);
    await hidden;
    expect(document.querySelector(".pinkie-feedback-modal--wide")).toBeNull();
    scroll.parentElement!.hidden = false;
    opener.focus();
    const disposed = boot!.openPreview();
    boot!.dispose();
    boot = null;
    pending[4](preview);
    await disposed;
    expect(document.querySelector(".pinkie-feedback-modal--wide")).toBeNull();
  });

  it("wraps the first-launch dialog edges without choosing consent", async () => {
    status = { ok: true, isRelease: true, consent: false, asked: false };
    boot = startFeedback(makeTarget());
    await flush();
    const dialog = document.querySelector<HTMLElement>("#pinkie-feedback-onboarding")!;
    const close = dialog.querySelector<HTMLButtonElement>(".pinkie-feedback-modal__close")!;
    const accept = button("愿意帮忙");
    accept.focus();
    expect(key(accept, "Tab")).toBe(false);
    expect(document.activeElement).toBe(close);
    expect(key(close, "Tab", true)).toBe(false);
    expect(document.activeElement).toBe(accept);
    expect(calls.some((call) => call.method === "pinkie.feedback.setPrefs")).toBe(false);
    expect(dialog.isConnected).toBe(true);
  });
});

describe("feedback boot — first-launch question", () => {
  it("asks once on release builds that never asked, and decline saves consent:false", async () => {
    status = { ok: true, isRelease: true, consent: false, asked: false, queueCount: 0 };
    boot = startFeedback(makeTarget());
    await flush();
    const modal = document.querySelector<HTMLElement>("#pinkie-feedback-onboarding")!;
    expect(modal.querySelector(".pinkie-feedback-modal__title")!.textContent).toBe(
      "愿意帮碧琪变好吗？",
    );
    expect(document.activeElement).toBe(button("暂不开启"));
    button("暂不开启").click();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: "pinkie.feedback.setPrefs",
      params: { consent: false, asked: true },
    });
    expect(document.querySelector("#pinkie-feedback-onboarding")).toBeNull();
    expect(await boot!.checkOnboarding()).toBe(false);
  });

  it("accept saves consent:true", async () => {
    status = { ok: true, isRelease: true, consent: false, asked: false };
    boot = startFeedback(makeTarget());
    await flush();
    button("愿意帮忙").click();
    await flush();
    expect(calls.at(-1)?.params).toEqual({ consent: true, asked: true });
  });

  it("never asks on dev builds, when already asked, or in the docked rail", async () => {
    status = { ok: true, isRelease: false, asked: false };
    boot = startFeedback(makeTarget());
    await flush();
    expect(document.querySelector("#pinkie-feedback-onboarding")).toBeNull();
    boot!.dispose();

    status = { ok: true, isRelease: true, asked: true };
    boot = startFeedback(makeTarget());
    await flush();
    expect(document.querySelector("#pinkie-feedback-onboarding")).toBeNull();
    boot!.dispose();

    status = { ok: true, isRelease: true, asked: false };
    calls = [];
    boot = startFeedback(makeTarget({ location: { search: "?laolao-dock=1" } }));
    await flush();
    expect(calls).toEqual([]);
    expect(document.querySelector("#pinkie-feedback-onboarding")).toBeNull();
  });

  it("waits while the splash is up, then asks", async () => {
    vi.useFakeTimers();
    status = { ok: true, isRelease: true, asked: false };
    const splash = document.createElement("div");
    splash.id = "laolao-splash";
    document.body.append(splash);
    boot = startFeedback(makeTarget());
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toEqual([]);
    splash.remove();
    await vi.advanceTimersByTimeAsync(500);
    expect(document.querySelector("#pinkie-feedback-onboarding")).not.toBeNull();
  });
});

// #512: Pinkie loads the entry as index-*.js?v=… while lazy chunks import ./index-*.js, so
// main.ts evaluates twice and installFeedback runs twice on the same window.
describe("feedback boot — one per window", () => {
  const questions = () => document.querySelectorAll("#pinkie-feedback-onboarding").length;
  const statusCalls = () => calls.filter((c) => c.method === "pinkie.feedback.status").length;

  it("a second start on the same window reuses the running boot and asks once", async () => {
    status = { ok: true, isRelease: true, consent: false, asked: false, queueCount: 0 };
    const target = makeTarget();
    boot = startFeedback(target);
    expect(startFeedback(target)).toBe(boot);
    await flush();
    expect(questions()).toBe(1);
    expect(statusCalls()).toBe(1);
  });

  it("starts a fresh boot after dispose", async () => {
    const target = makeTarget();
    const first = startFeedback(target)!;
    first.dispose();
    boot = startFeedback(target);
    expect(boot).not.toBeNull();
    expect(boot).not.toBe(first);
  });

  it("does not stack a second question on one already on the page", async () => {
    status = { ok: true, isRelease: true, consent: false, asked: false, queueCount: 0 };
    const stray = document.createElement("div");
    stray.id = "pinkie-feedback-onboarding";
    document.body.append(stray);
    boot = startFeedback(makeTarget());
    await flush();
    expect(questions()).toBe(1);
    expect(boot!.showOnboardingModal()).toBeNull();
  });
});

describe("feedback boot — legacy guard", () => {
  it("stays inert when laolao-feedback.js owns __pinkieFeedback", async () => {
    settingsScroll();
    expect(startFeedback(makeTarget({ __pinkieFeedback: { mount() {} } }))).toBeNull();
    await flush();
    expect(document.querySelector("#pinkie-feedback-card")).toBeNull();
    expect(calls).toEqual([]);
  });

  it("decides at DOMContentLoaded and adds no window.__ globals", async () => {
    const before = Object.keys(window).filter((name) => name.startsWith("__"));
    Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
    const target = makeTarget();
    try {
      installFeedback(target);
      target[LEGACY_OWNER] = { mount() {} };
      settingsScroll();
      document.dispatchEvent(new Event("DOMContentLoaded"));
      await flush();
      expect(document.querySelector("#pinkie-feedback-card")).toBeNull();
    } finally {
      delete (document as unknown as Record<string, unknown>).readyState;
    }
    expect(Object.keys(window).filter((name) => name.startsWith("__"))).toEqual(before);
  });

  // The entry module runs while readyState is already "interactive", before laolao-feedback.js
  // (defer, after the native-assets slot) has set its owner global.
  it("still waits for DOMContentLoaded when the entry runs at readyState interactive", async () => {
    Object.defineProperty(document, "readyState", { value: "interactive", configurable: true });
    const target = makeTarget();
    try {
      settingsScroll();
      installFeedback(target);
      expect(document.querySelector("#pinkie-feedback-card")).toBeNull();
      target[LEGACY_OWNER] = { mount() {} };
      document.dispatchEvent(new Event("DOMContentLoaded"));
      await flush();
      expect(document.querySelector("#pinkie-feedback-card")).toBeNull();
      expect(calls).toEqual([]);
    } finally {
      delete (document as unknown as Record<string, unknown>).readyState;
    }
  });

  it("starts right away once the document is complete", async () => {
    Object.defineProperty(document, "readyState", { value: "complete", configurable: true });
    const target = makeTarget();
    try {
      settingsScroll();
      installFeedback(target);
      boot = startFeedback(target);
      expect(document.querySelector("#pinkie-feedback-card")).not.toBeNull();
    } finally {
      delete (document as unknown as Record<string, unknown>).readyState;
    }
  });
});
