/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import "../metre-app.js";
import "./metre-draft-stash.ts";
import {
  DRAFT_STASH_CHANGE_EVENT,
  STASH_FULL_TEXT,
  STASH_UNAVAILABLE_TEXT,
  type DraftStashChangeDetail,
  type MetreDraftStash,
} from "./metre-draft-stash.ts";
import { DRAFT_STASH_STORAGE_PREFIX, MAX_DRAFT_STASH, type DraftStashStorage } from "./draft-stash.ts";

const SESSION = "agent:metre:s1";
const KEY = `${DRAFT_STASH_STORAGE_PREFIX}${SESSION}`;
const NOW = 1_700_000_000_000;

function memoryStorage(initial: Record<string, string> = {}): DraftStashStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

interface Mounted {
  el: MetreDraftStash;
  changes: string[];
}

async function mount(storage: DraftStashStorage | null, draft = "", sessionKey = SESSION): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-draft-stash
      .draft=${draft}
      .sessionKey=${sessionKey}
      .storage=${storage}
      .now=${() => NOW}
    ></metre-draft-stash>`,
    container,
  );
  const el = container.querySelector("metre-draft-stash") as MetreDraftStash;
  const changes: string[] = [];
  el.addEventListener(DRAFT_STASH_CHANGE_EVENT, (event) => {
    const value = (event as CustomEvent<DraftStashChangeDetail>).detail.value;
    changes.push(value);
    el.draft = value; // the host writes the draft back
  });
  await el.updateComplete;
  return { el, changes };
}

const q = <T extends Element = HTMLElement>(el: MetreDraftStash, sel: string): T | null =>
  el.shadowRoot!.querySelector<T>(sel);
const qa = (el: MetreDraftStash, sel: string): HTMLElement[] => [...el.shadowRoot!.querySelectorAll<HTMLElement>(sel)];

async function click(el: MetreDraftStash, sel: string, index = 0): Promise<void> {
  qa(el, sel)[index]!.click();
  await el.updateComplete;
  await el.updateComplete;
}

async function openStashInComposer() {
  const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "kept", text: "sample", at: NOW }]) });
  const app = document.createElement("metre-app");
  app.model = {
    ...app.model,
    connection: "connected",
    selectedKey: SESSION,
    sessions: [{ key: SESSION, label: "Fixture" }],
  };
  document.body.append(app);
  await app.updateComplete;
  const composer = app.shadowRoot!.querySelector("metre-composer-bar")!;
  const stash = composer.querySelector("metre-draft-stash")!;
  stash.storage = storage;
  await composer.updateComplete;
  await stash.updateComplete;
  const input = composer.shadowRoot!.querySelector("textarea")!;
  expect(input.disabled).toBe(false);
  const badge = q<HTMLButtonElement>(stash, ".count")!;
  expect(badge.hidden).toBe(false);
  await click(stash, ".count");
  const menuAction = q<HTMLButtonElement>(stash, ".take")!;
  expect(deepActiveElement(document)).toBe(menuAction);
  return { app, composer, stash, input, badge, menuAction, storage };
}

function escapeKey(isComposing: boolean, keyCode: number): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    isComposing,
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  Object.defineProperty(event, "keyCode", { value: keyCode });
  return event;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("<metre-draft-stash>", () => {
  it("renders nothing without a session", async () => {
    const { el } = await mount(memoryStorage(), "hi", "");
    expect(el.hidden).toBe(true);
    expect(q(el, ".rest")).toBeNull();
  });

  it("shows Rest aria-disabled while the draft is blank and hides the count", async () => {
    const { el, changes } = await mount(memoryStorage(), "   ");
    expect(q(el, ".rest")?.textContent).toBe("Rest");
    expect(q(el, ".rest")?.getAttribute("aria-label")).toBe("暂存：把输入框里写的先收起来");
    expect(q(el, ".action")?.getAttribute("aria-disabled")).toBe("true");
    expect(q<HTMLButtonElement>(el, ".count")?.hidden).toBe(true);
    await click(el, ".rest");
    expect(changes).toEqual([]);
  });

  it("stashes the draft, clears the composer and shows the count", async () => {
    const storage = memoryStorage();
    const { el, changes } = await mount(storage, "写到一半的话");
    expect(q(el, ".action")?.getAttribute("aria-disabled")).toBe("false");
    await click(el, ".rest");
    expect(changes).toEqual([""]);
    const stored = JSON.parse(storage.data.get(KEY)!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ text: "写到一半的话", at: NOW });
    const count = q<HTMLButtonElement>(el, ".count")!;
    expect(count.hidden).toBe(false);
    expect(count.textContent).toBe("1");
    expect(count.getAttribute("aria-label")).toBe("查看暂存的 1 条草稿");
    expect(count.getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("opens the dialog listing each stash; 取回 only when the composer is empty", async () => {
    const storage = memoryStorage({
      [KEY]: JSON.stringify([
        { id: "a", text: "第一条草稿", at: NOW - 5 * 60_000 },
        { id: "b", text: "第二条", at: NOW - 10_000 },
      ]),
    });
    const { el } = await mount(storage, "正在写");
    await click(el, ".count");
    const dialog = q(el, ".menu")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-label")).toBe("暂存的草稿");
    expect(q(el, ".menu-head")?.textContent?.trim()).toBe("暂存 2 · 输入框为空时可取回");
    expect(qa(el, ".menu-text").map((n) => n.textContent)).toEqual(["第一条草稿", "第二条"]);
    expect(qa(el, ".menu-when").map((n) => n.textContent)).toEqual(["5 分钟前", "刚才"]);
    expect(q(el, ".count")?.getAttribute("aria-expanded")).toBe("true");
    expect(qa(el, ".take").every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    // 取回 is disabled while the composer has text, so focus lands on the first enabled button (×).
    expect(el.shadowRoot!.activeElement).toBe(qa(el, ".drop")[0]);
    el.draft = "";
    await el.updateComplete;
    expect(qa(el, ".take").some((b) => (b as HTMLButtonElement).disabled)).toBe(false);
  });

  it("restores into an empty composer, removes it from the stash and closes", async () => {
    const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "a", text: "回来吧", at: NOW }]) });
    const { el, changes } = await mount(storage, "");
    await click(el, ".count");
    expect(q(el, ".take")?.getAttribute("aria-label")).toBe("取回到输入框：回来吧");
    await click(el, ".take");
    expect(changes).toEqual(["回来吧"]);
    expect(storage.data.has(KEY)).toBe(false);
    expect(q(el, ".menu")).toBeNull();
    expect(q<HTMLButtonElement>(el, ".count")?.hidden).toBe(true);
  });

  it("deletes one stash and keeps the dialog open while others remain", async () => {
    const storage = memoryStorage({
      [KEY]: JSON.stringify([
        { id: "a", text: "x", at: NOW },
        { id: "b", text: "y", at: NOW },
      ]),
    });
    const { el } = await mount(storage, "");
    await click(el, ".count");
    await click(el, ".drop");
    expect(JSON.parse(storage.data.get(KEY)!).map((x: { id: string }) => x.id)).toEqual(["b"]);
    expect(q(el, ".menu")).not.toBeNull();
    await click(el, ".drop");
    expect(storage.data.has(KEY)).toBe(false);
    expect(q(el, ".menu")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(q(el, ".rest"));
  });

  it("closes on Escape (focus back to the badge) and on an outside click", async () => {
    const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "a", text: "x", at: NOW }]) });
    const { el } = await mount(storage, "");
    await click(el, ".count");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;
    await el.updateComplete;
    expect(q(el, ".menu")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(q(el, ".count"));
    await click(el, ".count");
    document.body.click();
    await el.updateComplete;
    expect(q(el, ".menu")).toBeNull();
  });

  it.each([
    { label: "active composition", composing: true, keyCode: 27 },
    { label: "legacy 229 after composition", composing: false, keyCode: 229 },
  ])("leaves $label Escape with the real composer while the stash is open", async ({
    composing,
    keyCode,
  }) => {
    const { app, composer, stash, input, storage } = await openStashInComposer();
    // jsdom cannot tab. Returning by focus instead of clicking preserves the
    // popup just as reverse keyboard navigation does in the non-modal UI.
    input.focus();
    input.value = "unsubmitted fixture";
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await app.updateComplete;
    await composer.updateComplete;
    await stash.updateComplete;
    expect(deepActiveElement(document)).toBe(input);
    expect(q(stash, ".menu")).not.toBeNull();
    const beforeStorage = [...storage.data];
    const target = vi.fn();
    input.addEventListener("keydown", target, { once: true });

    const event = escapeKey(composing, keyCode);
    input.dispatchEvent(event);
    await stash.updateComplete;
    await app.updateComplete;

    expect({
      open: q(stash, ".menu") !== null,
      focusStayed: deepActiveElement(document) === input,
      focusReturnedToBadge: deepActiveElement(document) === q(stash, ".count"),
      targetReached: target.mock.calls.length,
      defaultPrevented: event.defaultPrevented,
      currentDraft: input.value,
      storage: [...storage.data],
    }).toEqual({
      open: true,
      focusStayed: true,
      focusReturnedToBadge: false,
      targetReached: 1,
      defaultPrevented: false,
      currentDraft: "unsubmitted fixture",
      storage: beforeStorage,
    });
  });

  it("leaves ordinary Escape to the focused slash menu after keyboard focus leaves the non-modal stash", async () => {
    const { app, composer, stash, input, storage } = await openStashInComposer();
    app.model = {
      ...app.model,
      composerLive: {
        sendKey: "enter",
        tempoTier: "off",
        queuedItems: [],
        attachments: composer.attachments,
        quotedReply: composer.quotedReply,
        slashCommands: [{ id: "help", label: "help" }],
      },
    };
    await app.updateComplete;
    await composer.updateComplete;
    input.focus(); // jsdom has no Tab traversal; an outside click would dismiss the non-modal stash.
    input.value = "/he";
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await app.updateComplete;
    await composer.updateComplete;
    await stash.updateComplete;
    const slashMenu = () => composer.shadowRoot!.querySelector("metre-slash-menu-view");
    expect(slashMenu()).not.toBeNull();
    expect(q(stash, ".menu")).not.toBeNull();
    const before = [...storage.data];

    input.dispatchEvent(escapeKey(false, 27));
    await composer.updateComplete;
    await stash.updateComplete;
    expect({
      slashClosed: slashMenu() === null,
      inputFocused: deepActiveElement(document) === input,
      stashOpen: q(stash, ".menu") !== null,
      draft: input.value,
      stored: [...storage.data],
    }).toEqual({
      slashClosed: true,
      inputFocused: true,
      stashOpen: true,
      draft: "/he",
      stored: before,
    });
  });

  it("keeps ordinary Escape on the stash action dismissing and returning focus to its badge", async () => {
    const { stash, badge, menuAction, storage } = await openStashInComposer();
    const beforeStorage = [...storage.data];
    const event = escapeKey(false, 27);
    menuAction.dispatchEvent(event);
    await stash.updateComplete;
    expect(q(stash, ".menu")).toBeNull();
    expect(deepActiveElement(document)).toBe(badge);
    expect(event.defaultPrevented).toBe(true);
    expect([...storage.data]).toEqual(beforeStorage);
  });

  it("keeps the draft when the stash is full", async () => {
    const full = Array.from({ length: MAX_DRAFT_STASH }, (_, i) => ({ id: `i${i}`, text: `t${i}`, at: NOW }));
    const storage = memoryStorage({ [KEY]: JSON.stringify(full) });
    const { el, changes } = await mount(storage, "还想存");
    expect(q(el, ".action")?.getAttribute("aria-disabled")).toBe("true");
    expect(q(el, ".rest")?.getAttribute("title")).toBe(STASH_FULL_TEXT);
    expect(q(el, ".notice")?.textContent).toBe(STASH_FULL_TEXT);
    await click(el, ".rest");
    expect(changes).toEqual([]);
  });

  it("keeps the draft and says so when storage is unusable", async () => {
    const broken: DraftStashStorage = {
      getItem: () => "[]",
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    const { el, changes } = await mount(broken, "别丢");
    await click(el, ".rest");
    expect(changes).toEqual([]);
    expect(q(el, ".notice")?.textContent).toBe(STASH_UNAVAILABLE_TEXT);
    const corrupt = await mount(memoryStorage({ [KEY]: "{bad" }), "x");
    expect(q(corrupt.el, ".action")?.getAttribute("aria-disabled")).toBe("true");
    expect(q(corrupt.el, ".notice")?.textContent).toBe(STASH_UNAVAILABLE_TEXT);
  });

  it("loads each session's own stash and closes the dialog on a session switch", async () => {
    const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "a", text: "x", at: NOW }]) });
    const { el } = await mount(storage, "");
    await click(el, ".count");
    el.sessionKey = "agent:metre:s2";
    await el.updateComplete;
    await el.updateComplete;
    expect(q(el, ".menu")).toBeNull();
    expect(q<HTMLButtonElement>(el, ".count")?.hidden).toBe(true);
  });
});

it.each(["Escape", "outside click"])("dismisses a reattached open stash on %s", async (action) => {
  const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "a", text: "草稿", at: NOW }]) });
  const { el } = await mount(storage, "");
  await click(el, ".count");
  el.remove();
  document.body.append(el);
  await el.updateComplete;
  const take = q<HTMLButtonElement>(el, ".take")!;
  take.focus();
  if (action === "Escape") {
    take.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
  } else {
    document.body.click();
  }
  await el.updateComplete;
  expect(q(el, ".menu")).toBeNull();
});

describe("draft stash ownership", () => {
  const other = "agent:metre:s2";
  const otherKey = DRAFT_STASH_STORAGE_PREFIX + other;
  const original = JSON.stringify([{ id: "same", text: "first", at: NOW }]);
  const separate = JSON.stringify([{ id: "same", text: "second", at: NOW }]);

  it.each([".take", ".drop"])("ignores a stale %s click before the next session renders", async (action) => {
    const storage = memoryStorage({ [KEY]: original, [otherKey]: separate });
    const { el, changes } = await mount(storage);
    await click(el, ".count");
    el.sessionKey = other;
    await click(el, action);
    expect(changes).toEqual([]);
    expect(storage.data.get(otherKey)).toBe(separate);
    expect(storage.data.get(KEY)).toBe(original);
  });

  it("preserves a draft added to the same session during restore", async () => {
    const storage = memoryStorage({ [KEY]: original });
    const { el } = await mount(storage);
    const added = { id: "new", text: "new draft", at: NOW + 1 };
    el.addEventListener(DRAFT_STASH_CHANGE_EVENT, () => {
      storage.setItem(KEY, JSON.stringify([added, ...JSON.parse(original)]));
    });
    expect(el.restore("same")).toBe(true);
    expect(storage.data.get(KEY)).toBe(JSON.stringify([added]));
  });

  it.each([separate, "broken"])("does not overwrite changed storage on restore (%s)", async (updated) => {
    const storage = memoryStorage({ [KEY]: original });
    const { el } = await mount(storage);
    el.addEventListener(DRAFT_STASH_CHANGE_EVENT, () => storage.setItem(KEY, updated));
    expect(el.restore("same")).toBe(false);
    expect(storage.data.get(KEY)).toBe(updated);
  });

  it.each(["session", "storage"])("does not remove a draft after a synchronous %s switch", async (change) => {
    const storage = memoryStorage({ [KEY]: original, [otherKey]: separate });
    const replacement = memoryStorage({ [KEY]: separate });
    const { el } = await mount(storage);
    el.addEventListener(DRAFT_STASH_CHANGE_EVENT, () => {
      if (change === "session") {
        el.sessionKey = other;
      } else {
        el.storage = replacement;
      }
    });
    expect(el.restore("same")).toBe(false);
    expect(storage.data.get(KEY)).toBe(original);
    expect(storage.data.get(otherKey)).toBe(separate);
    expect(replacement.data.get(KEY)).toBe(separate);
  });
});

it("does not let held Enter activate another draft deletion after focus moves", async () => {
  const storage = memoryStorage({
    [KEY]: JSON.stringify(["a", "b"].map((id) => ({ id, text: id, at: NOW }))),
  });
  const { el } = await mount(storage, "busy");
  await click(el, ".count");
  await click(el, ".drop");
  const next = el.shadowRoot!.activeElement!;
  expect(next).toBe(q(el, ".drop"));
  for (const repeat of [true, false]) {
    const key = new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
    next.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(repeat);
  }
  expect(JSON.parse(storage.data.get(KEY)!)).toHaveLength(1);
});
