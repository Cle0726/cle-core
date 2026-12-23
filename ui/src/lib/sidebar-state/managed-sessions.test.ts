import { describe, expect, it, vi } from "vitest";
import {
  cleanupSidebarSessions,
  cleanupTargets,
  managedSidebarGroups,
  type ManagedSessionRow,
} from "./managed-sessions.ts";
import { emptySidebarState } from "./state.ts";

const row = (name: string, props: Partial<ManagedSessionRow> = {}): ManagedSessionRow => ({
  key: "agent:main:" + name,
  ...props,
});

describe("managed sidebar grouping", () => {
  it("uses pinned precedence, retains empty folders and nests children with their parent", () => {
    const parent = row("parent", { updatedAt: 1 });
    const child = row("child", { spawnedBy: parent.key, updatedAt: 2 });
    const project = row("project");
    const recent = row("recent");
    const groups = managedSidebarGroups(
      [child, parent, project, recent, recent, row("outside", { key: "agent:project:outside" })],
      {
        ...emptySidebarState(),
        pins: [child.key],
        projects: { overlap: [parent.key], assigned: [project.key], empty: [] },
        projectFolders: { empty: "/synthetic" },
        collapsed: { "proj:empty": true },
      },
      { mode: "chat" },
    );
    expect(groups.map((g) => [g.id, g.rows.map((r) => r.key)])).toEqual([
      ["__pins", [parent.key, child.key]],
      ["proj:overlap", []],
      ["proj:assigned", [project.key]],
      ["proj:empty", []],
      ["__recent", [recent.key]],
    ]);
    expect(groups[3]).toMatchObject({ collapsed: true, folder: "/synthetic" });
  });

  it("separates archived rows, handles cycles and uses local calendar buckets", () => {
    const now = new Date(2026, 11, 23, 10).getTime();
    const today = row("today", { updatedAt: now });
    const past = row("past", { updatedAt: new Date(2026, 11, 22, 23).getTime() });
    const archived = row("archived", { archived: true });
    const cycle1 = row("c1", { spawnedBy: "agent:main:c2" });
    const cycle2 = row("c2", { spawnedBy: cycle1.key });
    const groups = managedSidebarGroups(
      [today, past, archived, cycle1, cycle2],
      emptySidebarState(),
      { mode: "chat", now },
    );
    expect(groups[0].dateBuckets?.map((b) => [b.label, b.rows.length])).toEqual([
      ["今天", 1],
      ["昨天", 1],
      ["更早", 2],
    ]);
    expect(
      managedSidebarGroups([today, archived], emptySidebarState(), {
        mode: "chat",
        archived: true,
      })[0].rows,
    ).toEqual([archived]);
  });
});

describe("one-click cleanup", () => {
  it("preserves current, root default, pinned, project, active families, other modes, archived and worker rows", () => {
    const current = row("current");
    const pinned = row("pinned");
    const project = row("project");
    const running = row("running", { spawnedBy: "agent:main:parent", hasActiveRun: true });
    const target = row("target");
    expect(
      cleanupTargets(
        [
          current,
          pinned,
          project,
          running,
          row("parent"),
          row("main"),
          target,
          row("current-child", { spawnedBy: current.key }),
          row("other", { key: "agent:learning:other" }),
          row("archive", { archived: true }),
          row("worker", { key: "agent:main:subagent:worker" }),
          row("pinned-by-server", { pinned: true }),
        ],
        "chat",
        current.key,
        {
          ...emptySidebarState(),
          pins: [pinned.key],
          projects: { group: [project.key] },
        },
      ),
    ).toEqual([target]);
  });

  it("deduplicates, reports failed deletions, and stops when ownership changes", async () => {
    let current = true;
    const a = row("a");
    const b = row("b");
    const c = row("c");
    const list = vi.fn().mockResolvedValue({ sessions: [a, a, b, c] });
    const remove = vi
      .fn()
      .mockResolvedValueOnce({ deleted: false })
      .mockImplementationOnce(async () => {
        current = false;
        return { deleted: true };
      });
    expect(
      await cleanupSidebarSessions({
        mode: "chat",
        currentKey: "",
        state: emptySidebarState(),
        list,
        remove,
        isCurrent: () => current,
      }),
    ).toEqual({ deleted: 1, failed: 1, skipped: 0, stale: true });
    expect(list).toHaveBeenCalledWith({ agentId: "main", archived: false, limit: 1000 });
    expect(remove.mock.calls).toEqual([
      [{ key: a.key, agentId: "main", deleteTranscript: true }],
      [{ key: b.key, agentId: "main", deleteTranscript: true }],
    ]);
  });

  it("doesn't delete a row newly pinned while prior deletion is awaiting completion", async () => {
    const a = row("a");
    const b = row("b");
    let state = emptySidebarState();
    const remove = vi.fn(async () => {
      state = { ...state, pins: [b.key] };
      return { deleted: true };
    });
    expect(
      await cleanupSidebarSessions({
        mode: "chat",
        currentKey: "",
        state,
        getState: () => state,
        list: async () => [a, b],
        remove,
        isCurrent: () => true,
      }),
    ).toEqual({ deleted: 1, failed: 0, skipped: 1, stale: false });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("refreshes rows before each delete and fails closed on newly active rows or invalid refresh", async () => {
    const a = row("a");
    const b = row("b");
    const c = row("c");
    const list = vi
      .fn()
      .mockResolvedValueOnce([a, b, c])
      .mockResolvedValueOnce([{ ...a, hasActiveRun: true }, b, c])
      .mockResolvedValueOnce([{ ...a, hasActiveRun: true }, b, c])
      .mockRejectedValueOnce(new Error("refresh failed"));
    const remove = vi.fn().mockResolvedValue({ deleted: true });
    await expect(
      cleanupSidebarSessions({
        mode: "chat",
        currentKey: "",
        state: emptySidebarState(),
        list,
        remove,
        isCurrent: () => true,
      }),
    ).rejects.toThrow("refresh failed");
    expect(remove.mock.calls).toEqual([[{ key: b.key, agentId: "main", deleteTranscript: true }]]);
  });

  it("short-circuits a stale scope and rejects invalid list results", async () => {
    const list = vi.fn().mockResolvedValue({});
    const remove = vi.fn();
    const opts = {
      mode: "chat" as const,
      currentKey: "",
      state: emptySidebarState(),
      list,
      remove,
    };
    expect(await cleanupSidebarSessions({ ...opts, isCurrent: () => false })).toMatchObject({
      stale: true,
    });
    expect(list).not.toHaveBeenCalled();
    await expect(cleanupSidebarSessions({ ...opts, isCurrent: () => true })).rejects.toThrow(
      "Invalid sessions list response",
    );
    expect(remove).not.toHaveBeenCalled();
  });
});
