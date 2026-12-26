/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import "../../components/app-sidebar.ts";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import type { PinkieSessionListBridge } from "../session-list-boot.ts";

const host = window as unknown as Record<string, unknown>;
const sessionKey = "agent:main:fixture";
const otherKey = "agent:main:other";

type SidebarFixture = HTMLElement & {
  connected: boolean;
  sessionKey: string;
  activeRouteId: string;
  updateComplete: Promise<unknown>;
  context: unknown;
  gatewayClient: unknown;
  stopSessionsSubscription: () => void;
};

async function settle(sidebar: SidebarFixture) {
  await sidebar.updateComplete;
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await sidebar.updateComplete;
}

async function mount() {
  const request = vi.fn(async (method: string) =>
    method === "sessions.list"
      ? {
          sessions: [
            {
              key: sessionKey,
              label: "Fixture",
              kind: "direct",
              updatedAt: Date.now(),
            },
            {
              key: otherKey,
              label: "Other",
              kind: "direct",
              updatedAt: Date.now(),
            },
          ],
        }
      : {},
  );
  const setSessionKey = vi.fn();
  const sidebar = document.createElement("openclaw-app-sidebar") as unknown as SidebarFixture;
  sidebar.context = {
    basePath: "",
    agents: { state: { agentsList: null } },
    agentSelection: { state: { selectedId: "main" } },
    gateway: { snapshot: { sessionKey, hello: null }, setSessionKey },
    sessions: { patch: vi.fn(), delete: vi.fn() },
  };
  sidebar.stopSessionsSubscription = () => {};
  sidebar.gatewayClient = { request };
  sidebar.connected = true;
  sidebar.sessionKey = sessionKey;
  sidebar.activeRouteId = "chat";
  document.body.append(sidebar);
  await settle(sidebar);
  return { sidebar, request, setSessionKey };
}

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  delete host.Pinkie;
  delete host.PinkieSessionList;
  delete host["__laolaoSidebar"];
  delete host["__laolaoProjectFolderResult"];
  vi.restoreAllMocks();
});

it("lets the retained sidebar owner keep its DOM and never starts a second managed list", async () => {
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  delete host.PinkieSessionList;
  host.Pinkie = { domWatch: DOM_WATCH_API };
  // The parser has discovered the retained sidebar before its classic
  // script executes. A native bridge can exist meanwhile, but must not
  // pretend it owns that sidebar's private section/routing state.
  const legacyScript = document.createElement("script");
  legacyScript.src = "/laolao-sidebar.js";
  document.body.append(legacyScript);
  const { sidebar, request, setSessionKey } = await mount();
  const bridge = host.PinkieSessionList as PinkieSessionListBridge;
  const section = sidebar.querySelector("section.sidebar-sessions")!;
  request.mockClear();
  bridge.render(section, { mode: "chat", currentKey: sessionKey });
  await settle(sidebar);
  expect(request).not.toHaveBeenCalled();
  expect(sidebar.querySelector("[data-k6-sidebar-native].laolao-session-manager")).toBeNull();

  const legacy = { render: vi.fn(), handleLinkClick: vi.fn(() => true) };
  host.PinkieSessionList = legacy;
  bridge.render(section, { mode: "chat" });
  expect(bridge.handleLinkClick(otherKey, new MouseEvent("click"))).toBe(false);
  expect(host.PinkieSessionList).toBe(legacy);
  expect(setSessionKey).not.toHaveBeenCalled();
});

it("uses the real native list and consumes a captured link click exactly once after retirement", async () => {
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  delete host.PinkieSessionList;
  host.Pinkie = { domWatch: DOM_WATCH_API };
  const { sidebar, request, setSessionKey } = await mount();
  const bridge = host.PinkieSessionList as PinkieSessionListBridge;
  const section = sidebar.querySelector("section.sidebar-sessions")!;
  request.mockClear();
  bridge.render(document.body, { mode: "chat" });
  bridge.render(section, { mode: "project" });
  expect(request).not.toHaveBeenCalled();
  bridge.render(section, { mode: "chat", currentKey: sessionKey });
  await settle(sidebar);
  expect(request).toHaveBeenCalledWith("sessions.list", expect.anything());
  expect(sidebar.querySelectorAll("[data-k6-sidebar-native].laolao-session-manager")).toHaveLength(
    1,
  );
  const link = sidebar.querySelector<HTMLAnchorElement>(
    '[data-session-key="agent:main:other"] a.sidebar-recent-session__link',
  )!;
  expect(link).not.toBeNull();
  const capture = vi.fn((event: MouseEvent) => {
    // An actual dispatched click gives the bridge a genuine target and the
    // same event object used by the native link listener.
    expect(bridge.handleLinkClick(sessionKey, event)).toBe(false);
    if (bridge.handleLinkClick(otherKey, event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  });
  link.addEventListener("click", capture, { capture: true, once: true });
  link.click();
  expect(capture).toHaveBeenCalledOnce();
  expect(setSessionKey).toHaveBeenCalledExactlyOnceWith(otherKey);
});
