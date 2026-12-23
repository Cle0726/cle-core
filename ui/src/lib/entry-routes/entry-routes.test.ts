import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PARTY_ENTRY_DEV_TOAST,
  PARTY_ENTRY_ID,
  PARTY_ENTRY_LABEL_TEXT,
  PARTY_ENTRY_TITLE,
  ROUNDTABLE_ENTRY_DEV_TOAST,
  ROUNDTABLE_ENTRY_ID,
  ROUNDTABLE_ENTRY_LABEL_TEXT,
  ROUNDTABLE_ENTRY_TITLE,
  createPartyEntryStyleText,
  createRoundtableEntryStyleText,
  mountPartyEntry,
  mountRoundtableEntry,
} from "./index.ts";

const TOAST_KEY = "__laolaoToast";

interface TestEntryWindow extends Window {
  [TOAST_KEY]?: (message: string) => void;
  webkit?: {
    messageHandlers?: {
      laolaoParty?: { postMessage: (message: unknown) => void };
      laolaoRoundtable?: { postMessage: (message: unknown) => void };
    };
  };
}

function clearWindowStubs(): void {
  const win = window as TestEntryWindow;
  delete win.webkit;
  delete win[TOAST_KEY];
}

afterEach(() => {
  document.body.innerHTML = "";
  clearWindowStubs();
});

describe("mountPartyEntry", () => {
  it("appends a dev-gated party entry button into the given rail without href or aria-label", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const button = mountPartyEntry(rail, "party-avatar.png");

    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.id).toBe(PARTY_ENTRY_ID);
    expect(button.getAttribute("href")).toBeNull();
    expect(button.getAttribute("aria-label")).toBeNull();
    expect(button.title).toBe("派对空间（开发中）");
    expect(button.title).toBe(PARTY_ENTRY_TITLE);
    expect(button.parentElement).toBe(rail);

    const img = button.querySelector("img");
    const span = button.querySelector("span");
    expect(img?.getAttribute("src")).toBe("party-avatar.png");
    expect(img?.draggable).toBe(false);
    expect(span?.textContent).toBe(PARTY_ENTRY_LABEL_TEXT);
  });

  it("is idempotent when the button is already mounted in the rail", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const first = mountPartyEntry(rail, "party-avatar.png");
    const second = mountPartyEntry(rail, "party-avatar.png");

    expect(second).toBe(first);
    expect(rail.querySelectorAll(`#${PARTY_ENTRY_ID}`)).toHaveLength(1);
  });

  it("re-mounts into a new rail when the button previously lived elsewhere", () => {
    const oldRail = document.createElement("div");
    const newRail = document.createElement("div");
    document.body.append(oldRail, newRail);

    mountPartyEntry(oldRail, "party-avatar.png");
    const button = mountPartyEntry(newRail, "party-avatar.png");

    expect(button.parentElement).toBe(newRail);
    expect(oldRail.childElementCount).toBe(0);
  });

  it("toasts the in-development message on click without posting to webkit or navigating", () => {
    const rail = document.createElement("div");
    document.body.append(rail);
    const toast = vi.fn();
    const postMessage = vi.fn();
    const win = window as TestEntryWindow;
    win[TOAST_KEY] = toast;
    win.webkit = {
      messageHandlers: { laolaoParty: { postMessage } },
    };

    const button = mountPartyEntry(rail, "party-avatar.png");
    button.click();

    expect(toast).toHaveBeenCalledExactlyOnceWith(PARTY_ENTRY_DEV_TOAST);
    expect(toast).toHaveBeenCalledWith("这个模式还在开发中，碧琪先陪你在这里聊吧。");
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("does not throw when clicking without __laolaoToast", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const button = mountPartyEntry(rail, "party-avatar.png");
    expect(() => button.click()).not.toThrow();
  });
});

describe("createPartyEntryStyleText", () => {
  it("scopes styles to the party entry id", () => {
    const styleText = createPartyEntryStyleText();
    expect(styleText).toContain(`#${PARTY_ENTRY_ID}`);
  });
});

describe("mountRoundtableEntry", () => {
  it("appends a dev-gated roundtable entry button into the given rail without href or aria-label", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const button = mountRoundtableEntry(rail, "roundtable.png");

    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.id).toBe(ROUNDTABLE_ENTRY_ID);
    expect(button.getAttribute("href")).toBeNull();
    expect(button.getAttribute("aria-label")).toBeNull();
    expect(button.title).toBe("灵感圆桌（开发中）");
    expect(button.title).toBe(ROUNDTABLE_ENTRY_TITLE);

    const span = button.querySelector("span");
    expect(span?.textContent).toBe(ROUNDTABLE_ENTRY_LABEL_TEXT);
  });

  it("is idempotent when the button is already mounted in the rail", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const first = mountRoundtableEntry(rail, "roundtable.png");
    const second = mountRoundtableEntry(rail, "roundtable.png");

    expect(second).toBe(first);
    expect(rail.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);
  });

  it("toasts the in-development message on click without posting to webkit or navigating", () => {
    const rail = document.createElement("div");
    document.body.append(rail);
    const toast = vi.fn();
    const postMessage = vi.fn();
    const win = window as TestEntryWindow;
    win[TOAST_KEY] = toast;
    win.webkit = {
      messageHandlers: { laolaoRoundtable: { postMessage } },
    };

    const button = mountRoundtableEntry(rail, "roundtable.png");
    button.click();

    expect(toast).toHaveBeenCalledExactlyOnceWith(ROUNDTABLE_ENTRY_DEV_TOAST);
    expect(toast).toHaveBeenCalledWith("这个模式还在开发中，碧琪先陪你在这里聊吧。");
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("does not throw when clicking without __laolaoToast", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const button = mountRoundtableEntry(rail, "roundtable.png");
    expect(() => button.click()).not.toThrow();
  });
});

describe("createRoundtableEntryStyleText", () => {
  it("scopes styles to the roundtable entry id", () => {
    const styleText = createRoundtableEntryStyleText();
    expect(styleText).toContain(`#${ROUNDTABLE_ENTRY_ID}`);
  });
});
