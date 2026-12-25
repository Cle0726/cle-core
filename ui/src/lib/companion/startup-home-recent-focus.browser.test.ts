import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createStartupHomeController,
  type StartupHomeController,
} from "./startup-home-controller.ts";
import metreStyles from "../../styles/skin-metre.css?inline";

let controller: StartupHomeController | undefined;
let fixture: HTMLElement | undefined;
let skin: HTMLStyleElement | undefined;
let previousMode: string | null;

afterEach(() => {
  controller?.destroy();
  fixture?.remove();
  skin?.remove();
  if (previousMode === null) {
    document.documentElement.removeAttribute("data-laolao-mode");
  } else {
    document.documentElement.setAttribute("data-laolao-mode", previousMode);
  }
});

async function mount() {
  previousMode = document.documentElement.getAttribute("data-laolao-mode");
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  fixture = document.createElement("main");
  fixture.className = "chat-main";
  document.body.append(fixture);
  const blank = "agent:metre:dashboard:blank";
  const rows = [
    { key: "agent:metre:dashboard:one", label: "Alpha", updatedAt: 300 },
    { key: "agent:metre:dashboard:two", label: "Beta", updatedAt: 200 },
  ];
  let releaseDraft!: (reply: unknown) => void;
  let releaseRecent!: (reply: unknown) => void;
  const draft = new Promise((resolve) => {
    releaseDraft = resolve;
  });
  const nextRecent = new Promise((resolve) => {
    releaseRecent = resolve;
  });
  let reads = 0;
  const createSession = vi.fn(async () => null);
  const navigateSession = vi.fn();
  controller = createStartupHomeController({
    sessionStorage: null,
    localStorage: null,
    getHref: () => `http://localhost/chat?session=${blank}`,
    getNavigationType: () => "navigate",
    gwRequest: async (method, params = {}) => {
      if (method === "pinkie.home.lines") {
        return { lines: [] };
      }
      if (method === "chat.history" && params.sessionKey === blank) {
        return { messages: [] };
      }
      if (method === "sessions.list" && params.includeLastMessage) {
        return draft;
      }
      if (method === "sessions.list" && params.includeDerivedTitles) {
        return ++reads === 1 ? { sessions: rows } : nextRecent;
      }
      throw new Error(`Unexpected fixture request: ${method}`);
    },
    createSession,
    navigateSession,
  });
  controller.start();
  const items = () =>
    Array.from(fixture!.querySelectorAll<HTMLButtonElement>(".laolao-startup-home__item"));
  await vi.waitFor(() => expect(items()).toHaveLength(2));
  return {
    items,
    list: () => fixture!.querySelector<HTMLElement>(".laolao-startup-home__recent")!,
    async refresh() {
      releaseDraft({ sessions: [{ key: blank, label: "新会话", updatedAt: 400 }] });
      await vi.waitFor(() => {
        expect(reads).toBe(2);
        expect(items()).toHaveLength(0);
      });
      releaseRecent({ sessions: rows });
      await vi.waitFor(() => expect(items()).toHaveLength(2));
      expect(createSession).not.toHaveBeenCalled();
      expect(navigateSession).not.toHaveBeenCalled();
    },
  };
}

describe("Metre startup recent focus parity", () => {
  it("matches the script-only fixture: initial Alpha can focus, but draft refresh does not restore", async () => {
    const h = await mount();
    const initial = h.items()[0];
    initial.focus();
    expect(document.activeElement).toBe(initial);
    expect(initial.title).toBe("Alpha");
    controller!.mount();
    expect(document.activeElement).toBe(initial);
    await h.refresh();
    expect(initial.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(h.items()[0]);
    expect(document.activeElement).not.toBe(h.list());
    expect(h.list().hasAttribute("tabindex")).toBe(false);
  });

  it("retains the production Metre skin contract: hidden recent rows cannot receive focus", async () => {
    const h = await mount();
    skin = document.createElement("style");
    skin.textContent = metreStyles;
    document.head.append(skin);
    expect(getComputedStyle(h.list()).display).toBe("none");
    h.items()[0].focus();
    expect(document.activeElement).not.toBe(h.items()[0]);
    await h.refresh();
    expect(getComputedStyle(h.list()).display).toBe("none");
    expect(h.list().hasAttribute("tabindex")).toBe(false);
  });
});
