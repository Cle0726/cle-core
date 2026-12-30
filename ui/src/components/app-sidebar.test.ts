/* @vitest-environment jsdom */

// K6-2d: the first non-test caller of session-list-tree.ts's buildTree/
// recentPage inside the native sidebar. Asserts app-sidebar.ts's
// buildSessionTree() produces the same tree shape session-list-tree.test.ts
// already proves for equivalent fixture rows -- i.e. a real, tested,
// non-test call site now exists, not that it is rendered yet (it isn't).
//
// GatewaySessionRow has no lastMessagePreview/meta/lineage (that data comes
// from the pinkie.session.lineage/title.metadata RPCs this patch does not
// fetch yet), so fixtures use hasActiveRun/spawnedBy -- the real fields
// toSessionDisplayRow() maps -- to make rows visible, matching what
// buildSessionTree() can actually produce from a plain SessionsListResult.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GatewaySessionRow, SessionsListResult } from "../api/types.ts";
import { install as installWorktreeBoot } from "../boot/805-metre-worktree.ts";
import type { SessionTreeNode } from "../lib/session-list-tree.ts";
import type { MemoryDrawer, MemoryRequest } from "./memory-drawer.ts";
import "./app-sidebar.ts";

type AppSidebarInternals = {
  sessionsResult: SessionsListResult | null;
  sessionKey: string;
  buildSessionTree: () => SessionTreeNode[];
};

function row(key: string, extra: Partial<GatewaySessionRow> = {}): GatewaySessionRow {
  return {
    key,
    kind: "direct",
    label: "会话标题测试",
    updatedAt: 1_000,
    ...extra,
  };
}

function sessionsResult(sessions: GatewaySessionRow[]): SessionsListResult {
  return {
    ts: Date.now(),
    path: "sessions",
    count: sessions.length,
    defaults: { modelProvider: null, model: null, contextTokens: null },
    sessions,
  };
}

function createSidebar(): AppSidebarInternals {
  const el = document.createElement("openclaw-app-sidebar") as unknown as AppSidebarInternals;
  document.body.append(el as unknown as Node);
  return el;
}

describe("AppSidebar buildSessionTree", () => {
  it("builds the same tree shape buildTree() proves against fixture rows", () => {
    const sidebar = createSidebar();
    sidebar.sessionsResult = sessionsResult([
      row("agent:main:a", { updatedAt: 3_000, hasActiveRun: true }),
      row("agent:main:b", { updatedAt: 1_000, hasActiveRun: true }),
    ]);

    const roots = sidebar.buildSessionTree();

    expect(roots.map((node) => node.session.key)).toEqual(["agent:main:a", "agent:main:b"]);
  });

  it("nests a dispatched child under its running parent via spawnedBy", () => {
    const sidebar = createSidebar();
    sidebar.sessionsResult = sessionsResult([
      row("agent:main:p", { updatedAt: 5_000, hasActiveRun: true }),
      row("agent:main:pinkie-child:c1", {
        spawnedBy: "agent:main:p",
        updatedAt: 4_000,
        label: "子任务标题",
      }),
    ]);

    const roots = sidebar.buildSessionTree();

    expect(roots).toHaveLength(1);
    expect(roots[0]?.session.key).toBe("agent:main:p");
    expect(roots[0]?.children.map((child) => child.session.key)).toEqual([
      "agent:main:pinkie-child:c1",
    ]);
  });

  it("returns an empty tree when there is no sessions result yet", () => {
    const sidebar = createSidebar();
    sidebar.sessionsResult = null;

    expect(sidebar.buildSessionTree()).toEqual([]);
  });
});

// K6: metre-worktree's first non-test caller. The sidebar feeds it the gateway
// client, repaints its own rows in updated(), and invalidates on session changes.
type WorktreeSidebarInternals = HTMLElement & {
  gatewayClient: { request: (method: string, params?: unknown) => Promise<unknown> } | null;
  updateComplete: Promise<boolean>;
  updateSessions: (snapshot: {
    result: SessionsListResult | null;
    agentId: string | null;
    loading: boolean;
  }) => void;
};

const worktreeReply = {
  worktrees: [
    { name: "openclaw", branch: "login-blue", ownerKind: "session", ownerId: "agent:main:wt" },
  ],
};

