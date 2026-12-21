// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPinText } from "../../../../apps/metre-web/src/components/pin-bar/message-pins.ts";
import { restoreHistoryAfterEach } from "../../test-helpers/restore-history.ts";
import { installMetrePins, startMetrePins, type MetrePinsTarget } from "./metre-pins-boot.ts";
import { createMetrePins, PINS_WATCH_SELECTOR, stableId, type MetrePins } from "./metre-pins.ts";

const SESSION = "agent:metre:dashboard:current";
const STORE_KEY = `pinkie.metre.pins:${SESSION}`;

type Msg = { id: string; role: "user" | "assistant"; text: string; streaming?: boolean };

function renderThread(messages: Msg[]) {
  document.body.innerHTML = "";
  const thread = document.createElement("div");
  thread.className = "chat-thread";
  for (const msg of messages) {
    const group = document.createElement("div");
    group.className = `chat-group ${msg.role}`;
    const inner = document.createElement("div");
    inner.className = "chat-group-messages";
    const bubble = document.createElement("div");
    bubble.className = msg.streaming ? "chat-bubble streaming" : "chat-bubble";
    bubble.dataset.messageId = msg.id;
    const text = document.createElement("div");
    text.className = "chat-text";
    text.textContent = msg.text;
    bubble.append(text);
    const footer = document.createElement("div");
    footer.className = "chat-group-footer";
    const meta = document.createElement("div");
    meta.className = "chat-group-footer__meta";
    footer.append(meta);
    inner.append(bubble, footer);
    group.append(inner);
    thread.append(group);
  }
  document.body.append(thread);
  return thread;
}

const MESSAGES: Msg[] = [
  { id: "msg:user:1000:0", role: "user", text: "跑一下单测。" },
  { id: "msg:a-1", role: "assistant", text: "单测全过了。" },
];

const pinKey = (index: number) =>
  document.querySelectorAll<HTMLButtonElement>(".chat-group-footer__meta > .pk-metre-pin")[index];
const bar = () => document.querySelector<HTMLElement>(".pk-metre-pins");
const stored = () => JSON.parse(localStorage.getItem(STORE_KEY) || "[]") as { id: string }[];

function setMetre(on: boolean) {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
}

function setSession(key: string) {
  history.replaceState(null, "", `/chat?session=${encodeURIComponent(key)}`);
}

let pins: MetrePins | null = null;

restoreHistoryAfterEach();

beforeEach(() => {
  localStorage.clear();
  setMetre(true);
  setSession(SESSION);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  pins?.detach();
  pins = null;
  document.body.innerHTML = "";
  setMetre(false);
  delete (window as unknown as Record<string, unknown>).Pinkie;
});

function mount(watch?: Parameters<typeof createMetrePins>[0]["watch"]) {
  pins = createMetrePins({
    doc: document,
    win: window,
    storage: () => localStorage,
    watch,
    now: () => 42,
  });
  pins.attach();
  return pins;
}

describe("stableId", () => {
  it("drops the loaded-window sequence and adds a text hash", () => {
    expect(stableId("msg:user:1000:3", "  跑一下\n单测。 ")).toBe(
      `user:1000:${hashPinText("跑一下 单测。")}`,
    );
    expect(stableId("msg:user:1000:3", "x")).toBe(stableId("msg:user:1000:9", "x"));
    expect(stableId("msg:user:1000:3", "x")).not.toBe(stableId("msg:user:1000:3", "y"));
  });

  it("uses the envelope id and rejects anything else", () => {
    expect(stableId("msg:a-1")).toBe("a-1");
    expect(stableId("msg:")).toBe("");
    expect(stableId("other")).toBe("");
    expect(stableId(undefined)).toBe("");
  });
});

