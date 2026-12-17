/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../../a11y/keyboard-guard.ts";
import "../metre-app.ts";
import type { MetreApp } from "../metre-app.ts";
import "../thread/metre-timeline.ts";
import type { MetreTimeline } from "../thread/metre-timeline.ts";
import type { MetreTurnItem } from "../thread/metre-turn-item.ts";
import type { ThreadTurnItem } from "../../state/thread-store.ts";
import { MESSAGE_PINS_STORAGE_PREFIX, type MessagePinStorage } from "./message-pins.ts";
import { PIN_NOT_LOADED_STATUS, type MetreMessagePins } from "./metre-message-pins.ts";

const SESSION = "agent:metre:s1";
const STORAGE_KEY = `${MESSAGE_PINS_STORAGE_PREFIX}${SESSION}`;

function memoryStorage(initial: Record<string, string> = {}): MessagePinStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function event(sequence: number, kind: string, payload: unknown, id?: string): ThreadTurnItem {
  return {
    type: "event",
    id: `ev-${sequence}`,
    sequence,
    threadId: "t1",
    kind,
    envelope: { id, sequence, threadId: "t1", kind, payload },
  };
}

const ITEMS: readonly ThreadTurnItem[] = [
  event(1, "user_message", "帮我看看这个报错", "m-user"),
  event(2, "tool_call", { name: "read" }, "m-tool"),
  event(3, "assistant_message", "是路径写错了，改成相对路径就好。", "m-reply"),
];

