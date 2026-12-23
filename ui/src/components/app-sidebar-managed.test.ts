/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewaySessionRow } from "../api/types.ts";
import { DOM_WATCH_API } from "../lib/dom-watch/dom-watch-boot.ts";
import "./app-sidebar.ts";

type Sidebar = HTMLElement & {
  connected: boolean;
  sessionKey: string;
  activeRouteId: string;
  updateComplete: Promise<unknown>;
  requestUpdate(): void;
  context: unknown;
  gatewayClient: unknown;
  stopSessionsSubscription: () => void;
};
const host = window as unknown as Record<string, unknown>;
const key = (name: string) => "agent:main:" + name;
const row = (name: string, extra: Partial<GatewaySessionRow> = {}): GatewaySessionRow => ({
  key: key(name),
  label: name,
  kind: "direct",
  updatedAt: Date.now(),
  ...extra,
});

async function settle(sidebar: Sidebar) {
  await sidebar.updateComplete;
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await sidebar.updateComplete;
}

async function mount() {
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  host.Pinkie = { domWatch: DOM_WATCH_API };
  const active = [
    row("current"),
    row("pinned", { pinned: true }),
    row("plain"),
    row("running", { hasActiveRun: true }),
    row("main"),
  ];
  const archived = [row("old", { archived: true })];
  const request = vi.fn(async (method: string, params: { archived?: boolean }) => {
    if (method === "sessions.list") {
      return { sessions: params.archived ? archived : active };
    }
    return {};
  });
  const remove = vi.fn(async () => true);
  const patch = vi.fn(
    async (session: string, properties: { pinned?: boolean; archived?: boolean }) => {
      const entry = [...active, ...archived].find((item) => item.key === session);
      if (entry) {
        Object.assign(entry, properties);
      }
      return { ok: true };
    },
  );
  const sidebar = document.createElement("openclaw-app-sidebar") as unknown as Sidebar;
  sidebar.context = {
    basePath: "",
    agents: { state: { agentsList: null } },
    agentSelection: { state: { selectedId: "main" } },
    gateway: { snapshot: { sessionKey: key("current"), hello: null }, setSessionKey: vi.fn() },
    sessions: { patch, delete: remove },
  };
  sidebar.stopSessionsSubscription = () => {};
  sidebar.gatewayClient = { request };
  sidebar.connected = true;
  sidebar.sessionKey = key("current");
  sidebar.activeRouteId = "chat";
  document.body.append(sidebar);
  await settle(sidebar);
  return { sidebar, request, remove, patch };
}
function button(root: ParentNode, label: string) {
  const result = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
  );
  if (!result) {
    throw new Error("Missing button: " + label);
  }
  return result;
}

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  delete host.Pinkie;
  delete host.PinkieSessionList;
  delete host["__laolaoProjectFolderResult"];
  vi.restoreAllMocks();
});

describe("K6 managed sidebar production component", () => {
  it("renders a project group, pinned row and archived view without duplicate roots", async () => {
    const { sidebar, patch } = await mount();
    expect(sidebar.querySelectorAll("#laolao-projects")).toHaveLength(1);
    expect(
      sidebar.querySelector('[data-laolao-group="__pins"] [data-session-key="agent:main:pinned"]'),
    ).not.toBeNull();
    vi.spyOn(window, "prompt").mockReturnValue("Fixture group");
    button(sidebar, "仅创建会话分组").click();
    await settle(sidebar);
    expect(sidebar.querySelector('[data-laolao-group="proj:Fixture group"]')).not.toBeNull();
    button(sidebar, "已归档").click();
    await settle(sidebar);
    expect(
      sidebar.querySelector('[data-laolao-group="__archive"] [data-session-key="agent:main:old"]'),
    ).not.toBeNull();
    expect(sidebar.querySelector("#laolao-projects")).toBeNull();
    const archived = sidebar.querySelector('[data-session-key="agent:main:old"]')!;
    archived.querySelector<HTMLButtonElement>("[data-sidebar-session-menu]")!.click();
    await settle(sidebar);
    button(sidebar, "恢复会话").click();
    await settle(sidebar);
    expect(patch).toHaveBeenCalledWith(key("old"), { archived: false }, { agentId: "main" });
  });

  it("moves a session to pinned and returns it to Recent after unpinning", async () => {
    const { sidebar, patch } = await mount();
    const pin = () =>
      sidebar.querySelector<HTMLButtonElement>(
        '[data-session-key="agent:main:plain"] [data-sidebar-session-pin]',
      )!;
    pin().click();
    await settle(sidebar);
    expect(patch).toHaveBeenCalledWith(key("plain"), { pinned: true }, { agentId: "main" });
    expect(
      sidebar.querySelector('[data-laolao-group="__pins"] [data-session-key="agent:main:plain"]'),
    ).not.toBeNull();
    pin().click();
    await settle(sidebar);
    expect(patch).toHaveBeenCalledWith(key("plain"), { pinned: false }, { agentId: "main" });
    expect(
      sidebar.querySelector('[data-laolao-group="__recent"] [data-session-key="agent:main:plain"]'),
    ).not.toBeNull();
  });

  it("filters the current mode list by an inline search and clears it on Escape", async () => {
    const { sidebar } = await mount();
    button(sidebar, "搜索").click();
    await settle(sidebar);
    const input = sidebar.querySelector<HTMLInputElement>("[data-k6-session-search]")!;
    expect(input).not.toBeNull();
    input.value = "plain";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle(sidebar);
    expect(sidebar.querySelector('[data-session-key="agent:main:plain"]')).not.toBeNull();
    expect(sidebar.querySelector('[data-session-key="agent:main:current"]')).toBeNull();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(sidebar);
    expect(sidebar.querySelector("[data-k6-session-search]")).toBeNull();
    expect(sidebar.querySelector('[data-session-key="agent:main:current"]')).not.toBeNull();
  });

  it("requires explicit confirmation and preserves pinned, current, running and default sessions", async () => {
    const { sidebar, remove } = await mount();
    button(sidebar, "一键清理会话记录").click();
    await settle(sidebar);
    expect(sidebar.querySelector('[role="dialog"]')).not.toBeNull();
    expect(remove).not.toHaveBeenCalled();
    button(sidebar, "取消").click();
    await settle(sidebar);
    expect(remove).not.toHaveBeenCalled();
    button(sidebar, "一键清理会话记录").click();
    await settle(sidebar);
    button(sidebar, "确认清理").click();
    await settle(sidebar);
    expect(remove).toHaveBeenCalledExactlyOnceWith(key("plain"), {
      agentId: "main",
      deleteTranscript: true,
    });
    expect(sidebar.querySelector('[role="dialog"]')).toBeNull();
  });

  it("yields to a legacy session-list owner and keeps its published callback intact", async () => {
    const { sidebar, remove } = await mount();
    const callback = vi.fn();
    host["__laolaoProjectFolderResult"] = callback;
    host.PinkieSessionList = { render: vi.fn() };
    // A legacy loader inserts its script before scheduling a DOM repaint.
    const script = document.createElement("script");
    script.setAttribute("src", "/laolao-session-list.js");
    document.body.append(script);
    await settle(sidebar);
    expect(sidebar.querySelector("#laolao-projects")).toBeNull();
    expect(sidebar.querySelector(".laolao-cleanup-btn")).toBeNull();
    expect(host["__laolaoProjectFolderResult"]).toBe(callback);
    expect(remove).not.toHaveBeenCalled();
  });
});