function flushAsync(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function createWorktreeSidebar(
  request: ((method: string, params?: unknown) => Promise<unknown>) | null,
) {
  // The post-fetch repaint scans the first aside.sidebar in the document (as the original
  // injection did); earlier tests leave their sidebars mounted, so start from a clean body.
  installWorktreeBoot();
  document.body.replaceChildren();
  const el = document.createElement("openclaw-app-sidebar") as unknown as WorktreeSidebarInternals;
  document.body.append(el);
  await el.updateComplete;
  el.gatewayClient = request ? { request } : null;
  const rowEl = document.createElement("div");
  rowEl.className = "session-row-host";
  rowEl.dataset.sessionKey = "agent:main:wt";
  const link = document.createElement("a");
  link.className = "sidebar-recent-session__link";
  rowEl.append(link);
  // Real rows live inside the sidebar's own <aside>, which is what the post-fetch repaint scans.
  (el.querySelector("aside.sidebar") ?? el).append(rowEl);
  return { el, link };
}

async function rerender(el: WorktreeSidebarInternals): Promise<void> {
  (el as unknown as { requestUpdate: () => void }).requestUpdate();
  await el.updateComplete;
  await flushAsync();
}

describe("AppSidebar metre-worktree wiring", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("data-laolao-mode");
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("fetches worktrees.list through the gateway client and tags its session rows in Metre mode", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const request = vi.fn().mockResolvedValue(worktreeReply);
    const { el, link } = await createWorktreeSidebar(request);

    await rerender(el);

    expect(request).toHaveBeenCalledWith("worktrees.list", {});
    const tag = link.querySelector(":scope > .pk-ml-wt");
    expect(tag?.textContent).toContain("login-blue");
  });

  it("lets the legacy list use the native boot bridge and drops it when the sidebar disconnects", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const request = vi.fn().mockResolvedValue(worktreeReply);
    const { el, link } = await createWorktreeSidebar(request);
    const target = window as typeof window & {
      PinkieMetreWorktree?: { mark(root: ParentNode): void };
    };
    expect(target.PinkieMetreWorktree).toBeDefined();
    target.PinkieMetreWorktree?.mark(el);
    await flushAsync();
    expect(request).toHaveBeenCalledWith("worktrees.list", {});
    expect(link.querySelector(".pk-ml-wt__branch")?.textContent).toBe("login-blue");
    el.remove();
    expect(target.PinkieMetreWorktree).toBeUndefined();
  });

  it("does nothing outside Metre mode", async () => {
    const request = vi.fn().mockResolvedValue(worktreeReply);
    const { el, link } = await createWorktreeSidebar(request);

    await rerender(el);

    expect(request).not.toHaveBeenCalled();
    expect(link.querySelector(".pk-ml-wt")).toBeNull();
  });

  it("does not fetch while there is no gateway client", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { el, link } = await createWorktreeSidebar(null);

    await rerender(el);

    expect(link.querySelector(".pk-ml-wt")).toBeNull();
  });

  it("refetches after a session snapshot once MIN_GAP has passed, not only after TTL", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    let now = 5_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    // The session board shares this client and makes its own calls; count only worktrees.list.
    const request = vi.fn((method: string) =>
      Promise.resolve(method === "worktrees.list" ? worktreeReply : {}),
    );
    const worktreeCalls = () =>
      request.mock.calls.filter(([method]) => method === "worktrees.list");
    const { el } = await createWorktreeSidebar(request);

    await rerender(el);
    expect(worktreeCalls()).toHaveLength(1);

    now += 6_000;
    await rerender(el);
    expect(worktreeCalls()).toHaveLength(1);

    el.updateSessions({ result: sessionsResult([]), agentId: "main", loading: false });
    await rerender(el);
    expect(worktreeCalls()).toHaveLength(2);
  });
});