async function mount(
  storage: MessagePinStorage | null,
  sessionKey = SESSION,
  items: readonly ThreadTurnItem[] = ITEMS,
): Promise<MetreTimeline> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-timeline .items=${items} .sessionKey=${sessionKey} .pinStorage=${storage}></metre-timeline>`,
    container,
  );
  const el = container.querySelector("metre-timeline") as MetreTimeline;
  await settle(el);
  return el;
}

async function settle(el: MetreTimeline): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await el.updateComplete;
    for (const turn of turns(el)) {
      await turn.updateComplete;
    }
    await bar(el)?.updateComplete;
  }
}

function turns(el: MetreTimeline): MetreTurnItem[] {
  return [...el.shadowRoot!.querySelectorAll<MetreTurnItem>("metre-turn-item")];
}

function pinButton(turn: MetreTurnItem): HTMLButtonElement | null {
  return turn.shadowRoot!.querySelector<HTMLButtonElement>(".pin");
}

function bar(el: MetreTimeline): MetreMessagePins | null {
  return el.shadowRoot!.querySelector<MetreMessagePins>("metre-message-pins");
}

function barPart(el: MetreTimeline, selector: string): HTMLElement[] {
  return [...(bar(el)?.shadowRoot?.querySelectorAll<HTMLElement>(selector) ?? [])];
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("message pins in the timeline", () => {
  it("offers a pin button only on user and assistant messages", async () => {
    const el = await mount(memoryStorage());
    const [user, tool, reply] = turns(el);
    expect(pinButton(user!)?.textContent?.trim()).toBe("置顶");
    expect(pinButton(user!)?.getAttribute("aria-pressed")).toBe("false");
    expect(pinButton(user!)?.getAttribute("aria-label")).toBe("置顶这条");
    expect(pinButton(tool!)).toBeNull();
    expect(pinButton(reply!)).not.toBeNull();
  });

  it("shows no pin buttons outside Metre sessions or without storage", async () => {
    const other = await mount(memoryStorage(), "agent:main:x");
    expect(turns(other).map(pinButton).filter(Boolean)).toHaveLength(0);
    document.body.innerHTML = "";
    const noStorage = await mount(null);
    expect(turns(noStorage).map(pinButton).filter(Boolean)).toHaveLength(0);
  });

  it("renders no bar (and no empty host) while nothing is pinned", async () => {
    const el = await mount(memoryStorage());
    expect(bar(el)).toBeNull();
  });

  it("pins a message, persists it and shows the collapsed bar", async () => {
    const storage = memoryStorage();
    const el = await mount(storage);
    pinButton(turns(el)[2]!)!.click();
    await settle(el);

    const reply = pinButton(turns(el)[2]!)!;
    expect(reply.textContent?.trim()).toBe("已置顶");
    expect(reply.getAttribute("aria-pressed")).toBe("true");
    expect(reply.getAttribute("aria-label")).toBe("取消置顶这条");
    expect(JSON.parse(storage.data.get(STORAGE_KEY)!)).toMatchObject([
      { id: "m-reply", role: "assistant", text: "是路径写错了，改成相对路径就好。" },
    ]);

    const [toggle] = barPart(el, ".toggle");
    expect(toggle?.textContent?.trim()).toBe("已置顶 1 条");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(barPart(el, ".item")).toHaveLength(0);
    expect(bar(el)!.shadowRoot!.querySelector("section")?.getAttribute("aria-label")).toBe("置顶的消息");
  });

  it("lists pins when expanded and jumps to a loaded message", async () => {
    const storage = memoryStorage({
      [STORAGE_KEY]: JSON.stringify([
        { id: "m-user", role: "user", text: "帮我看看这个报错", at: 1 },
        { id: "m-reply", role: "assistant", text: "", at: 2 },
      ]),
    });
    const el = await mount(storage);
    barPart(el, ".toggle")[0]!.click();
    await settle(el);

    expect(barPart(el, ".role").map((n) => n.textContent)).toEqual(["你", "Metre"]);
    expect(barPart(el, ".text").map((n) => n.textContent)).toEqual(["帮我看看这个报错", "（没有文字）"]);
    expect(barPart(el, ".unpin")[0]?.getAttribute("aria-label")).toBe("取消置顶：帮我看看这个报错");

    barPart(el, ".go")[0]!.click();
    await settle(el);
    expect(turns(el)[0]!.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "instant" });
    expect(turns(el)[0]!.shadowRoot!.querySelector(".event")?.classList.contains("pin-flash")).toBe(true);
    expect(barPart(el, ".status")[0]?.textContent).toBe("");
  });


  describe("keyboard Escape in the expanded pin list", () => {
    function sendKey(target: HTMLElement, key: string, init: KeyboardEventInit = {}, legacyCode?: number) {
      const action = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        composed: true,
        cancelable: true,
        ...init,
      });
      if (legacyCode !== undefined) {
        Object.defineProperty(action, "keyCode", { value: legacyCode });
      }
      target.dispatchEvent(action);
      return action;
    }

    function twoPins() {
      return memoryStorage({
        [STORAGE_KEY]: JSON.stringify([
          { id: "m-user", role: "user", text: "a", at: 1 },
          { id: "m-reply", role: "assistant", text: "b", at: 2 },
        ]),
      });
    }

    async function openAtRow(el: MetreTimeline) {
      const list = bar(el)!;
      const opener = barPart(el, ".toggle")[0]!;
      // jsdom has no default/native Tab or Enter activation. Activate the actual
      // disclosure button, then set focus on a real element in its Tab order.
      opener.focus();
      opener.click();
      await settle(el);
      expect(opener.getAttribute("aria-expanded")).toBe("true");
      expect(deepActiveElement()).toBe(opener);
      const go = barPart(el, ".go")[0]!;
      go.focus();
      expect(deepActiveElement()).toBe(go);
      return { list, opener, go };
    }

    it("closes and returns to the same toggle after a same-session row update", async () => {
      const storage = twoPins();
      const el = await mount(storage);
      const { list, opener, go } = await openAtRow(el);
      const unrelatedPin = pinButton(turns(el).find((turn) => turn.pinId === "m-reply")!)!;
      // This programmatic activation changes another pin without simulating a focus move.
      unrelatedPin.click();
      await settle(el);
      expect(bar(el)).toBe(list);
      expect(barPart(el, ".go")).toEqual([go]);
      expect(deepActiveElement()).toBe(go);
      const previous = storage.data.get(STORAGE_KEY);
      const restore = vi.spyOn(opener, "focus");
      const ancestorDefaults: boolean[] = [];
      el.shadowRoot!.querySelector(".scroll")!.addEventListener("keydown", (ancestorEvent) => {
        ancestorDefaults.push(ancestorEvent.defaultPrevented);
      }, { once: true });
      const handled = sendKey(go, "Escape");
      await settle(el);
      expect(opener.getAttribute("aria-expanded")).toBe("false");
      expect(handled.defaultPrevented).toBe(true);
      expect(ancestorDefaults).toEqual([true]);
      expect(barPart(el, ".toggle")[0]).toBe(opener);
      expect(restore).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      restore.mockRestore();
      expect(deepActiveElement()).toBe(opener);
      expect(storage.data.get(STORAGE_KEY)).toBe(previous);
      expect(sendKey(opener, "Escape").defaultPrevented).toBe(false);
    });

    it("does not close or steal focus when Escape comes from another timeline control", async () => {
      const el = await mount(twoPins());
      const { opener, go } = await openAtRow(el);
      const outside = pinButton(turns(el).find((turn) => turn.pinId === "m-user")!)!;
      outside.focus();
      expect(deepActiveElement()).toBe(outside);
      expect(sendKey(outside, "Escape").defaultPrevented).toBe(false);
      // A synthetic stale row event must not look like real list focus.
      expect(sendKey(go, "Escape").defaultPrevented).toBe(false);
      await settle(el);
      expect(opener.getAttribute("aria-expanded")).toBe("true");
      expect(deepActiveElement()).toBe(outside);
    });

    const passThrough: [string, KeyboardEventInit, number?][] = [
      ["IME", { isComposing: true }],
      ["legacy IME", {}, 229],
      ["Ctrl", { ctrlKey: true }],
      ["Meta", { metaKey: true }],
      ["Alt", { altKey: true }],
      ["Shift", { shiftKey: true }],
    ];

    it.each(passThrough)("leaves %s Escape untouched inside the list", async (_label, init, legacyCode) => {
      const el = await mount(twoPins());
      const { opener, go } = await openAtRow(el);
      expect(sendKey(go, "Escape", init, legacyCode).defaultPrevented).toBe(false);
      await settle(el);
      expect(opener.getAttribute("aria-expanded")).toBe("true");
      expect(deepActiveElement()).toBe(go);
    });

    it("leaves the capture-phase Find and dialog Escape paths in their existing order", async () => {
      const app = document.createElement("metre-app") as MetreApp;
      const rpc = {
        request: vi.fn(async (method: string) => {
          if (method === "chat.history") {
            return {
              sessionKey: SESSION,
              messages: [
                { id: "m-user", role: "user", content: "a" },
                { id: "m-reply", role: "assistant", content: "b" },
              ],
            };
          }
          return { threadId: SESSION, mode: "snapshot", events: [], lastSequence: 0, synchronized: true };
        }),
      };
      app.model = { sessions: [{ key: SESSION, label: "合成会话" }], selectedKey: SESSION, connection: "connected", rpc };
      document.body.append(app);
      await app.updateComplete;
      const timeline = app.shadowRoot!.querySelector<MetreTimeline>("metre-timeline")!;
      timeline.pinStorage = twoPins();
      await vi.waitFor(() => expect(timeline.items).toHaveLength(2));
      await settle(timeline);
      const { opener, go } = await openAtRow(timeline);
      expect(sendKey(go, "f", { ctrlKey: true }).defaultPrevented).toBe(true);
      await app.updateComplete;
      const find = app.shadowRoot!.querySelector("metre-find-bar")!;
      expect(find).not.toBeNull();
      await find.updateComplete;
      const input = find.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
      input.focus();
      expect(deepActiveElement()).toBe(input);

      app.dispatchEvent(new CustomEvent("metre-open-export", { bubbles: true, composed: true }));
      await app.updateComplete;
      const exportPanel = app.shadowRoot!.querySelector("metre-export-dialog")!;
      expect(exportPanel).not.toBeNull();
      await exportPanel.updateComplete;
      const dialog = exportPanel.shadowRoot!.querySelector<HTMLDialogElement>("dialog[open]")!;
      expect(dialog).not.toBeNull();
      const cancel = dialog.querySelector<HTMLButtonElement>(".export-btn")!;
      cancel.focus();
      expect(deepActiveElement()).toBe(cancel);
      expect(sendKey(cancel, "Escape").defaultPrevented).toBe(true);
      await app.updateComplete;
      expect(app.shadowRoot!.querySelector("metre-export-dialog")).toBeNull();
      expect(app.shadowRoot!.querySelector("metre-find-bar")).toBe(find);
      expect(opener.getAttribute("aria-expanded")).toBe("true");

      // Tab endpoint while Find remains open: its registered assist layer
      // consumes the key at window capture, so the list must not close as well.
      go.focus();
      expect(deepActiveElement()).toBe(go);
      expect(sendKey(go, "Escape").defaultPrevented).toBe(true);
      await app.updateComplete;
      expect(app.shadowRoot!.querySelector("metre-find-bar")).toBeNull();
      expect(opener.getAttribute("aria-expanded")).toBe("true");
      expect(deepActiveElement()).toBe(go);
    });
  });

  it("says so when the pinned message is not in the loaded history", async () => {
    const storage = memoryStorage({
      [STORAGE_KEY]: JSON.stringify([{ id: "m-older", role: "user", text: "很早以前", at: 1 }]),
    });
    const el = await mount(storage);
    barPart(el, ".toggle")[0]!.click();
    await settle(el);
    barPart(el, ".go")[0]!.click();
    await settle(el);
    expect(barPart(el, ".status")[0]?.textContent).toBe(PIN_NOT_LOADED_STATUS);
  });

  it("unpins from the list, keeping focus on the next unpin button", async () => {
    const storage = memoryStorage({
      [STORAGE_KEY]: JSON.stringify([
        { id: "m-user", role: "user", text: "a", at: 1 },
        { id: "m-reply", role: "assistant", text: "b", at: 2 },
      ]),
    });
    const el = await mount(storage);
    barPart(el, ".toggle")[0]!.click();
    await settle(el);
    barPart(el, ".unpin")[0]!.focus();
    barPart(el, ".unpin")[0]!.click();
    await settle(el);

    expect(JSON.parse(storage.data.get(STORAGE_KEY)!).map((p: { id: string }) => p.id)).toEqual(["m-reply"]);
    const remaining = barPart(el, ".unpin");
    expect(remaining).toHaveLength(1);
    expect(bar(el)!.shadowRoot!.activeElement).toBe(remaining[0]);
    expect(pinButton(turns(el)[0]!)?.getAttribute("aria-pressed")).toBe("false");
  });

  it("hands focus back to the message when its last pin is removed", async () => {
    const storage = memoryStorage({
      [STORAGE_KEY]: JSON.stringify([{ id: "m-reply", role: "assistant", text: "b", at: 2 }]),
    });
    const el = await mount(storage);
    barPart(el, ".toggle")[0]!.click();
    await settle(el);
    barPart(el, ".unpin")[0]!.click();
    await settle(el);

    expect(storage.data.has(STORAGE_KEY)).toBe(false);
    expect(bar(el)).toBeNull();
    const reply = turns(el)[2]!;
    expect(reply.shadowRoot!.activeElement).toBe(pinButton(reply));
  });


  it("clears the missing-history notice only when its pin leaves the mounted list", async () => {
    const pins = [
      { id: "not-loaded", role: "assistant", text: "较早的合成消息", at: 1 },
      { id: "m-user", role: "user", text: "已加载的第一条", at: 2 },
      { id: "m-reply", role: "assistant", text: "已加载的第二条", at: 3 },
    ];
    const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify(pins) });
    const el = await mount(storage);
    const originalBar = bar(el)!;
    const status = () => barPart(el, ".status")[0]!.textContent;
    barPart(el, ".toggle")[0]!.click();
    await settle(el);
    barPart(el, ".go")[0]!.click();
    await settle(el);
    expect(status()).toBe(PIN_NOT_LOADED_STATUS);

    // Removing a different pin does not invalidate the last failed jump.
    barPart(el, ".unpin")[1]!.click();
    await settle(el);
    expect(status()).toBe(PIN_NOT_LOADED_STATUS);
    barPart(el, ".unpin")[0]!.click();
    await settle(el);
    expect(bar(el)).toBe(originalBar);
    expect(barPart(el, ".text").map((n) => n.textContent)).toEqual(["已加载的第二条"]);
    expect(status()).toBe("");
    expect(originalBar.shadowRoot!.activeElement).toBe(barPart(el, ".unpin")[0]);
    expect(JSON.parse(storage.data.get(STORAGE_KEY)!)).toEqual([pins[2]]);
  });

  it("does not revive the previous warning when returning to a list with the old pin", async () => {
    const other = "agent:metre:s2";
    const storage = memoryStorage({
      [STORAGE_KEY]: JSON.stringify([{ id: "not-loaded", role: "user", text: "A", at: 1 }]),
      [MESSAGE_PINS_STORAGE_PREFIX + other]: JSON.stringify([{ id: "other", role: "user", text: "B", at: 2 }]),
    });
    const el = await mount(storage);
    const originalBar = bar(el)!;
    barPart(el, ".toggle")[0]!.click();
    await settle(el);
    barPart(el, ".go")[0]!.click();
    await settle(el);
    expect(barPart(el, ".status")[0]!.textContent).toBe(PIN_NOT_LOADED_STATUS);
    for (const session of [other, SESSION]) {
      el.sessionKey = session;
      await settle(el);
      expect(bar(el)).toBe(originalBar);
      expect(barPart(el, ".status")[0]!.textContent).toBe("");
    }
  });

  it("does not carry a failed jump across sessions that share a pin ID", async () => {
    const other = "agent:metre:s2";
    const pin = JSON.stringify([{ id: "shared", role: "user", text: "same pin", at: 1 }]);
    const storage = memoryStorage({ [STORAGE_KEY]: pin, [MESSAGE_PINS_STORAGE_PREFIX + other]: pin });
    const row = (threadId: string, id: string): ThreadTurnItem => ({
      type: "event", id, sequence: 1, threadId, kind: "user_message",
      envelope: { id, sequence: 1, threadId, kind: "user_message", payload: id },
    });
    const first = [row(SESSION, "a-only")];
    const el = await mount(storage, SESSION, first);
    const original = bar(el)!;
    const status = () => barPart(el, ".status")[0]?.textContent;
    barPart(el, ".toggle")[0]!.click();
    await settle(el);
    barPart(el, ".go")[0]!.click();
    await settle(el);
    expect(status()).toBe(PIN_NOT_LOADED_STATUS);

    el.items = [row(other, "shared")];
    el.sessionKey = other;
    await settle(el);
    expect(bar(el)).toBe(original);
    expect(original.open).toBe(true);
    expect(turns(el).map((turn) => turn.pinId)).toEqual(["shared"]);
    expect(status()).toBe("");
    barPart(el, ".go")[0]!.click();
    await settle(el);
    expect(turns(el)[0]!.shadowRoot!.querySelector(".event.pin-flash")).not.toBeNull();

    el.items = first;
    el.sessionKey = SESSION;
    await settle(el);
    expect(bar(el)).toBe(original);
    expect(status()).toBe("");
    barPart(el, ".go")[0]!.click();
    await settle(el);
    expect(status()).toBe(PIN_NOT_LOADED_STATUS);
    expect([...storage.data.values()]).toEqual([pin, pin]);
  });

  it("loads each session's own pins when the session changes", async () => {
    const storage = memoryStorage({
      [STORAGE_KEY]: JSON.stringify([{ id: "m-user", role: "user", text: "a", at: 1 }]),
    });
    const el = await mount(storage);
    expect(barPart(el, ".toggle")[0]?.textContent?.trim()).toBe("已置顶 1 条");
    el.sessionKey = "agent:metre:s2";
    await settle(el);
    expect(bar(el)).toBeNull();
    el.sessionKey = SESSION;
    await settle(el);
    expect(pinButton(turns(el)[0]!)?.getAttribute("aria-pressed")).toBe("true");
  });
});

it.each([".go", ".unpin"])("ignores stale %s clicks during a session switch", async (selector) => {
  const el = document.createElement("metre-message-pins");
  el.open = true;
  el.sessionKey = SESSION;
  el.pins = [{ id: "shared", role: "user", text: "old", at: 1 }];
  document.body.append(el);
  await el.updateComplete;
  const action = vi.fn(() => true);
  el.sessionKey = "another";
  el.pins = [{ id: "shared", role: "user", text: "new", at: 2 }];
  el.onJump = action;
  el.onUnpin = action;
  const click = () => el.shadowRoot!.querySelector<HTMLButtonElement>(selector)!.click();
  click();
  expect(action).not.toHaveBeenCalled();
  await el.updateComplete;
  click();
  expect(action).toHaveBeenCalledExactlyOnceWith("shared");
  el.remove();
});

it("does not reclaim focus moved away before the unpin update", async () => {
  const storage = memoryStorage({
    [STORAGE_KEY]: JSON.stringify([
      { id: "m-user", role: "user", text: "a", at: 1 },
      { id: "m-reply", role: "assistant", text: "b", at: 2 },
    ]),
  });
  const el = await mount(storage);
  const toggle = barPart(el, ".toggle")[0]!;
  toggle.click();
  await settle(el);
  const remove = barPart(el, ".unpin")[0]!;
  remove.focus();
  remove.click();
  toggle.focus();
  await settle(el);
  expect(barPart(el, ".unpin")).toHaveLength(1);
  expect(bar(el)!.shadowRoot!.activeElement).toBe(toggle);
});

it("does not unpin the next message on a held Enter", async () => {
  const storage = memoryStorage({
    [STORAGE_KEY]: JSON.stringify([
      { id: "m-user", role: "user", text: "a", at: 1 },
      { id: "m-reply", role: "assistant", text: "b", at: 2 },
    ]),
  });
  const el = await mount(storage);
  barPart(el, ".toggle")[0]!.click();
  await settle(el);
  const first = barPart(el, ".unpin")[0]!;
  first.focus();
  first.click();
  await settle(el);
  const next = barPart(el, ".unpin")[0]!;
  expect(deepActiveElement()).toBe(next);
  for (const repeat of [true, false]) {
    const key = new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
    if (next.dispatchEvent(key)) {
      next.click();
    }
    await settle(el);
    expect(barPart(el, ".unpin")).toHaveLength(repeat ? 1 : 0);
  }
});
