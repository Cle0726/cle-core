import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installSessionTools,
  SESSION_TOOLS_KEY,
  type SessionToolsBoot,
} from "./session-tools-boot.ts";
import type { SessionToolsTarget } from "./session-tools-kit.ts";

const host = window as unknown as SessionToolsTarget;
const SIDEBAR = "__laolaoSidebar";
const LEGACY_MEMBERS = [
  "isTemp",
  "startTemp",
  "leaveTemp",
  "openExport",
  "runExport",
  "exportHtml",
  "markdownToHtml",
  "openOutline",
  "jumpUser",
  "isLongPaste",
  "pasteAttachment",
  "foldPastes",
  "expandMentions",
  // Added after the injection: restores a sent message's references into the composer.
  "keepMentions",
  "mentionMap",
  "sessionPrefs",
  "paintChips",
  "dispatchSavePending",
  "turnSources",
  "sourcesFromResult",
];

describe("K6 session-tools boot (laolao-session-tools.js)", () => {
  let boot: SessionToolsBoot | null = null;

  afterEach(() => {
    boot?.dispose();
    boot = null;
    delete host[SESSION_TOOLS_KEY];
    delete host[SIDEBAR];
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
  });

  it("publishes window.PinkieSessionTools with the injection's members", () => {
    boot = installSessionTools(host);
    const api = host[SESSION_TOOLS_KEY] as Record<string, unknown>;
    expect(api).toBe(boot?.api);
    expect(Object.keys(api).toSorted()).toEqual(LEGACY_MEMBERS.toSorted());
    for (const name of LEGACY_MEMBERS) {
      expect(typeof api[name]).toBe("function");
    }
    expect(Object.isFrozen(api)).toBe(true);
    const descriptor = Object.getOwnPropertyDescriptor(host, SESSION_TOOLS_KEY);
    expect(descriptor?.writable).toBe(true);
    expect(descriptor?.configurable).toBe(true);
  });

  it("is inert while the injection owns the name", () => {
    const legacy = { isTemp: () => false };
    host[SESSION_TOOLS_KEY] = legacy;
    expect(installSessionTools(host)).toBeNull();
    expect(host[SESSION_TOOLS_KEY]).toBe(legacy);
  });

  it("opens a temp session on Ctrl+Shift+N (⌘ on Mac)", async () => {
    const gwRequest = vi.fn(async () => ({ ok: true, key: "" }));
    host[SIDEBAR] = { gwRequest, mode: "chat" };
    boot = installSessionTools(host);
    const mac = /Mac|iPhone|iPad/i.test(navigator.platform || "");
    const event = new KeyboardEvent("keydown", {
      key: "N",
      shiftKey: true,
      ctrlKey: !mac,
      metaKey: mac,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() =>
      expect(gwRequest).toHaveBeenCalledWith(
        "pinkie.session.temp.create",
        { mode: "main" },
        25_000,
      ),
    );
  });

  it("paints when the app changes the page under <body>", async () => {
    boot = installSessionTools(host);
    const list = document.createElement("div");
    const newSession = document.createElement("a");
    newSession.className = "sidebar-new-session";
    list.append(newSession);
    document.body.append(list);
    await vi.waitFor(() => expect(list.querySelector(".pinkie-temp-entry")).not.toBeNull());
    expect(newSession.nextElementSibling?.className).toBe("pinkie-temp-entry");
  });

  it("dispose restores history and removes the global", () => {
    const pushState = window.history.pushState;
    boot = installSessionTools(host);
    expect(window.history.pushState).not.toBe(pushState);
    boot?.dispose();
    boot = null;
    expect(window.history.pushState).toBe(pushState);
    expect(Object.hasOwn(host, SESSION_TOOLS_KEY)).toBe(false);
  });

  it("returns null without a document", () => {
    expect(installSessionTools({} as SessionToolsTarget)).toBeNull();
  });
});
