import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "lit";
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
  mountPartyEntry,
  mountRoundtableEntry,
} from "../../lib/entry-routes/index.ts";
import {
  renderSessionWorkspaceRail,
  type SessionWorkspaceProps,
} from "./components/chat-session-workspace.ts";
import {
  PARTY_ENTRY_ASSET,
  PARTY_ENTRY_STYLE_ID,
  ROUNDTABLE_ENTRY_ASSET,
  ROUNDTABLE_ENTRY_STYLE_ID,
  bindWorkspaceRailEntriesModeSync,
  scheduleWorkspaceRailEntriesSync,
  syncWorkspaceRailEntries,
  workspaceRailAssetPath,
} from "./workspace-rail-entries.ts";

const noop = () => {};

function workspaceProps(collapsed: boolean): SessionWorkspaceProps {
  return {
    collapsed,
    sessionKey: "agent:main:main",
    list: null,
    loading: false,
    error: null,
    activeId: null,
    onToggleCollapsed: noop,
    onRefresh: noop,
    onBrowsePath: noop,
    onCopyPath: noop,
    onOpenFile: noop,
    onSearch: noop,
    onOpenArtifact: noop,
  };
}

function addRail(): HTMLElement {
  const rail = document.createElement("aside");
  rail.className = "chat-workspace-rail chat-workspace-rail--collapsed";
  document.body.append(rail);
  return rail;
}

const flush = () => Promise.resolve();

const unbinders: Array<() => void> = [];

function bindModeSync(): () => void {
  const unbind = bindWorkspaceRailEntriesModeSync();
  unbinders.push(unbind);
  return unbind;
}

function switchMode(mode: "metre" | "chat"): void {
  // Same order as the mode switcher: attribute first, then the window event.
  if (mode === "metre") {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
  window.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode } }));
}

const TOAST_KEY = "__laolaoToast";

afterEach(() => {
  for (const unbind of unbinders.splice(0)) {
    unbind();
  }
  document.body.innerHTML = "";
  document.getElementById(ROUNDTABLE_ENTRY_STYLE_ID)?.remove();
  document.getElementById(PARTY_ENTRY_STYLE_ID)?.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
  delete (window as unknown as Record<string, unknown>)[TOAST_KEY];
});

describe("party entry wiring", () => {
  it("mounts 派对空间 as a dev-gated button with avatar and toast click behavior", () => {
    const rail = addRail();
    const toast = vi.fn();
    (window as unknown as Record<string, unknown>)[TOAST_KEY] = toast;

    syncWorkspaceRailEntries();

    const button = document.getElementById(PARTY_ENTRY_ID) as HTMLButtonElement;
    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.parentElement).toBe(rail);
    expect(button.getAttribute("href")).toBeNull();
    expect(button.getAttribute("aria-label")).toBeNull();
    expect(button.title).toBe(PARTY_ENTRY_TITLE);
    expect(button.querySelector("span")?.textContent).toBe(PARTY_ENTRY_LABEL_TEXT);
    expect(button.querySelector("img")?.getAttribute("src")).toBe("/laolao-party-avatar-v1.png");
    expect(workspaceRailAssetPath(PARTY_ENTRY_ASSET, "/openclaw/chat")).toBe(
      "/openclaw/laolao-party-avatar-v1.png",
    );
    button.click();
    expect(toast).toHaveBeenCalledExactlyOnceWith(PARTY_ENTRY_DEV_TOAST);
  });

  it("keeps the legacy load order: 派对空间 then 灵感圆桌 at the end of the rail", () => {
    const rail = addRail();
    rail.append(document.createElement("button"));

    syncWorkspaceRailEntries();
    syncWorkspaceRailEntries();

    const ids = [...rail.children].map((node) => node.id);
    expect(ids.slice(-2)).toEqual([PARTY_ENTRY_ID, ROUNDTABLE_ENTRY_ID]);
    expect(document.querySelectorAll(`#${PARTY_ENTRY_STYLE_ID}`)).toHaveLength(1);
    expect(document.getElementById(PARTY_ENTRY_STYLE_ID)?.textContent).toContain(
      `#${PARTY_ENTRY_ID}`,
    );
  });

  it("removes the party link without a rail and skips it in Metre", () => {
    const rail = addRail();
    syncWorkspaceRailEntries();
    document.body.append(document.getElementById(PARTY_ENTRY_ID) as HTMLElement);
    rail.remove();
    syncWorkspaceRailEntries();
    expect(document.getElementById(PARTY_ENTRY_ID)).toBeNull();

    document.documentElement.setAttribute("data-laolao-mode", "metre");
    addRail();
    syncWorkspaceRailEntries();
    expect(document.getElementById(PARTY_ENTRY_ID)).toBeNull();
  });
});

