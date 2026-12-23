/* @vitest-environment jsdom */

// N10 study-desk boot: host wiring. syncNightMode must reach the controller as
// onApplyNightTheme (#805 7504139955); legacy script entry in DOM => inert; no new globals;
// split (chat-card) toggle rides on the same host and yields with it.
import { afterEach, describe, expect, it, vi } from "vitest";

const created: Array<Record<string, unknown>> = [];
let chatOpen = false;
const controller = {
  registerStageMode: vi.fn(),
  reconcile: vi.fn(),
  destroy: vi.fn(),
  hasChat: vi.fn(() => chatOpen),
  toggleChat: vi.fn((force?: boolean) => {
    chatOpen = typeof force === "boolean" ? force : !chatOpen;
  }),
};

vi.mock("./study-desk.ts", () => ({
  createStudyDeskController: (options: Record<string, unknown>) => {
    created.push(options);
    return controller;
  },
}));

import { syncNightMode } from "../night-mode-boot.ts";
import { installStudyDesk } from "./study-desk-boot.ts";
import type { StudyDeskControllerOptions } from "./study-desk.ts";

const LEGACY_SRC = "/laolao-study-desk.js";
const DESK_HTML = '<div id="pinkie-study-desk"><div class="rail-foot"></div></div>';
const booted: Array<{ dispose: () => void } | null> = [];
function install(target: never) {
  const boot = installStudyDesk(target);
  booted.push(boot);
  return boot;
}
function addLegacyScript(): HTMLScriptElement {
  const script = document.createElement("script");
  script.type = "application/x-pinkie-legacy";
  script.src = LEGACY_SRC;
  document.head.append(script);
  return script;
}
function setReadyState(state: DocumentReadyState | null): void {
  if (state === null) {
    delete (document as unknown as Record<string, unknown>).readyState;
    return;
  }
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
}
function pressCmdJ(): void {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true, bubbles: true }),
  );
}

function makeTarget(extra: Record<string, unknown> = {}) {
  return {
    document,
    addEventListener: () => {},
    removeEventListener: () => {},
    // desk-chat announces itself with win.dispatchEvent on construction.
    dispatchEvent: () => true,
    ...extra,
  } as never;
}
// A target whose window events really dispatch (split listens for pinkie:study-desk-mounted).
function makeEventTarget() {
  const events = new EventTarget();
  return makeTarget({
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  }) as never as Record<string, unknown> & { dispatchEvent: (e: Event) => boolean };
}

afterEach(() => {
  for (const boot of booted.splice(0)) {
    boot?.dispose();
  }
  for (const node of document.head.querySelectorAll(`script[src*="${LEGACY_SRC}"]`)) {
    node.remove();
  }
  setReadyState(null);
  document.body.innerHTML = "";
  chatOpen = false;
  created.length = 0;
  controller.registerStageMode.mockClear();
  controller.reconcile.mockReset();
  controller.destroy.mockClear();
  controller.hasChat.mockClear();
  controller.toggleChat.mockClear();
});

