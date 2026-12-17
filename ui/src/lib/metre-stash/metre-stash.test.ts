// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMetreStash,
  METRE_STASH_MAX_ITEMS,
  METRE_STASH_STORAGE_PREFIX,
  type ChatPaneLike,
  type MetreStashController,
} from "./metre-stash.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function mountComposerPane(sessionKey = "agent:main:metre-1"): {
  pane: ChatPaneLike;
  combobox: HTMLDivElement;
  textarea: HTMLTextAreaElement;
  draftChanges: string[];
} {
  const pane = document.createElement("openclaw-chat-pane") as ChatPaneLike;
  const chatMain = document.createElement("div");
  chatMain.className = "chat-main";
  const combobox = document.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const textarea = document.createElement("textarea");
  combobox.append(textarea);
  chatMain.append(combobox);
  pane.append(chatMain);
  const draftChanges: string[] = [];
  pane.state = {
    sessionKey,
    chatMessage: "",
    handleChatDraftChange(text: string) {
      draftChanges.push(text);
      if (pane.state) {
        pane.state.chatMessage = text;
      }
    },
    requestUpdate: vi.fn(),
  };
  pane.requestUpdate = vi.fn();
  document.body.append(pane);
  return { pane, combobox, textarea, draftChanges };
}

describe("K6 metre-stash controller", () => {
  let controller: MetreStashController | null = null;
  let previousMode: string | null;

  beforeEach(() => {
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.body.replaceChildren();
  });

  afterEach(() => {
    controller?.dispose();
    controller = null;
    document.body.replaceChildren();
    if (previousMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", previousMode);
    }
  });

  it("mounts the Rest button in Metre mode, stashes, opens menu, restores when empty, and drops", () => {
    const store = makeMemoryStorage();
    const { textarea, draftChanges } = mountComposerPane("s1");
    let idSeq = 0;
    controller = createMetreStash({
      doc: document,
      win: window,
      storage: () => store,
      now: () => 1_700_000_000_000,
      raf: (cb) => cb(),
      createId: () => `id-${++idSeq}`,
    });
    controller.attach();

    const action = document.querySelector<HTMLSpanElement>(".pk-stash__action");
    const countBtn = document.querySelector<HTMLButtonElement>(".pk-stash__count");
    expect(action?.getAttribute("aria-disabled")).toBe("true");
    expect(countBtn?.hidden).toBe(true);

    // Type draft -> enables button and stashes via click
    textarea.value = "  keep me safe  ";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    expect(action?.getAttribute("aria-disabled")).toBe("false");

    const stashBtn = document.querySelector<HTMLButtonElement>(".pk-stash__btn");
    stashBtn?.click();
    expect(textarea.value).toBe("");
    expect(draftChanges).toEqual([""]);
    expect(countBtn?.hidden).toBe(false);
    expect(countBtn?.textContent).toBe("1");

    // Stash a second item
    textarea.value = "second draft";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    expect(controller.stashNow()).toBe(true);
    expect(countBtn?.textContent).toBe("2");

    // Open menu via count button click
    countBtn?.click();
    const menu = document.querySelector<HTMLDivElement>(".pk-stash-menu");
    expect(menu).not.toBeNull();
    expect(menu?.querySelectorAll(".pk-stash-menu__row").length).toBe(2);

    // Non-empty textarea disables take and blocks restore()
    textarea.value = " ";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    const takeButtons = menu?.querySelectorAll<HTMLButtonElement>(".pk-stash-menu__btn--take");
    expect(takeButtons?.[0]?.disabled).toBe(true);
    expect(controller.restore("id-2")).toBe(false);
    expect(textarea.value).toBe(" ");

    // Clearing textarea allows restore; restores exact untrimmed text and closes menu
    textarea.value = "";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    expect(takeButtons?.[0]?.disabled).toBe(false);
    takeButtons?.[0]?.click();
    expect(textarea.value).toBe("second draft");
    expect(document.querySelector(".pk-stash-menu")).toBeNull();
    expect(countBtn?.textContent).toBe("1");

    // Reopen menu and drop the remaining item -> closes menu and hides count
    countBtn?.click();
    const dropBtn = document.querySelector<HTMLButtonElement>(".pk-stash-menu__btn--drop");
    dropBtn?.click();
    expect(document.querySelector(".pk-stash-menu")).toBeNull();
    expect(countBtn?.hidden).toBe(true);
    expect(store.getItem(`${METRE_STASH_STORAGE_PREFIX}s1`)).toBeNull();
  });

  it("keeps composer text intact when storage throws on save and enforces the 20-item cap", () => {
    const base = makeMemoryStorage();
    let failWrites = true;
    const flakyStorage: Storage = {
      get length() {
        return base.length;
      },
      clear: () => base.clear(),
      getItem: (key) => base.getItem(key),
      key: (index) => base.key(index),
      removeItem: (key) => base.removeItem(key),
      setItem: (key, value) => {
        if (failWrites) {
          throw new Error("QuotaExceededError");
        }
        base.setItem(key, value);
      },
    };
    const { textarea } = mountComposerPane("s-cap");
    controller = createMetreStash({
      doc: document,
      win: window,
      storage: () => flakyStorage,
      raf: (cb) => cb(),
    });
    controller.attach();

    textarea.value = "unsaved draft";
    expect(controller.stashNow()).toBe(false);
    expect(textarea.value).toBe("unsaved draft");
    expect(document.querySelector(".pk-stash__notice")?.textContent).toContain("暂存不可用");

    // A separate session at the 20-item cap reports full and blocks further stashes
    failWrites = false;
    const fullList = Array.from({ length: METRE_STASH_MAX_ITEMS }, (_, idx) => ({
      id: `item-${idx}`,
      text: `draft ${idx}`,
      at: 1_700_000_000_000,
    }));
    base.setItem(`${METRE_STASH_STORAGE_PREFIX}s-full`, JSON.stringify(fullList));
    const pane = document.querySelector("openclaw-chat-pane") as ChatPaneLike;
    if (pane.state) {
      pane.state.sessionKey = "s-full";
    }
    controller.paint();
    expect(document.querySelector(".pk-stash__action")?.getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector(".pk-stash__notice")?.textContent).toContain("暂存已满");
    expect(controller.stashNow()).toBe(false);
    expect(textarea.value).toBe("unsaved draft");
  });

  it("removes controls outside Metre mode and closes menu on Escape or outside click", () => {
    const store = makeMemoryStorage();
    const { textarea } = mountComposerPane("s-mode");
    controller = createMetreStash({
      doc: document,
      win: window,
      storage: () => store,
      raf: (cb) => cb(),
    });
    controller.attach();

    textarea.value = "hello";
    expect(controller.stashNow()).toBe(true);
    document.querySelector<HTMLButtonElement>(".pk-stash__count")?.click();
    expect(document.querySelector(".pk-stash-menu")).not.toBeNull();

    // Escape closes menu
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".pk-stash-menu")).toBeNull();

    // Outside click closes menu
    document.querySelector<HTMLButtonElement>(".pk-stash__count")?.click();
    expect(document.querySelector(".pk-stash-menu")).not.toBeNull();
    document.body.click();
    expect(document.querySelector(".pk-stash-menu")).toBeNull();

    // Switching out of Metre removes .pk-stash
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(document.querySelector(".pk-stash")).toBeNull();
  });
});
