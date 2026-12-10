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
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewaySessionRow, SessionsListResult } from "../api/types.ts";
import { install as installWorktreeBoot } from "../boot/805-metre-worktree.ts";
import type { SessionTreeNode } from "../lib/session-list-tree.ts";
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