describe("installStudyDesk", () => {
  it("reads notes and library hooks late, calls all four and preserves book anchors", async () => {
    const target = makeTarget() as Record<string, unknown>;
    install(target as never);
    const options = created[0] as StudyDeskControllerOptions;
    await expect(options.onQuizNotes?.([])).rejects.toThrow("聊天舞台还在连接");
    await expect(options.onRetryAttempt?.({ attemptId: "attempt-1" })).rejects.toThrow(
      "聊天舞台还在连接",
    );
    await expect(options.onOpenLibrary?.("book-1")).rejects.toThrow("书架还在连接");
    const card = document.createElement("article");
    expect(() => options.onAttachCorrection?.(card, "attempt-1", false)).not.toThrow();
    const quiz = vi.fn().mockResolvedValue(undefined);
    const retry = vi.fn().mockResolvedValue(undefined);
    const correction = vi.fn();
    const open = vi.fn().mockResolvedValue(undefined);
    const legacyQuiz = vi.fn();
    Reflect.set(target, "__pinkieLearningNotes", { quiz: legacyQuiz });
    target.Pinkie = { learning: { notes: { quiz, retry, correction }, library: { open } } };

    await options.onQuizNotes?.([]);
    await options.onRetryAttempt?.({ attemptId: "attempt-1" });
    options.onAttachCorrection?.(card, "attempt-1", false);
    await options.onOpenLibrary?.("book-1", { location: "18", quote: "后置判断" });
    await options.onOpenLibrary?.("book-2", { location: "not-a-page", quote: "保留原话" });
    expect(quiz).toHaveBeenCalledExactlyOnceWith([]);
    expect(legacyQuiz).not.toHaveBeenCalled();
    expect(retry).toHaveBeenCalledExactlyOnceWith({ attemptId: "attempt-1" });
    expect(correction).toHaveBeenCalledExactlyOnceWith(card, "attempt-1", false);
    expect(open.mock.calls).toEqual([
      ["book-1", { location: 18, quote: "后置判断" }],
      ["book-2", { quote: "保留原话" }],
    ]);
  });

  it("uses the already active legacy providers when native hooks are absent", async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    const open = vi.fn().mockResolvedValue(undefined);
    install(makeTarget({ __pinkieLearningNotes: { retry }, __pinkieLibrary: { open } }));
    const options = created[0] as StudyDeskControllerOptions;
    await options.onRetryAttempt?.({ attemptId: "legacy-attempt" });
    await options.onOpenLibrary?.("legacy-book", { location: 2 });
    expect(retry).toHaveBeenCalledExactlyOnceWith({ attemptId: "legacy-attempt" });
    expect(open).toHaveBeenCalledExactlyOnceWith("legacy-book", { location: 2 });
  });

  it("passes syncNightMode as onApplyNightTheme", () => {
    const boot = install(makeTarget());
    expect(boot).not.toBeNull();
    expect(created[0]?.onApplyNightTheme).toBe(syncNightMode);
    expect(controller.reconcile).toHaveBeenCalledTimes(1);
  });

  it("wires onToast (preferring __laolaoToast, else laolao:toast) and Pinkie.domWatch observer", () => {
    const legacyToast = vi.fn();
    const watch = vi.fn();
    const disconnect = vi.fn();
    const createObserver = vi.fn(() => ({ watch, disconnect }));
    const target = makeEventTarget();
    target.Pinkie = { domWatch: { createObserver } };
    Reflect.set(target, "__laolaoToast", legacyToast);

    install(target as never);
    const options = created[0] as StudyDeskControllerOptions;
    options.onToast?.("这个模式还在开发中，碧琪先陪你在这里聊吧。");
    expect(legacyToast).toHaveBeenCalledExactlyOnceWith(
      "这个模式还在开发中，碧琪先陪你在这里聊吧。",
    );

    Reflect.deleteProperty(target, "__laolaoToast");
    const received: string[] = [];
    (target as unknown as EventTarget).addEventListener("laolao:toast", (event) => {
      received.push((event as CustomEvent<{ message?: string }>).detail?.message ?? "");
    });
    options.onToast?.("备用通知");
    expect(received).toEqual(["备用通知"]);

    const cb = vi.fn();
    const observer = options.createDomObserver?.(cb);
    expect(createObserver).toHaveBeenCalledWith(cb);
    expect(observer).toEqual({ watch, disconnect });
  });

  it("is inert when the DOM has the legacy study-desk script entry", () => {
    addLegacyScript();
    const target = makeTarget();
    expect(install(target)).toBeNull();
    expect(created).toHaveLength(0);
    expect(Object.hasOwn(target as object, "__pinkieStudyDesk")).toBe(false);
  });

  it("routes gwRequest through the legacy sidebar and rejects when absent", async () => {
    const rpc = vi.fn().mockResolvedValue({ ok: true });
    install(makeTarget({ __laolaoSidebar: { gwRequest: rpc } }));
    const gw = created[0]?.gwRequest as (m: string, p?: object, t?: number) => Promise<unknown>;
    await expect(gw("pinkie.learning.x", { a: 1 }, 5)).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("pinkie.learning.x", { a: 1 }, 5);

    install(makeTarget());
    const bare = created[1]?.gwRequest as (m: string) => Promise<unknown>;
    await expect(bare("m")).rejects.toThrow("网关未连接");
  });

  it("wires a native desk kit into the controller without globals", () => {
    const target = makeTarget() as Record<string, unknown>;
    install(target as never);
    const getKit = created.at(-1)?.deskKit as () => Record<string, unknown>;
    const kit = getKit();
    expect(typeof kit.star).toBe("function");
    expect(typeof kit.receipt).toBe("function");
    expect(getKit()).toBe(kit);
    expect(Object.hasOwn(target, "__pinkieDeskKit")).toBe(false);
    expect(Object.hasOwn(target, "__laolaoDeskKit")).toBe(false);
    expect((target as Record<string, unknown>)["__pinkieDeskKit"]).toBeUndefined();
  });

  it("creates no desk kit DOM when yielding to the legacy entry", () => {
    addLegacyScript();
    expect(install(makeTarget())).toBeNull();
    expect(document.getElementById("pk-sprite")).toBeNull();
  });

  it("registers one N15 learn mode per live boot and releases lesson listeners on teardown", () => {
    const removeEventListener = vi.fn();
    const target = makeTarget({ removeEventListener });
    const boot = install(target);
    expect(install(target)).toBe(boot);
    expect(controller.registerStageMode).toHaveBeenCalledExactlyOnceWith(
      "learn",
      expect.objectContaining({ title: "讲", mount: expect.any(Function) }),
    );
    boot?.dispose();
    expect(removeEventListener).toHaveBeenCalledWith(
      "pinkie:desk-lesson-host",
      expect.any(Function),
    );
    expect(controller.destroy).toHaveBeenCalledTimes(1);
  });

  it("releases the desk from the existing learning namespace without overwriting a successor", () => {
    const learning: Record<string, unknown> = {};
    const target = Object.assign(makeTarget(), { Pinkie: { learning } });
    const boot = install(target)!;
    expect(learning.desk).toMatchObject({ split: boot.split, chat: boot.chat });
    boot.dispose();
    expect(learning).not.toHaveProperty("desk");
    const next = install(target)!;
    learning.desk = "successor";
    next.dispose();
    expect(learning.desk).toBe("successor");
  });

  it("publishes no window globals", () => {
    const target = makeTarget() as Record<string, unknown>;
    const before = Object.keys(target).toSorted();
    install(target as never);
    expect(Object.keys(target).toSorted()).toEqual(before);
  });

  it("wires desk-chat: send, split and reveal callbacks reach the chat controller", () => {
    const boot = install(makeTarget());
    expect(boot).not.toBeNull();
    expect(typeof created[0]?.onSendDeskChat).toBe("function");
    expect(typeof created[0]?.onOpenSplit).toBe("function");
    expect(typeof created[0]?.onRevealOrigin).toBe("function");
    expect(typeof created[0]?.deskKit).toBe("function");
    expect(boot!.chat.active()).toBe(false);
    const reveal = created[0]?.onRevealOrigin as ((o: unknown) => void) | undefined;
    reveal?.(undefined);
  });

  it("dispose tears down chat, conversation, split and the desk", () => {
    const boot = install(makeTarget());
    expect(boot).not.toBeNull();
    boot!.dispose();
    expect(controller.destroy).toHaveBeenCalledTimes(1);
    expect(boot!.chat.stats()).toEqual({ receipts: 0, strip: false, cards: 0 });
    // A second dispose (afterEach) must not tear down twice.
    boot!.dispose();
    expect(controller.destroy).toHaveBeenCalledTimes(1);
  });

  describe("while document.readyState is loading", () => {
    it("reconciles once when DOMContentLoaded fires", () => {
      setReadyState("loading");
      install(makeTarget());
      expect(controller.reconcile).not.toHaveBeenCalled();
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(controller.reconcile).toHaveBeenCalledTimes(1);
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(controller.reconcile).toHaveBeenCalledTimes(1);
    });

    it("yields to a legacy script inserted before DOMContentLoaded", () => {
      setReadyState("loading");
      install(makeTarget());
      addLegacyScript();
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(controller.reconcile).not.toHaveBeenCalled();
      expect(controller.destroy).toHaveBeenCalledTimes(1);
    });

    it("does not reconcile after dispose and removes the listener", () => {
      setReadyState("loading");
      const removeSpy = vi.spyOn(document, "removeEventListener");
      const boot = install(makeTarget());
      boot?.dispose();
      expect(removeSpy).toHaveBeenCalledWith("DOMContentLoaded", expect.any(Function));
      expect(controller.destroy).toHaveBeenCalledTimes(1);
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(controller.reconcile).not.toHaveBeenCalled();
      removeSpy.mockRestore();
    });
  });
});