// Keep sidebar DOM entry tests with the suite that registers the element. The UI
// project can share a custom-element registry between test files.
describe("AppSidebar native memory drawer", () => {
  const SESSION = "agent:chat:main";

  type Call = { method: string; params: Record<string, unknown> };

  async function settle(el: MemoryDrawer) {
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
      await el.updateComplete;
    }
  }

  function q<T extends Element = HTMLElement>(el: Element, selector: string): T {
    const found = el.querySelector<T>(selector);
    if (!found) {
      throw new Error(`missing ${selector}`);
    }
    return found;
  }

  function buttonByText(el: Element, text: string): HTMLButtonElement {
    const found = [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    if (!found) {
      throw new Error(`missing button ${text}`);
    }
    return found;
  }

  function type(el: Element, selector: string, value: string) {
    const input = q<HTMLInputElement | HTMLTextAreaElement>(el, selector);
    input.value = value;
    input.dispatchEvent(new Event("input"));
  }

  const RECORD = {
    id: "m1",
    kind: "preference",
    key: "tone",
    text: "回答要简短",
    tags: ["语气", "风格"],
    pinned: true,
  };

  beforeEach(() => {
    document.body.replaceChildren();
    document.documentElement.removeAttribute("data-laolao-mode");
    // Shared UI test workers retain history between suites. These fixtures
    // deliberately exercise the sidebar key fallback, not another suite's URL.
    history.replaceState(null, "", "/chat");
  });

  describe("sidebar memory entry", () => {
    it("publishes a single native memory owner whose stale methods cannot reopen after takeover", async () => {
      vi.stubGlobal("__clekkMemoryUI", undefined);
      const sidebar = document.createElement("openclaw-app-sidebar") as HTMLElement & {
        updateComplete: Promise<unknown>;
      };
      document.body.append(sidebar);
      try {
        await sidebar.updateComplete;
        const api = (
          window as Window & { __clekkMemoryUI?: { open: () => void; close: () => void } }
        )["__clekkMemoryUI"];
        expect(api?.open).toBeTypeOf("function");
        expect(api?.close).toBeTypeOf("function");
        api!.open();
        api!.open();
        expect(document.querySelectorAll("body > openclaw-memory-drawer")).toHaveLength(1);
        const entry = q<HTMLButtonElement>(sidebar, "[data-native-memory-entry]");
        entry.click();
        expect(document.querySelectorAll("body > openclaw-memory-drawer")).toHaveLength(1);
        api!.close();
        expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
        api!.open();
        const external = {
          open: vi.fn(() => expect(document.querySelector("openclaw-memory-drawer")).toBeNull()),
        };
        vi.stubGlobal("__clekkMemoryUI", external);
        entry.click();
        expect(external.open).toHaveBeenCalledOnce();
        api!.open();
        expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
        expect(external.open).toHaveBeenCalledOnce();
        sidebar.remove();
        expect((window as Window & { __clekkMemoryUI?: unknown })["__clekkMemoryUI"]).toBe(
          external,
        );
      } finally {
        sidebar.remove();
        vi.unstubAllGlobals();
      }
    });

    it("yields to a running legacy owner, including when it arrives after the native entry", async () => {
      const sidebar = document.createElement("openclaw-app-sidebar") as HTMLElement & {
        requestUpdate(): void;
        updateComplete: Promise<unknown>;
      };
      const open = vi.fn();
      document.body.append(sidebar);
      await sidebar.updateComplete;
      const selector = ".sidebar-footer-bar > .laolao-memory-entry";
      const entry = q<HTMLButtonElement>(sidebar, selector);
      vi.stubGlobal("__clekkMemoryUI", { open });
      try {
        entry.click();
        expect(open).toHaveBeenCalledOnce();
        expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
        const legacyButton = document.createElement("button");
        legacyButton.className = "laolao-memory-entry";
        legacyButton.addEventListener("click", open);
        entry.parentElement?.append(legacyButton);
        sidebar.requestUpdate();
        await sidebar.updateComplete;
        expect([...sidebar.querySelectorAll(selector)]).toEqual([legacyButton]);
        legacyButton.click();
        expect(open).toHaveBeenCalledTimes(2);
        expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
      } finally {
        vi.unstubAllGlobals();
        sidebar.remove();
      }
    });

    it("renders the footer entry and opens one drawer under body in the current mode", async () => {
      document.documentElement.setAttribute("data-laolao-mode", "project");
      const sidebar = document.createElement("openclaw-app-sidebar") as HTMLElement & {
        sessionKey: string;
        updateComplete: Promise<unknown>;
      };
      sidebar.sessionKey = SESSION;
      document.body.append(sidebar);
      await sidebar.updateComplete;
      const entry = sidebar.querySelector<HTMLButtonElement>(
        ".sidebar-footer-bar > .laolao-memory-entry",
      );
      expect(entry?.getAttribute("aria-label")).toBe("打开当前模式的独立长期记忆");
      expect(entry?.title).toBe("当前模式的独立长期记忆");
      entry?.click();
      entry?.click();
      const drawers = document.querySelectorAll("body > openclaw-memory-drawer");
      expect(drawers).toHaveLength(1);
      const drawer = drawers[0] as MemoryDrawer;
      expect(drawer.mode).toBe("project");
      expect(drawer.sessionKey).toBe(SESSION);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
      entry?.click();
      sidebar.remove();
      expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
    });
  });

  describe("sidebar memory native session lifecycle", () => {
    it("revokes on gateway replacement without closing when the client and key are unchanged", async () => {
      let resolveOld!: (value: { records: Array<typeof RECORD> }) => void;
      const lateOld = new Promise<{ records: Array<typeof RECORD> }>((resolve) => {
        resolveOld = resolve;
      });
      let oldReads = 0;
      const oldRequest = vi.fn<MemoryRequest>(async (method) => {
        expect(method).toBe("pinkie.memory.list");
        return ++oldReads === 1
          ? { records: [{ ...RECORD, text: "fixture old client" }] }
          : lateOld;
      });
      const newRequest = vi.fn<MemoryRequest>(async (method) => {
        expect(method).toBe("pinkie.memory.list");
        return { records: [{ ...RECORD, text: "fixture new client" }] };
      });
      const oldClient = { request: oldRequest };
      const newClient = { request: newRequest };
      const sidebar = document.createElement("openclaw-app-sidebar") as unknown as HTMLElement & {
        sessionKey: string;
        updateComplete: Promise<unknown>;
        updateGatewayClient(snapshot: { client: typeof oldClient; connected: boolean }): void;
      };
      const publish = (client: typeof oldClient) =>
        sidebar.updateGatewayClient({ connected: true, client });
      const openDrawer = () => {
        q<HTMLButtonElement>(sidebar, ".sidebar-footer-bar > .laolao-memory-entry").click();
        return q<MemoryDrawer>(document.body, "body > openclaw-memory-drawer");
      };
      sidebar.sessionKey = SESSION;
      publish(oldClient);
      document.body.append(sidebar);
      try {
        await sidebar.updateComplete;
        const old = openDrawer();
        await settle(old);
        expect(old.textContent).toContain("fixture old client");
        const pending = old.load();
        expect(oldRequest).toHaveBeenCalledTimes(2);

        publish(oldClient);
        sidebar.sessionKey = SESSION;
        expect(old.isConnected).toBe(true);
        expect(openDrawer()).toBe(old);
        expect(newRequest).not.toHaveBeenCalled();

        publish(newClient);
        expect(old.isConnected).toBe(false);
        const fresh = openDrawer();
        await settle(fresh);
        expect(fresh).not.toBe(old);
        expect(fresh.sessionKey).toBe(SESSION);
        expect(fresh.textContent).toContain("fixture new client");

        resolveOld({ records: [{ ...RECORD, text: "fixture late old response" }] });
        await pending;
        await settle(fresh);
        expect(fresh.textContent).not.toContain("fixture late old response");
        expect(old.textContent).not.toContain("fixture late old response");
        const list = { sessionKey: SESSION, query: "", limit: 300 };
        expect(oldRequest.mock.calls).toEqual([
          ["pinkie.memory.list", list],
          ["pinkie.memory.list", list],
        ]);
        expect(newRequest.mock.calls).toEqual([["pinkie.memory.list", list]]);
      } finally {
        resolveOld({ records: [] });
        sidebar.remove();
      }
    });

    const routeCases = [
      ["sidebar", "remember"],
      ["sidebar", "forget"],
      ["sidebar", "clear"],
      ["raw-url", "remember"],
      ["raw-url", "forget"],
      ["raw-url", "clear"],
    ] as const;

    it.each(routeCases)(
      "invalidates stale memory %s / %s on same-mode navigation",
      async (route, action) => {
        // The published sidebar handle maps agent:main:* to chat (not agent:chat:*).
        const a = "agent:main:scope-a";
        const b = "agent:main:scope-b";
        const recA = {
          ...RECORD,
          id: "a-only",
          key: "fixture-a",
          text: "PRIVATE_A_FIXTURE",
          tags: [],
          pinned: false,
        };
        const recB = {
          ...RECORD,
          id: "b-only",
          key: "fixture-b",
          text: "PRIVATE_B_FIXTURE",
          tags: [],
          pinned: false,
        };
        type List = { records: Array<typeof RECORD> };
        let finishLateA!: (value: List) => void;
        const lateA = new Promise<List>((resolve) => {
          finishLateA = resolve;
        });
        const calls: Call[] = [];
        let aReads = 0;
        const request: MemoryRequest = async (method, input) => {
          const params = input as Record<string, unknown>;
          calls.push({ method, params: { ...params } });
          if (method === "pinkie.memory.list") {
            if (params.sessionKey === a) {
              return ++aReads === 1 ? { records: [recA] } : lateA;
            }
            if (params.sessionKey === b) {
              return { records: [recB] };
            }
            throw new Error("Unexpected test session");
          }
          return method === "pinkie.memory.clear" ? { deleted: 1 } : { ok: true };
        };
        const listCalls = (): Call[] =>
          calls.filter(({ method }) => method === "pinkie.memory.list");
        const writeCalls = (): Call[] =>
          calls.filter(({ method }) => method !== "pinkie.memory.list");
        const arm = async (drawer: MemoryDrawer, draft: string): Promise<HTMLButtonElement> => {
          if (action === "remember") {
            buttonByText(drawer, "编辑").click();
            await settle(drawer);
            type(drawer, '[name="text"]', draft);
            return buttonByText(drawer, "保存记忆");
          }
          if (action === "forget") {
            buttonByText(drawer, "删除").click();
            await settle(drawer);
            return buttonByText(drawer, "确认");
          }
          buttonByText(drawer, "清空当前范围").click();
          await settle(drawer);
          expect(q(drawer, ".laolao-memory-confirm").hidden).toBe(false);
          return buttonByText(drawer, "确认清空");
        };

        const sidebar = document.createElement("openclaw-app-sidebar") as unknown as HTMLElement & {
          sessionKey: string;
          updateComplete: Promise<unknown>;
          gatewayClient: { request: MemoryRequest };
          onNavigate: (routeId: string, options?: { search?: string }) => void;
        };
        const hrefBefore = location.href;
        const stateBefore = history.state;
        document.documentElement.setAttribute("data-laolao-mode", "chat");
        const search = (k: string): string => "?session=" + encodeURIComponent(k);
        const go = (query: string): void => history.pushState(null, "", location.pathname + query);
        const navigate = vi.fn((routeId: string, options?: { search?: string }) => {
          if (routeId !== "chat" || !options?.search) {
            throw new Error("Expected real sidebar chat navigation");
          }
          go(options.search); // simulate the app router's commit (no popstate/modechange)
          sidebar.sessionKey = new URLSearchParams(options.search).get("session") ?? "";
        });
        sidebar.sessionKey = a;
        sidebar.gatewayClient = { request }; // only mock boundary for memory RPC
        sidebar.onNavigate = navigate;
        history.replaceState(null, "", location.pathname + search(a));
        document.body.append(sidebar);

        const openDrawer = (): MemoryDrawer => {
          q<HTMLButtonElement>(sidebar, ".sidebar-footer-bar > .laolao-memory-entry").click();
          expect(document.querySelectorAll("body > openclaw-memory-drawer")).toHaveLength(1);
          return q<MemoryDrawer>(document.body, "body > openclaw-memory-drawer");
        };
        try {
          await sidebar.updateComplete;
          const old = openDrawer();
          await settle(old);
          expect(old.textContent).toContain(recA.text);
          const stale = await arm(old, "A_DRAFT_MUST_NOT_ESCAPE");
          const oldLoad = old.load(); // A's second read is deliberately unresolved.
          expect(listCalls().map(({ params }) => params.sessionKey)).toEqual([a, a]);
          expect(writeCalls()).toEqual([]);

          if (route === "sidebar") {
            const handle = (
              globalThis as typeof globalThis & {
                __laolaoSidebar?: { navigateSession(k: string): void };
              }
            )["__laolaoSidebar"];
            expect(handle).toBeDefined();
            handle!.navigateSession(b); // public handle -> actual AppSidebar.selectSession
            expect(navigate).toHaveBeenCalledExactlyOnceWith("chat", { search: search(b) });
          } else {
            go(search(b)); // purposely leave Lit's prop stale during the attack-free check
          }
          expect(new URLSearchParams(location.search).get("session")).toBe(b);
          // Retained DOM reference simulates a stale queued click, even after removal.
          stale.click(); // intentionally before awaiting any flush
          expect(writeCalls()).toEqual([]);
          if (route === "raw-url") {
            sidebar.sessionKey = b;
          }
          await sidebar.updateComplete;
          expect(old.isConnected).toBe(false);

          const fresh = openDrawer();
          expect(fresh).not.toBe(old);
          await settle(fresh);
          expect(listCalls().map(({ params }) => params.sessionKey)).toEqual([a, a, b]);
          expect(fresh.textContent).toContain(recB.text);
          expect(fresh.textContent).not.toContain(recA.text);
          expect(q<HTMLTextAreaElement>(fresh, '[name="text"]').value).toBe("");
          expect(q(fresh, ".laolao-memory-confirm").hidden).toBe(true);

          finishLateA({ records: [{ ...recA, text: "DELAYED_A_FIXTURE" }] });
          await oldLoad;
          await settle(fresh);
          expect(fresh.textContent).toContain(recB.text);
          expect(fresh.textContent).not.toContain("DELAYED_A_FIXTURE");

          const live = await arm(fresh, "B_FRESH_DRAFT");
          live.click();
          await settle(fresh);
          const expected =
            action === "remember"
              ? {
                  sessionKey: b,
                  id: recB.id,
                  kind: recB.kind,
                  key: recB.key,
                  text: "B_FRESH_DRAFT",
                  tags: [],
                  pinned: false,
                }
              : action === "forget"
                ? { sessionKey: b, id: recB.id }
                : { sessionKey: b, confirm: "CLEAR_CURRENT_MEMORY" };
          expect(writeCalls()).toEqual([{ method: "pinkie.memory." + action, params: expected }]);
          expect(
            listCalls()
              .slice(2)
              .every(({ params }) => params.sessionKey === b),
          ).toBe(true);
        } finally {
          finishLateA({ records: [] });
          sidebar.remove();
          history.replaceState(stateBefore, "", hrefBefore);
          document.documentElement.removeAttribute("data-laolao-mode");
        }
      },
    );
  });
});