describe("legacy workspace rail rank", () => {
  const addButton = (rail: HTMLElement, id: string): HTMLButtonElement => {
    const button = document.createElement("button");
    button.id = id;
    rail.append(button);
    return button;
  };
  const ids = (rail: HTMLElement): string[] => [...rail.children].map((node) => node.id);
  const earlier = [
    "pinkie-night-rail-entry",
    "pinkie-laser-rail-entry",
    "laolao-browser-workspace-entry",
  ];
  const power = "pinkie-power-entry";
  const tail = "custom-rail-button";

  it.each(["party first", "roundtable first"])(
    "preserves the legacy ranked order with existing rail entries (%s)",
    (mountOrder) => {
      const rail = addRail();
      for (const id of [...earlier, power, tail]) {
        addButton(rail, id);
      }
      const mounts =
        mountOrder === "party first"
          ? [mountPartyEntry, mountRoundtableEntry]
          : [mountRoundtableEntry, mountPartyEntry];
      mounts.forEach((mount) => mount(rail, "avatar.png"));

      expect(ids(rail)).toEqual([...earlier, PARTY_ENTRY_ID, ROUNDTABLE_ENTRY_ID, power, tail]);
      const party = document.getElementById(PARTY_ENTRY_ID);
      const roundtable = document.getElementById(ROUNDTABLE_ENTRY_ID);
      // Repeated sync does not replace or move an already mounted button.
      syncWorkspaceRailEntries();
      expect(ids(rail)).toEqual([...earlier, PARTY_ENTRY_ID, ROUNDTABLE_ENTRY_ID, power, tail]);
      expect(document.getElementById(PARTY_ENTRY_ID)).toBe(party);
      expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBe(roundtable);
    },
  );

  it("appends after unknown rail controls if no known later-ranked entry exists", () => {
    const rail = addRail();
    addButton(rail, "leading-control");
    addButton(rail, earlier[2]);
    addButton(rail, tail);
    mountRoundtableEntry(rail, "table.png");
    mountPartyEntry(rail, "party.png");
    expect(ids(rail)).toEqual([
      "leading-control",
      earlier[2],
      tail,
      PARTY_ENTRY_ID,
      ROUNDTABLE_ENTRY_ID,
    ]);
  });

  it("uses rank again on the return from Metre, without replacing other rail controls", () => {
    const rail = addRail();
    const browser = addButton(rail, earlier[2]);
    const powerButton = addButton(rail, power);
    syncWorkspaceRailEntries();
    expect(ids(rail)).toEqual([earlier[2], PARTY_ENTRY_ID, ROUNDTABLE_ENTRY_ID, power]);

    document.documentElement.setAttribute("data-laolao-mode", "metre");
    syncWorkspaceRailEntries();
    expect(ids(rail)).toEqual([earlier[2], power]);
    document.documentElement.removeAttribute("data-laolao-mode");
    syncWorkspaceRailEntries();
    expect(ids(rail)).toEqual([earlier[2], PARTY_ENTRY_ID, ROUNDTABLE_ENTRY_ID, power]);
    expect(document.getElementById(earlier[2])).toBe(browser);
    expect(document.getElementById(power)).toBe(powerButton);
  });
});

describe("workspaceRailAssetPath", () => {
  it("resolves root assets without a base path", () => {
    expect(workspaceRailAssetPath(ROUNDTABLE_ENTRY_ASSET, "/chat")).toBe(
      "/laolao-roundtable-entry-v2-clean.png",
    );
  });

  it("keeps the control-ui base path on nested routes", () => {
    expect(workspaceRailAssetPath(ROUNDTABLE_ENTRY_ASSET, "/openclaw/chat")).toBe(
      "/openclaw/laolao-roundtable-entry-v2-clean.png",
    );
  });
});