describe("metre-pins boot", () => {
  function fakeTarget(readyState: DocumentReadyState, extra: Record<string, unknown> = {}) {
    const docListeners = new Map<string, () => void>();
    const winListeners = new Map<string, () => void>();
    const doc = {
      readyState,
      documentElement: document.documentElement,
      get activeElement() {
        return document.activeElement;
      },
      addEventListener: (type: string, listener: () => void) => docListeners.set(type, listener),
      querySelector: (selector: string) => document.querySelector(selector),
      querySelectorAll: (selector: string) => document.querySelectorAll(selector),
      createElement: (tag: string) => document.createElement(tag),
    };
    const target = {
      document: doc as unknown as Document,
      location: window.location,
      localStorage,
      addEventListener: (type: string, listener: () => void) => winListeners.set(type, listener),
      removeEventListener: () => {},
      ...extra,
    } as MetrePinsTarget;
    return { target, docListeners, winListeners };
  }

  it("waits for DOMContentLoaded and leaves a legacy injection's object alone", () => {
    renderThread(MESSAGES);
    const { target, docListeners } = fakeTarget("interactive");
    installMetrePins(target);
    expect(target.Pinkie).toBeUndefined();
    // The deferred legacy injection runs before DOMContentLoaded and publishes its own object.
    const legacy = { stableId: () => "", paint: () => {} };
    target.Pinkie = { metre: { pins: legacy } };
    docListeners.get("DOMContentLoaded")?.();
    expect((target.Pinkie as { metre: { pins: unknown } }).metre.pins).toBe(legacy);
    expect(pinKey(0)).toBeUndefined();
  });

  it("installs at DOMContentLoaded without the injection, under Pinkie.metre", () => {
    renderThread(MESSAGES);
    const watch = vi.fn(() => ({ disconnect: vi.fn() }));
    const { target, docListeners } = fakeTarget("loading", {
      Pinkie: { domWatch: { watch }, metre: { library: 1 } },
    });
    installMetrePins(target);
    expect((target.Pinkie as { metre: Record<string, unknown> }).metre.pins).toBeUndefined();
    docListeners.get("DOMContentLoaded")?.();
    const metre = (target.Pinkie as { metre: Record<string, unknown> }).metre;
    expect(metre.library).toBe(1);
    expect(Object.keys(metre.pins as object).toSorted()).toEqual(["paint", "stableId"]);
    expect((metre.pins as { stableId: unknown }).stableId).toBe(stableId);
    expect(watch).toHaveBeenCalledWith(PINS_WATCH_SELECTOR, expect.any(Function), {
      always: true,
    });
    expect(pinKey(0)?.textContent).toBe("置顶");
  });

  it("falls back to window load and starts only once", () => {
    renderThread(MESSAGES);
    const { target, docListeners, winListeners } = fakeTarget("interactive");
    installMetrePins(target);
    winListeners.get("load")?.();
    const first = (target.Pinkie as { metre: { pins: unknown } }).metre.pins;
    expect(first).toBeDefined();
    docListeners.get("DOMContentLoaded")?.();
    expect((target.Pinkie as { metre: { pins: unknown } }).metre.pins).toBe(first);
    expect(document.querySelectorAll(".pk-metre-pin")).toHaveLength(2);
  });

  it("decides at once when the document is complete; a second start is a no-op", () => {
    renderThread(MESSAGES);
    const { target } = fakeTarget("complete");
    installMetrePins(target);
    expect((target.Pinkie as { metre: { pins: unknown } }).metre.pins).toBeDefined();
    expect(startMetrePins(target)).toBeNull();
  });

  it("stays out without a DOM or with a non-object Pinkie", () => {
    expect(startMetrePins({} as MetrePinsTarget)).toBeNull();
    expect(startMetrePins(fakeTarget("complete", { Pinkie: 3 }).target)).toBeNull();
  });

  it("registers step 640 through main and the production boot glob", () => {
    // Inspect the entry point; importing the eager registry would pull in every boot module.
    const readSource = (file: string) =>
      readFileSync(join(import.meta.dirname, "..", "..", file), "utf8").replace(
        /^\s*\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/gmu,
        "",
      );
    const main = readSource("main.ts");
    expect(main.split(/\r?\n/u)).toContain(
      'import { installBootModules } from "./boot/registry.ts";',
    );
    expect(main).toMatch(/^installBootModules\(\);$/mu);
    expect(main.match(/\binstallBootModules\s*\(/gu)).toHaveLength(1);
    expect(main).not.toMatch(/\binstallMetrePins\b/u);

    const registry = readSource("boot/registry.ts");
    const glob = registry.match(
      /^const bootModules = import\.meta\.glob<BootModule>\(\s*(\[.*?\])\s*,\s*\{\s*eager:\s*true/msu,
    );
    const patterns = JSON.parse(glob?.[1] ?? "[]") as string[];
    const registered = (name: string) =>
      patterns.some((p) => !p.startsWith("!") && posix.matchesGlob(name, p)) &&
      !patterns.some((p) => p.startsWith("!") && posix.matchesGlob(name, p.slice(1)));
    expect(registered("./640-metre-pins.ts")).toBe(true);
    expect(registered("./640-metre-pins.test.ts")).toBe(false);
    expect(registry).toMatch(
      /^export function installBootModules\(\)[^{]*\{\s*return runBootModules\(bootModules\);\s*\}/mu,
    );
  });

  it.each([false, true])(
    "step 640 waits for readiness and respects existing ownership (legacy: %s)",
    async (legacy) => {
      renderThread(MESSAGES);
      const watch = vi.fn();
      const metre: Record<string, unknown> = {};
      const { target, docListeners, winListeners } = fakeTarget("loading", {
        Pinkie: { domWatch: { watch }, metre },
      });
      // Let the real installer run on our isolated target, never on the global window.
      const boot = await import("./metre-pins-boot.ts");
      const install = boot.installMetrePins;
      const call = vi.spyOn(boot, "installMetrePins").mockImplementation(() => install(target));
      try {
        const step = await import("../../boot/640-metre-pins.ts");
        expect(call).not.toHaveBeenCalled();
        step.install();
        expect(call.mock.calls).toEqual([[]]);
        expect(docListeners.has("DOMContentLoaded")).toBe(true);
        expect(winListeners.has("load")).toBe(true);
        expect(metre.pins).toBeUndefined();
        expect(watch).not.toHaveBeenCalled();
        expect(pinKey(0)).toBeUndefined();

        const owner = { stableId: () => "", paint: () => {} };
        if (legacy) {
          metre.pins = owner;
        }
        docListeners.get("DOMContentLoaded")?.();
        const installed = metre.pins;
        if (legacy) {
          expect(installed).toBe(owner);
        } else {
          expect(installed).toMatchObject({ stableId, paint: expect.any(Function) });
          expect(watch).toHaveBeenCalledTimes(1);
        }
        winListeners.get("load")?.();
        expect(metre.pins).toBe(installed);
        expect(watch).toHaveBeenCalledTimes(legacy ? 0 : 1);
        expect(document.querySelectorAll(".pk-metre-pin")).toHaveLength(legacy ? 0 : 2);
      } finally {
        call.mockRestore();
      }
    },
  );
});

describe("metre-pins keys and bar", () => {
  it("adds a「置顶」key per footer only in Metre with an agent:metre session", () => {
    renderThread([...MESSAGES, { id: "msg:a-2", role: "assistant", text: "…", streaming: true }]);
    mount();
    expect(document.querySelectorAll(".pk-metre-pin")).toHaveLength(2);
    expect(pinKey(0).getAttribute("aria-pressed")).toBe("false");
    expect(pinKey(0).getAttribute("aria-label")).toBe("置顶这条");

    setSession("agent:main:main");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(document.querySelectorAll(".pk-metre-pin")).toHaveLength(0);

    setSession(SESSION);
    setMetre(false);
    window.dispatchEvent(new CustomEvent("laolao:modechange"));
    expect(document.querySelectorAll(".pk-metre-pin")).toHaveLength(0);
  });

  it("pinning stores the entry under the injection's key and shows the bar first in the thread", () => {
    const thread = renderThread(MESSAGES);
    mount();
    pinKey(1).click();
    expect(JSON.parse(localStorage.getItem(STORE_KEY) || "")).toEqual([
      { id: "a-1", role: "assistant", text: "单测全过了。", at: 42 },
    ]);
    expect(pinKey(1).textContent).toBe("已置顶");
    expect(pinKey(1).getAttribute("aria-pressed")).toBe("true");
    expect(pinKey(1).getAttribute("aria-label")).toBe("取消置顶这条");
    expect(thread.firstElementChild).toBe(bar());
    expect(bar()?.getAttribute("aria-label")).toBe("置顶的消息");
    const toggle = bar()?.querySelector(".pk-metre-pins__toggle");
    expect(toggle?.textContent).toBe("已置顶 1 条");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");

    pinKey(1).click();
    expect(localStorage.getItem(STORE_KEY)).toBeNull();
    expect(bar()).toBeNull();
  });

  it.each([
    { prefixLength: 29, next: "𠮷", kept: "" },
    { prefixLength: 29, next: "😊", kept: "" },
    { prefixLength: 28, next: "😊", kept: "😊" },
    { prefixLength: 29, next: "字", kept: "字" },
    { prefixLength: 30, next: "𠮷", kept: "" },
  ])(
    "keeps the unpin label intact with $next after $prefixLength units",
    ({ prefixLength, next, kept }) => {
      const prefix = "甲".repeat(prefixLength);
      const text = prefix + next + "乙";
      renderThread([{ id: "msg:one", role: "assistant", text }]);
      mount();
      pinKey(0).click();
      bar()?.querySelector<HTMLButtonElement>(".pk-metre-pins__toggle")?.click();

      expect(stored()).toEqual([{ id: "one", role: "assistant", text, at: 42 }]);
      expect(bar()?.querySelector(".pk-metre-pins__text")?.textContent).toBe(text);
      expect(bar()?.querySelector(".pk-metre-pins__x")?.getAttribute("aria-label")).toBe(
        `取消置顶：${prefix}${kept}`,
      );
    },
  );

  it("reads pins the injection stored, even for messages not loaded", () => {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify([{ id: "gone", role: "user", text: "很早的一条", at: 1 }]),
    );
    renderThread(MESSAGES);
    mount();
    bar()?.querySelector<HTMLButtonElement>(".pk-metre-pins__toggle")?.click();
    const go = bar()?.querySelector<HTMLButtonElement>(".pk-metre-pins__go");
    expect(go?.textContent).toBe("你很早的一条");
    go?.click();
    expect(bar()?.querySelector(".pk-metre-pins__status")?.textContent).toBe(
      "这条不在已经加载的记录里，往上翻能找到。",
    );
  });

  it("jumping scrolls the message to the middle instantly and flashes it", () => {
    renderThread(MESSAGES);
    mount();
    pinKey(1).click();
    bar()?.querySelector<HTMLButtonElement>(".pk-metre-pins__toggle")?.click();
    expect(bar()?.querySelector(".pk-metre-pins__toggle")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    const go = bar()?.querySelector<HTMLButtonElement>(".pk-metre-pins__go");
    expect(go?.querySelector(".pk-metre-pins__role")?.textContent).toBe("Metre");
    go?.click();
    const group = document.querySelectorAll(".chat-group")[1];
    expect(group.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    expect(group.classList.contains("pk-metre-pin-flash")).toBe(true);
    group.dispatchEvent(new Event("animationend"));
    expect(group.classList.contains("pk-metre-pin-flash")).toBe(false);
  });

  it("unpinning from the list keeps focus: next row's key, then the message's own key", () => {
    renderThread(MESSAGES);
    mount();
    pinKey(0).click();
    pinKey(1).click();
    expect(stored().map((pin) => pin.id)).toHaveLength(2);
    bar()?.querySelector<HTMLButtonElement>(".pk-metre-pins__toggle")?.click();

    const first = bar()?.querySelectorAll<HTMLButtonElement>(".pk-metre-pins__x")[0];
    expect(first?.getAttribute("aria-label")).toBe("取消置顶：跑一下单测。");
    first?.focus();
    first?.click();
    const rest = bar()?.querySelectorAll<HTMLButtonElement>(".pk-metre-pins__x");
    expect(rest).toHaveLength(1);
    expect(document.activeElement).toBe(rest?.[0]);

    rest?.[0].click();
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(pinKey(1));
  });

  it("does not rebuild an unchanged bar or rewrite unchanged keys", () => {
    renderThread(MESSAGES);
    const p = mount();
    pinKey(0).click();
    const before = bar();
    const setAttribute = vi.spyOn(pinKey(0), "setAttribute");
    p.paint();
    expect(bar()).toBe(before);
    expect(setAttribute).not.toHaveBeenCalled();
  });

  it("subscribes through watch and unsubscribes on detach", () => {
    renderThread(MESSAGES);
    const stop = vi.fn();
    let handler: (() => void) | undefined;
    const p = mount((selector, fn) => {
      expect(selector).toBe(PINS_WATCH_SELECTOR);
      handler = fn;
      return stop;
    });
    renderThread([...MESSAGES, { id: "msg:a-3", role: "assistant", text: "新的" }]);
    handler?.();
    expect(document.querySelectorAll(".pk-metre-pin")).toHaveLength(3);
    p.detach();
    expect(stop).toHaveBeenCalledOnce();
    pins = null;
  });

  it("skips groups inside session cards and survives a throwing storage", () => {
    renderThread(MESSAGES);
    const cards = document.createElement("div");
    cards.className = "pinkie-session-cards";
    document.querySelector(".chat-group")?.before(cards);
    cards.append(document.querySelectorAll(".chat-group")[0]);
    pins = createMetrePins({
      doc: document,
      win: window,
      storage: () => {
        throw new Error("denied");
      },
    });
    pins.attach();
    expect(document.querySelectorAll(".pk-metre-pin")).toHaveLength(1);
    pinKey(0).click();
    expect(bar()).toBeNull();
  });
});
