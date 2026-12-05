import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PARTY_ENTRY_ARIA_LABEL,
  PARTY_ENTRY_HREF,
  PARTY_ENTRY_ID,
  PARTY_ENTRY_LABEL_TEXT,
  PARTY_ENTRY_TITLE,
  ROUNDTABLE_ENTRY_ARIA_LABEL,
  ROUNDTABLE_ENTRY_HREF,
  ROUNDTABLE_ENTRY_ID,
  ROUNDTABLE_ENTRY_LABEL_TEXT,
  ROUNDTABLE_ENTRY_TITLE,
  createPartyEntryStyleText,
  createRoundtableEntryStyleText,
  mountPartyEntry,
  mountRoundtableEntry,
} from "./index.ts";

interface TestNativeMessageHandlerWindow extends Window {
  webkit?: {
    messageHandlers?: {
      laolaoParty?: { postMessage: (message: unknown) => void };
      laolaoRoundtable?: { postMessage: (message: unknown) => void };
    };
  };
}

function clearNativeMessageHandlers(): void {
  delete (window as TestNativeMessageHandlerWindow).webkit;
}

afterEach(() => {
  document.body.innerHTML = "";
  clearNativeMessageHandlers();
});

describe("mountPartyEntry", () => {
  it("appends a party entry link into the given rail", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const link = mountPartyEntry(rail, "party-avatar.png");

    expect(link.id).toBe(PARTY_ENTRY_ID);
    expect(link.href).toBe(PARTY_ENTRY_HREF);
    expect(link.title).toBe(PARTY_ENTRY_TITLE);
    expect(link.getAttribute("aria-label")).toBe(PARTY_ENTRY_ARIA_LABEL);
    expect(link.parentElement).toBe(rail);

    const img = link.querySelector("img");
    const span = link.querySelector("span");
    expect(img?.getAttribute("src")).toBe("party-avatar.png");
    expect(img?.draggable).toBe(false);
    expect(span?.textContent).toBe(PARTY_ENTRY_LABEL_TEXT);
  });

  it("is idempotent when the link is already mounted in the rail", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const first = mountPartyEntry(rail, "party-avatar.png");
    const second = mountPartyEntry(rail, "party-avatar.png");

    expect(second).toBe(first);
    expect(rail.querySelectorAll(`#${PARTY_ENTRY_ID}`)).toHaveLength(1);
  });

  it("re-mounts into a new rail when the link previously lived elsewhere", () => {
    const oldRail = document.createElement("div");
    const newRail = document.createElement("div");
    document.body.append(oldRail, newRail);

    mountPartyEntry(oldRail, "party-avatar.png");
    const link = mountPartyEntry(newRail, "party-avatar.png");

    expect(link.parentElement).toBe(newRail);
    expect(oldRail.childElementCount).toBe(0);
  });

  it("delegates the click to the native party handler when present", () => {
    const rail = document.createElement("div");
    document.body.append(rail);
    const postMessage = vi.fn();
    (window as TestNativeMessageHandlerWindow).webkit = {
      messageHandlers: { laolaoParty: { postMessage } },
    };

    const link = mountPartyEntry(rail, "party-avatar.png");
    const event = new MouseEvent("click", { cancelable: true });
    link.dispatchEvent(event);

    expect(postMessage).toHaveBeenCalledWith({ action: "open" });
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves the default navigation untouched when no native handler is present", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const link = mountPartyEntry(rail, "party-avatar.png");
    const event = new MouseEvent("click", { cancelable: true });
    link.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });
});

describe("createPartyEntryStyleText", () => {
  it("scopes styles to the party entry id", () => {
    const styleText = createPartyEntryStyleText();
    expect(styleText).toContain(`#${PARTY_ENTRY_ID}`);
  });
});

describe("mountRoundtableEntry", () => {
  it("appends a roundtable entry link into the given rail", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const link = mountRoundtableEntry(rail, "roundtable.png");

    expect(link.id).toBe(ROUNDTABLE_ENTRY_ID);
    expect(link.href).toBe(ROUNDTABLE_ENTRY_HREF);
    expect(link.title).toBe(ROUNDTABLE_ENTRY_TITLE);
    expect(link.getAttribute("aria-label")).toBe(ROUNDTABLE_ENTRY_ARIA_LABEL);

    const span = link.querySelector("span");
    expect(span?.textContent).toBe(ROUNDTABLE_ENTRY_LABEL_TEXT);
  });

  it("is idempotent when the link is already mounted in the rail", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const first = mountRoundtableEntry(rail, "roundtable.png");
    const second = mountRoundtableEntry(rail, "roundtable.png");

    expect(second).toBe(first);
    expect(rail.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);
  });

  it("delegates the click to the native roundtable handler when present", () => {
    const rail = document.createElement("div");
    document.body.append(rail);
    const postMessage = vi.fn();
    (window as TestNativeMessageHandlerWindow).webkit = {
      messageHandlers: { laolaoRoundtable: { postMessage } },
    };

    const link = mountRoundtableEntry(rail, "roundtable.png");
    const event = new MouseEvent("click", { cancelable: true });
    link.dispatchEvent(event);

    expect(postMessage).toHaveBeenCalledWith({ action: "open" });
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves the default navigation untouched when no native handler is present", () => {
    const rail = document.createElement("div");
    document.body.append(rail);

    const link = mountRoundtableEntry(rail, "roundtable.png");
    const event = new MouseEvent("click", { cancelable: true });
    link.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });
});

describe("createRoundtableEntryStyleText", () => {
  it("scopes styles to the roundtable entry id", () => {
    const styleText = createRoundtableEntryStyleText();
    expect(styleText).toContain(`#${ROUNDTABLE_ENTRY_ID}`);
  });
});