describe("syncWorkspaceRailEntries", () => {
  it("mounts the roundtable button as the last child of the rail, without href", () => {
    const rail = addRail();
    rail.append(document.createElement("button"));
    const toast = vi.fn();
    (window as unknown as Record<string, unknown>)[TOAST_KEY] = toast;

    syncWorkspaceRailEntries();

    const button = document.getElementById(ROUNDTABLE_ENTRY_ID) as HTMLButtonElement;
    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.parentElement).toBe(rail);
    expect(rail.lastElementChild).toBe(button);
    expect(button.getAttribute("href")).toBeNull();
    expect(button.getAttribute("aria-label")).toBeNull();
    expect(button.title).toBe(ROUNDTABLE_ENTRY_TITLE);
    expect(button.querySelector("span")?.textContent).toBe(ROUNDTABLE_ENTRY_LABEL_TEXT);
    expect(button.querySelector("img")?.getAttribute("src")).toBe(
      "/laolao-roundtable-entry-v2-clean.png",
    );
    button.click();
    expect(toast).toHaveBeenCalledExactlyOnceWith(ROUNDTABLE_ENTRY_DEV_TOAST);
  });

  it("injects the entry style once and reuses the mounted link", () => {
    addRail();
    syncWorkspaceRailEntries();
    const first = document.getElementById(ROUNDTABLE_ENTRY_ID);
    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBe(first);
    expect(document.querySelectorAll(`#${ROUNDTABLE_ENTRY_STYLE_ID}`)).toHaveLength(1);
    expect(document.getElementById(ROUNDTABLE_ENTRY_STYLE_ID)?.textContent).toContain(
      `#${ROUNDTABLE_ENTRY_ID}`,
    );
  });

  it("follows the first rail on the page", () => {
    const later = addRail();
    syncWorkspaceRailEntries();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)?.parentElement).toBe(later);

    const first = addRail();
    document.body.prepend(first);
    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)?.parentElement).toBe(first);
    expect(document.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);
  });

  it("removes a leftover link when no rail is rendered", () => {
    const rail = addRail();
    syncWorkspaceRailEntries();
    const link = document.getElementById(ROUNDTABLE_ENTRY_ID);
    expect(link).not.toBeNull();
    document.body.append(link as HTMLElement);
    rail.remove();

    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
  });

  it("does not mount in Metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    addRail();

    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
    expect(document.getElementById(ROUNDTABLE_ENTRY_STYLE_ID)).toBeNull();
  });

  it("detaches links mounted before Metre and mounts fresh nodes on return", () => {
    const rail = addRail();
    syncWorkspaceRailEntries();
    const party = document.getElementById(PARTY_ENTRY_ID);
    const roundtable = document.getElementById(ROUNDTABLE_ENTRY_ID);
    expect(party?.isConnected).toBe(true);
    expect(roundtable?.isConnected).toBe(true);

    document.documentElement.setAttribute("data-laolao-mode", "metre");
    syncWorkspaceRailEntries();

    expect(document.getElementById(PARTY_ENTRY_ID)).toBeNull();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
    expect(party?.isConnected).toBe(false);
    expect(roundtable?.isConnected).toBe(false);
    expect(rail.querySelector(`#${PARTY_ENTRY_ID}`)).toBeNull();
    expect(rail.querySelector(`#${ROUNDTABLE_ENTRY_ID}`)).toBeNull();

    document.documentElement.removeAttribute("data-laolao-mode");
    syncWorkspaceRailEntries();

    const next = document.getElementById(PARTY_ENTRY_ID);
    expect(next).not.toBeNull();
    expect(next).not.toBe(party);
    expect(next?.parentElement).toBe(rail);
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).not.toBe(roundtable);
  });
});

describe("renderSessionWorkspaceRail roundtable wiring", () => {
  it("mounts the link after the rail renders and keeps it across collapse/expand", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    render(renderSessionWorkspaceRail(workspaceProps(true)), host);
    await flush();
    const collapsed = host.querySelector(".chat-workspace-rail--collapsed");
    expect(collapsed?.lastElementChild?.id).toBe(ROUNDTABLE_ENTRY_ID);

    render(renderSessionWorkspaceRail(workspaceProps(false)), host);
    await flush();
    const expanded = host.querySelector(
      ".chat-workspace-rail:not(.chat-workspace-rail--collapsed)",
    );
    expect(expanded).not.toBeNull();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)?.parentElement).toBe(expanded);
    expect(document.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);

    render(renderSessionWorkspaceRail(workspaceProps(false)), host);
    await flush();
    expect(expanded?.lastElementChild?.id).toBe(ROUNDTABLE_ENTRY_ID);
  });

  it("drops the link together with the rail", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    render(renderSessionWorkspaceRail(workspaceProps(true)), host);
    await flush();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).not.toBeNull();

    render(renderSessionWorkspaceRail(undefined), host);
    await flush();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
  });
});