describe("AppSidebar new session during a reply", () => {
  it("stays enabled and starts a session without a parent", async () => {
    const create = vi.fn(async () => "agent:main:dashboard:new");
    const sidebar = document.createElement("openclaw-app-sidebar") as unknown as {
      connected: boolean;
      context: unknown;
      sessionsResult: SessionsListResult | null;
      getRouteSessionKey: () => string;
      selectSession: (key: string) => void;
      getSessionNavigationState: () => { newSessionDisabled: boolean };
      createSession: () => Promise<void>;
    };
    sidebar.connected = true;
    sidebar.sessionsResult = sessionsResult([row("agent:main:main", { hasActiveRun: true })]);
    sidebar.getRouteSessionKey = () => "agent:main:main";
    sidebar.selectSession = vi.fn();
    sidebar.context = {
      basePath: "",
      sessions: { create },
      agentSelection: { state: { selectedId: "main" } },
      gateway: { snapshot: {} },
    };

    expect(sidebar.getSessionNavigationState().newSessionDisabled).toBe(false);
    await sidebar.createSession();

    // The gateway refuses a child of a running session, and "/new" would reset a running main.
    expect(create).toHaveBeenCalledWith({ currentSessionKey: undefined, agentId: "main" });
    expect(sidebar.selectSession).toHaveBeenCalledWith("agent:main:dashboard:new");
  });
});