describe("installStudyDesk split (chat-card) toggle", () => {
  it("rail button and Cmd+J drive toggleChat", () => {
    document.body.innerHTML = DESK_HTML;
    const boot = install(makeTarget());
    expect(boot && "split" in boot).toBe(true);
    const btn = document.querySelector<HTMLButtonElement>("[data-desk-split]");
    expect(btn).not.toBeNull();
    btn?.click();
    expect(controller.toggleChat).toHaveBeenLastCalledWith(true);
    expect(btn?.getAttribute("aria-pressed")).toBe("true");
    pressCmdJ();
    expect(controller.toggleChat).toHaveBeenLastCalledWith(false);
  });

  it("adds the rail button once reconcile renders the desk and announces the mount", () => {
    const target = makeEventTarget();
    controller.reconcile.mockImplementation(() => {
      document.body.innerHTML = DESK_HTML;
      target.dispatchEvent(new CustomEvent("pinkie:study-desk-mounted"));
    });
    expect(document.querySelector("#pinkie-study-desk")).toBeNull();
    install(target as never);
    expect(controller.reconcile).toHaveBeenCalledTimes(1);
    const buttons = document.querySelectorAll("[data-desk-split]");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("false");
  });

  it("does not bind Cmd+J when the legacy host script entry is present", () => {
    document.body.innerHTML = DESK_HTML;
    addLegacyScript();
    const addSpy = vi.spyOn(document, "addEventListener");
    expect(install(makeTarget())).toBeNull();
    expect(addSpy.mock.calls.some(([type]) => type === "keydown")).toBe(false);
    addSpy.mockRestore();
    pressCmdJ();
    expect(controller.toggleChat).not.toHaveBeenCalled();
    expect(document.querySelector("[data-desk-split]")).toBeNull();
  });

  it("unbinds Cmd+J when yielding to a legacy script inserted before DOMContentLoaded", () => {
    setReadyState("loading");
    document.body.innerHTML = DESK_HTML;
    install(makeTarget());
    addLegacyScript();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    controller.toggleChat.mockClear();
    pressCmdJ();
    expect(controller.toggleChat).not.toHaveBeenCalled();
  });

  it("dispose destroys the split listeners with the controller", () => {
    document.body.innerHTML = DESK_HTML;
    const boot = install(makeTarget());
    boot?.dispose();
    expect(controller.destroy).toHaveBeenCalledTimes(1);
    controller.toggleChat.mockClear();
    pressCmdJ();
    expect(controller.toggleChat).not.toHaveBeenCalled();
  });
});

