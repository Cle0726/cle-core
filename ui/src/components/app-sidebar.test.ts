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
import { describe, expect, it } from "vitest";
import type { GatewaySessionRow, SessionsListResult } from "../api/types.ts";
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