describe("modechange lifecycle on a fixed rail", () => {
  it("detaches both old links into Metre and mounts two fresh nodes in order on the way back, without a manual sync", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(renderSessionWorkspaceRail(workspaceProps(true)), host);
    await flush();
    const rail = host.querySelector(".chat-workspace-rail") as HTMLElement;
    const party = document.getElementById(PARTY_ENTRY_ID) as HTMLElement;
    const roundtable = document.getElementById(ROUNDTABLE_ENTRY_ID) as HTMLElement;
    expect(party.parentElement).toBe(rail);
    expect(roundtable.parentElement).toBe(rail);

    // From here on the rail is never re-rendered and sync is never called by
    // hand: only the real window listener installed by the pane lifecycle.
    bindModeSync();

    switchMode("metre");
    await flush();

    expect(party.isConnected).toBe(false);
    expect(roundtable.isConnected).toBe(false);
    expect(document.getElementById(PARTY_ENTRY_ID)).toBeNull();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
    expect(rail.querySelector(`#${PARTY_ENTRY_ID}`)).toBeNull();
    expect(rail.querySelector(`#${ROUNDTABLE_ENTRY_ID}`)).toBeNull();

    switchMode("chat");
    await flush();

    const nextParty = document.getElementById(PARTY_ENTRY_ID) as HTMLElement;
    const nextRoundtable = document.getElementById(ROUNDTABLE_ENTRY_ID) as HTMLElement;
    expect(nextParty).not.toBeNull();
    expect(nextRoundtable).not.toBeNull();
    expect(nextParty).not.toBe(party);
    expect(nextRoundtable).not.toBe(roundtable);
    expect(nextParty.parentElement).toBe(rail);
    expect(nextRoundtable.parentElement).toBe(rail);
    expect(document.querySelectorAll(`#${PARTY_ENTRY_ID}`)).toHaveLength(1);
    expect(document.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);
    expect(nextParty.querySelector("span")?.textContent).toBe(PARTY_ENTRY_LABEL_TEXT);
    expect(nextRoundtable.querySelector("span")?.textContent).toBe(ROUNDTABLE_ENTRY_LABEL_TEXT);
    expect(nextRoundtable.tagName).toBe("BUTTON");
    expect(nextRoundtable.getAttribute("href")).toBeNull();
    expect([...rail.children].map((node) => node.id).slice(-2)).toEqual([
      PARTY_ENTRY_ID,
      ROUNDTABLE_ENTRY_ID,
    ]);
  });

  it("does not coalesce away a Metre detach when another mode is presented in the same turn", async () => {
    const rail = addRail();
    syncWorkspaceRailEntries();
    const oldParty = document.getElementById(PARTY_ENTRY_ID)!;
    const oldRoundtable = document.getElementById(ROUNDTABLE_ENTRY_ID)!;
    bindModeSync();

    switchMode("metre");
    expect(oldParty.isConnected).toBe(false);
    expect(oldRoundtable.isConnected).toBe(false);
    switchMode("chat");
    await flush();

    expect(rail.querySelectorAll(`#${PARTY_ENTRY_ID}`)).toHaveLength(1);
    expect(rail.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);
    expect(document.getElementById(PARTY_ENTRY_ID)).not.toBe(oldParty);
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).not.toBe(oldRoundtable);
  });

  it("keeps the rail detached after a stale mode-presentation repaint and ref sync", async () => {
    const rail = addRail();
    syncWorkspaceRailEntries();
    const first = bindModeSync();
    bindModeSync();
    const party = document.getElementById(PARTY_ENTRY_ID)!;
    const roundtable = document.getElementById(ROUNDTABLE_ENTRY_ID)!;

    // The explicit mode event is the ownership boundary. The legacy switcher
    // can repaint the old session's mode attribute in a later animation frame
    // without emitting a new mode event. A Lit rail ref then schedules sync.
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(party.isConnected).toBe(false);
    expect(roundtable.isConnected).toBe(false);
    first(); // another pane still owns the mode listener
    document.documentElement.setAttribute("data-laolao-mode", "learning");
    scheduleWorkspaceRailEntriesSync();
    await flush();
    expect(document.getElementById(PARTY_ENTRY_ID)).toBeNull();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();

    // Returning is confirmed by the actual mode event, not a stale repaint.
    window.dispatchEvent(new Event("laolao:modechange"));
    await flush();
    expect(rail.querySelectorAll(`#${PARTY_ENTRY_ID}`)).toHaveLength(1);
    expect(rail.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);
    expect(document.getElementById(PARTY_ENTRY_ID)).not.toBe(party);
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).not.toBe(roundtable);
  });

  it("stops following mode switches after the pane unbinds", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(renderSessionWorkspaceRail(workspaceProps(true)), host);
    await flush();
    const party = document.getElementById(PARTY_ENTRY_ID) as HTMLElement;
    const roundtable = document.getElementById(ROUNDTABLE_ENTRY_ID) as HTMLElement;

    const unbind = bindModeSync();
    unbind();

    switchMode("metre");
    await flush();

    expect(party.isConnected).toBe(true);
    expect(roundtable.isConnected).toBe(true);
  });
});

describe("chat pane wiring", () => {
  it("binds the mode sync from the pane lifecycle and unbinds it on cleanup", () => {
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "chat-pane.ts"),
      "utf8",
    );
    expect(source).toContain(
      'import { bindWorkspaceRailEntriesModeSync } from "./workspace-rail-entries.ts";',
    );
    expect(source).toContain("bindWorkspaceRailEntriesModeSync()");
    expect(source).toContain("unbindRailEntriesModeSync()");
  });
});