describe("installStudyDesk desk-chat wiring", () => {
  it("routes onSendDeskChat to the chat controller", async () => {
    const boot = install(makeTarget());
    const send = vi.spyOn(boot!.chat, "send").mockResolvedValue({ ok: true });
    const onSend = created[0]?.onSendDeskChat as (text: string) => Promise<unknown>;
    await expect(onSend("讲一下第三题")).resolves.toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith("讲一下第三题");
  });

  it("routes onOpenSplit through the split controller to toggleChat(true)", () => {
    document.body.innerHTML = DESK_HTML;
    install(makeTarget());
    controller.toggleChat.mockClear();
    (created[0]!.onOpenSplit as () => void)();
    expect(controller.toggleChat).toHaveBeenCalledTimes(1);
    expect(controller.toggleChat).toHaveBeenLastCalledWith(true);
    expect(document.querySelector("[data-desk-split]")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("routes onRevealOrigin to chat.reveal with the origin", () => {
    const boot = install(makeTarget());
    const reveal = vi.spyOn(boot!.chat, "reveal").mockReturnValue(true);
    const origin = { session: "agent:learning:main", messageId: "m1" };
    (created[0]!.onRevealOrigin as (o: unknown) => void)(origin);
    expect(reveal).toHaveBeenCalledWith(origin);
  });

  it("dispose removes every window and document listener it added", () => {
    document.body.innerHTML = DESK_HTML;
    const events = new EventTarget();
    const winAdd = vi.fn(events.addEventListener.bind(events));
    const winRemove = vi.fn(events.removeEventListener.bind(events));
    const docAdd = vi.spyOn(document, "addEventListener");
    const docRemove = vi.spyOn(document, "removeEventListener");
    const boot = install(
      makeTarget({
        addEventListener: winAdd,
        removeEventListener: winRemove,
        dispatchEvent: events.dispatchEvent.bind(events),
      }),
    );
    const tally = (calls: unknown[][]) => {
      const out = new Map<string, number>();
      for (const [type] of calls) {
        out.set(String(type), (out.get(String(type)) ?? 0) + 1);
      }
      return out;
    };
    const winAdded = tally(winAdd.mock.calls);
    const docAdded = tally(docAdd.mock.calls);
    expect(winAdded.size).toBeGreaterThan(0);
    expect(docAdded.get("keydown")).toBeGreaterThan(0);
    boot!.dispose();
    const winRemoved = tally(winRemove.mock.calls);
    const docRemoved = tally(docRemove.mock.calls);
    for (const [type, n] of winAdded) {
      expect([type, winRemoved.get(type) ?? 0]).toEqual([type, n]);
    }
    for (const [type, n] of docAdded) {
      expect([type, docRemoved.get(type) ?? 0]).toEqual([type, n]);
    }
    docAdd.mockRestore();
    docRemove.mockRestore();
  });

  it("a second install on the same target returns the first boot (one button, one Cmd+J)", () => {
    document.body.innerHTML = DESK_HTML;
    const target = makeTarget();
    const first = install(target);
    const second = install(target);
    expect(second).toBe(first);
    expect(created).toHaveLength(1);
    expect(document.querySelectorAll("[data-desk-split]")).toHaveLength(1);
    controller.toggleChat.mockClear();
    pressCmdJ();
    expect(controller.toggleChat).toHaveBeenCalledTimes(1);
    first!.dispose();
    const third = install(target);
    expect(third).not.toBe(first);
    expect(created).toHaveLength(2);
  });
});
