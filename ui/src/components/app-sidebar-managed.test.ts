/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GatewaySessionRow } from "../api/types.ts";
import { DOM_WATCH_API } from "../lib/dom-watch/dom-watch-boot.ts";
import * as runNotifyGlobal from "../pages/chat/run-notify-global.ts";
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
    if (method === "pinkie.session.search") {
      return {
        results: [
          {
            key: key("plain"),
            title: "Matching title",
            snippet: "前文 命中 后文",
            hitRanges: [[3, 5]],
            updatedAt: Date.now(),
          },
          { key: "agent:other:foreign", title: "Wrong scope" },
        ],
      };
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

beforeEach(() => {
  // Non-isolated suites may have evaluated another native bridge instance.
  // This fixture starts with the same empty slots as a clean page.
  delete host.PinkieSessionList;
  delete host["__laolaoProjectFolderResult"];
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  delete host.Pinkie;
  delete host.PinkieSessionList;
  delete host["__laolaoProjectFolderResult"];
  vi.restoreAllMocks();
});

describe("K6 managed sidebar production component", () => {
  it("renders and routes compatibility calls only inside the native managed list", async () => {
    const { sidebar, request, patch } = await mount();
    const bridge = host.PinkieSessionList as {
      render(section: unknown, options: unknown): void;
      handleLinkClick(key: string, event: MouseEvent): boolean;
    };
    const section = sidebar.querySelector("section.sidebar-sessions")!;
    const click = (target: Element, detail: number, ctrlKey = false) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail, ctrlKey });
      Object.defineProperty(event, "target", { value: target });
      return event;
    };
    await settle(sidebar);
    request.mockClear();
    bridge.render(document.body, { mode: "chat" });
    expect(request).not.toHaveBeenCalled();
    bridge.render(section, { mode: "project" });
    expect(request).not.toHaveBeenCalled();
    bridge.render(section, { mode: "chat" });
    await settle(sidebar);
    expect(request).toHaveBeenCalledWith("sessions.list", expect.anything());
    const link = sidebar.querySelector<HTMLElement>(
      '[data-session-key="agent:main:plain"] .sidebar-recent-session__link',
    )!;
    const gateway = (sidebar.context as { gateway: { setSessionKey: ReturnType<typeof vi.fn> } })
      .gateway;
    expect(bridge.handleLinkClick(key("plain"), click(document.body, 0))).toBe(false);
    expect(bridge.handleLinkClick(key("current"), click(link, 0))).toBe(false);
    expect(bridge.handleLinkClick(key("plain"), click(link, 0, true))).toBe(false);
    expect(bridge.handleLinkClick(key("plain"), click(link, 0))).toBe(true);
    expect(gateway.setSessionKey).toHaveBeenCalledExactlyOnceWith(key("plain"));
    vi.spyOn(window, "prompt").mockReturnValue("renamed");
    expect(bridge.handleLinkClick(key("plain"), click(link, 1))).toBe(true);
    expect(bridge.handleLinkClick(key("plain"), click(link, 2))).toBe(true);
    await settle(sidebar);
    expect(patch).toHaveBeenCalledWith(key("plain"), { label: "renamed" }, { agentId: "main" });
    await new Promise((resolve) => {
      setTimeout(resolve, 250);
    });
    expect(gateway.setSessionKey).toHaveBeenCalledTimes(1);
    const legacy = { render: vi.fn() };
    host.PinkieSessionList = legacy;
    expect(bridge.handleLinkClick(key("plain"), click(link, 0))).toBe(false);
    expect(gateway.setSessionKey).toHaveBeenCalledTimes(1);
  });
  it("native published actions keep the managed list and open the child dialog without dispatch", async () => {
    const { sidebar, request } = await mount();
    const bridge = host["__laolaoSidebar"] as {
      sessionMenu(anchor: EventTarget, key: string, title: string, archived: boolean): void;
      openChildSessionDialog(
        key: string,
        title: string,
        options: { fromMessage: boolean; forkAt: string },
      ): void;
    };
    expect(bridge.sessionMenu).toBeTypeOf("function");
    expect(bridge.openChildSessionDialog).toBeTypeOf("function");
    expect(sidebar.querySelector(".laolao-session-manager[data-k6-sidebar-native]")).not.toBeNull();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    bridge.sessionMenu(anchor, key("plain"), "plain", false);
    await settle(sidebar);
    expect(sidebar.querySelector(".sidebar-session-menu")).not.toBeNull();
    bridge.openChildSessionDialog(key("plain"), "plain", { fromMessage: true, forkAt: "m1" });
    const form = document.querySelector<HTMLFormElement>(".pinkie-child-dialog")!;
    expect(form).not.toBeNull();
    expect(form.querySelector("textarea")?.maxLength).toBe(4000);
    expect(request.mock.calls.some(([method]) => method === "pinkie.session.start.user")).toBe(
      false,
    );
    form.querySelector<HTMLButtonElement>('button[type="button"]')!.click();
    expect(document.querySelector(".pinkie-child-dialog")).toBeNull();
    expect(request.mock.calls.some(([method]) => method === "pinkie.session.start.user")).toBe(
      false,
    );
  });

  it("preserves explicit menu child and detach options without performing actions on open", async () => {
    const { sidebar, request } = await mount();
    const bridge = host["__laolaoSidebar"] as {
      sessionMenu(
        anchor: EventTarget,
        key: string,
        title: string,
        archived: boolean,
        options: { detachable: boolean; children: number; isChild: boolean },
      ): void;
    };
    const anchor = document.createElement("button");
    document.body.append(anchor);
    bridge.sessionMenu(anchor, key("plain"), "plain", false, {
      detachable: true,
      children: 1,
      isChild: true,
    });
    await settle(sidebar);
    const menu = sidebar.querySelector(".sidebar-session-menu")!;
    expect(button(menu, "查看子会话")).not.toBeNull();
    expect(
      [...menu.querySelectorAll("button")].some((b) => b.textContent?.trim() === "开子会话…"),
    ).toBe(false);
    expect(request.mock.calls.some(([method]) => method === "pinkie.session.detach")).toBe(false);
    button(menu, "移到顶层").click();
    await settle(sidebar);
    expect(request.mock.calls.filter(([method]) => method === "pinkie.session.detach")).toEqual([
      ["pinkie.session.detach", { key: key("plain") }],
    ]);
  });

  it("marks an explicit failed native session for the workspace filter and renders connection status", async () => {
    const { sidebar, request } = await mount();
    expect(sidebar.querySelector(".pinkie-connection-status")?.getAttribute("aria-label")).toBe(
      "碧琪在线，查看连接详情",
    );
    request.mockImplementation(async (method) =>
      method === "sessions.list" ? { sessions: [row("current", { status: "failed" })] } : {},
    );
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    await settle(sidebar);
    expect(
      sidebar
        .querySelector('[data-session-key="agent:main:current"]')
        ?.getAttribute("data-pinkie-session-status"),
    ).toBe("error");
  });

  it("honors the retained Workbench's browser folder validator through the public list bridge", async () => {
    const { request } = await mount();
    const referenceRequest = vi.fn(async (_method: string, _params?: unknown) => ({
      path: "/canonical/reference",
    }));
    const bridge = host.PinkieSessionList as {
      chooseFolder(path: string, validator: typeof referenceRequest): Promise<unknown>;
    };
    const pending = bridge.chooseFolder("/initial", referenceRequest);
    const modal = document.querySelector<HTMLElement>(
      ".laolao-modal-mask[data-k6-sidebar-native]",
    )!;
    expect(modal.querySelector<HTMLInputElement>("input")!.value).toBe("/initial");
    modal.querySelector<HTMLInputElement>("input")!.value = "  /synthetic/reference  ";
    modal
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(referenceRequest).toHaveBeenCalledExactlyOnceWith("pinkie.project.validate", {
      path: "/synthetic/reference",
    });
    await expect(pending).resolves.toEqual({ path: "/canonical/reference", name: "reference" });
    expect(request.mock.calls.some(([method]) => method === "pinkie.project.validate")).toBe(false);
  });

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

  it("searches conversation content in the current mode, guards IME and restores Escape focus", async () => {
    const { sidebar, request } = await mount();
    const opener = button(sidebar, "搜索");
    opener.focus();
    opener.click();
    await settle(sidebar);
    const dialog = document.querySelector<HTMLElement>(".pinkie-session-search-dialog")!;
    expect(dialog).not.toBeNull();
    const input = dialog.querySelector<HTMLInputElement>(".pinkie-session-search-input")!;
    const archived = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "命中";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, keyCode: 229 }),
    );
    expect(dialog.isConnected).toBe(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 220);
    });
    expect(
      request.mock.calls.filter(([method]) => method === "pinkie.session.search"),
    ).toHaveLength(0);
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    await vi.waitFor(() => expect(dialog.querySelectorAll('[role="option"]')).toHaveLength(1));
    expect(request).toHaveBeenCalledWith("pinkie.session.search", {
      agentId: "main",
      mode: "chat",
      query: "命中",
      includeArchived: false,
      limit: 30,
    });
    expect(dialog.querySelector("mark")?.textContent).toBe("命中");
    expect(dialog.textContent).not.toContain("Wrong scope");
    expect(sidebar.querySelector('[data-session-key="agent:main:current"]')).not.toBeNull();
    archived.click();
    await vi.waitFor(() =>
      expect(request).toHaveBeenLastCalledWith("pinkie.session.search", {
        agentId: "main",
        mode: "chat",
        query: "命中",
        includeArchived: true,
        limit: 30,
      }),
    );
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(sidebar);
    expect(dialog.isConnected).toBe(false);
    expect(document.activeElement).toBe(button(sidebar, "搜索"));
  });

  it("opens a disconnected search with an explicit error and restores focus without making an RPC", async () => {
    const { sidebar, request } = await mount();
    sidebar.gatewayClient = null;
    sidebar.connected = false;
    sidebar.requestUpdate();
    await settle(sidebar);
    request.mockClear();
    const opener = button(sidebar, "搜索");
    opener.focus();
    opener.click();
    await settle(sidebar);
    const dialog = document.querySelector<HTMLElement>(".pinkie-session-search-dialog")!;
    expect(dialog).not.toBeNull();
    const input = dialog.querySelector<HTMLInputElement>(".pinkie-session-search-input")!;
    expect(document.activeElement).toBe(input);
    input.value = "离线搜索";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role="status"]')?.textContent).toBe("网关未连接"),
    );
    expect(request).not.toHaveBeenCalled();
    expect(dialog.querySelector('[role="option"]')).toBeNull();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(sidebar);
    expect(dialog.isConnected).toBe(false);
    expect(document.activeElement).toBe(button(sidebar, "搜索"));
  });

  it("does not duplicate an already open legacy search popover", async () => {
    const { sidebar, request } = await mount();
    const existing = document.createElement("div");
    existing.className = "pinkie-session-search-mask";
    existing.innerHTML = '<input class="pinkie-session-search-input" value="existing query">';
    document.body.append(existing);
    button(sidebar, "搜索").click();
    await settle(sidebar);
    expect(document.querySelectorAll(".pinkie-session-search-mask")).toHaveLength(1);
    expect(document.activeElement).toBe(existing.querySelector("input"));
    expect(
      request.mock.calls.filter(([method]) => method === "pinkie.session.search"),
    ).toHaveLength(0);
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

  it("keeps the injected list owner but restores native notifications after its repaint", async () => {
    const { sidebar } = await mount();
    const owner = vi.spyOn(runNotifyGlobal, "runNotifyOwner").mockReturnValue("native");
    const foreign = { render: vi.fn() };
    host.PinkieSessionList = foreign;
    const script = document.createElement("script");
    script.src = "/laolao-session-list.js";
    document.body.append(script);
    await settle(sidebar);
    // The legacy owner appends its own host after Lit reconciles the fallback.
    const manager = document.createElement("div");
    manager.id = "laolao-session-manager";
    const notificationState = sidebar as Sidebar & {
      runNotifyMarks: Record<string, string>;
      runNotifyBeats: ReadonlySet<string>;
    };
    notificationState.runNotifyMarks = { [key("plain")]: "running" };
    notificationState.runNotifyBeats = new Set([key("plain")]);
    sidebar.append(manager);
    manager.innerHTML = `<div class="sidebar-recent-session" data-session-key="${key("plain")}"></div>`;
    await settle(sidebar);
    expect(manager.firstElementChild?.getAttribute("data-pinkie-run")).toBe("running");
    expect(manager.firstElementChild?.getAttribute("data-pinkie-beat")).toBe("1");
    expect(sidebar.querySelector("[data-k6-sidebar-native].laolao-session-manager")).toBeNull();
    expect(host.PinkieSessionList).toBe(foreign);
    expect(foreign.render).not.toHaveBeenCalled();

    // A legacy notification owner retains exclusive control over the same row.
    owner.mockReturnValue("legacy");
    manager.innerHTML = `<div class="sidebar-recent-session" data-session-key="${key("plain")}" data-pinkie-run="attention"></div>`;
    await settle(sidebar);
    expect(manager.firstElementChild?.getAttribute("data-pinkie-run")).toBe("attention");
    expect(manager.firstElementChild?.hasAttribute("data-pinkie-beat")).toBe(false);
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
