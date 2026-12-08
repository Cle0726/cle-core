import { describe, expect, it, vi } from "vitest";

vi.mock("../state/session-tree-store.js", () => {
  const buildSessionTree = vi.fn((rows: readonly unknown[]) => rows);
  const filterSessionTree = vi.fn((tree: unknown, _filter: unknown) => tree);
  const flattenSessionTree = vi.fn((tree: unknown) => tree as unknown[]);
  return { buildSessionTree, filterSessionTree, flattenSessionTree };
});

vi.mock("../components/sidebar/index.js", () => {
  const filterSessionTreeByKeyword = vi.fn((tree: unknown, _keyword: string) => tree);
  const groupSidebarSessions = vi.fn(
    (
      flat: readonly { key: string }[],
      metaByKey: Map<string, { pinned?: boolean; archived?: boolean }>,
    ) => {
      const pinned: unknown[] = [];
      const active: unknown[] = [];
      const archived: unknown[] = [];
      for (const row of flat) {
        const meta = metaByKey.get(row.key);
        if (meta?.archived) {
          archived.push(row);
        } else if (meta?.pinned) {
          pinned.push(row);
        } else {
          active.push(row);
        }
      }
      const groups: { id: string; sessions: unknown[] }[] = [];
      if (pinned.length > 0) {
        groups.push({ id: "pinned", sessions: pinned });
      }
      if (active.length > 0) {
        groups.push({ id: "active", sessions: active });
      }
      if (archived.length > 0) {
        groups.push({ id: "archived", sessions: archived });
      }
      return groups;
    },
  );
  return { filterSessionTreeByKeyword, groupSidebarSessions };
});

vi.mock("../components/sidebar/metre-sidebar-panel.js", () => ({
  SIDEBAR_TOGGLE_PIN_EVENT: "sidebar-toggle-pin",
  SIDEBAR_TOGGLE_ARCHIVE_EVENT: "sidebar-toggle-archive",
  SIDEBAR_RENAME_EVENT: "sidebar-rename",
  SIDEBAR_DELETE_EVENT: "sidebar-delete",
}));

import {
  SIDEBAR_DELETE_EVENT,
  SIDEBAR_RENAME_EVENT,
  SIDEBAR_TOGGLE_ARCHIVE_EVENT,
  SIDEBAR_TOGGLE_PIN_EVENT,
  SidebarManagementBridge,
  type SidebarRpcClient,
  type SidebarSessionRow,
} from "./sidebar-management-bridge.js";

function makeRow(key: string, overrides: Partial<SidebarSessionRow> = {}): SidebarSessionRow {
  return { key, label: key, ...overrides } as unknown as SidebarSessionRow;
}

function makeRpc(
  impl?: (method: string, params?: unknown) => Promise<unknown>,
): SidebarRpcClient & { request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(impl ?? (async () => ({})));
  return { request };
}

function groupKeys(
  groups: readonly { id: string; sessions: readonly { key: string }[] }[],
  id: string,
): string[] {
  const group = groups.find((g) => g.id === id);
  return group ? group.sessions.map((s) => s.key) : [];
}

describe("SidebarManagementBridge", () => {
  describe("togglePin", () => {
    it("pins a session via sessions.patch and projects it into the pinned group", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.togglePin("a");

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", pinned: true });
      expect(rpc.request).toHaveBeenCalledTimes(1);
      const snapshot = bridge.getSnapshot();
      expect(groupKeys(snapshot.groups, "pinned")).toEqual(["a"]);
    });

    it("unpins a session, moving it back to the active group", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { pinned: true })]);

      const result = await bridge.togglePin("a");

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", pinned: false });
      const snapshot = bridge.getSnapshot();
      expect(groupKeys(snapshot.groups, "active")).toEqual(["a"]);
    });

    it("blocks pinning an archived session without issuing an RPC", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { archived: true })]);

      const result = await bridge.togglePin("a");

      expect(result.ok).toBe(false);
      expect(rpc.request).not.toHaveBeenCalled();
    });
  });

  describe("toggleArchive", () => {
    it("archives a session, clearing pinned and projecting into the archived group", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { pinned: true })]);

      const result = await bridge.toggleArchive("a");

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", archived: true });
      const snapshot = bridge.getSnapshot();
      expect(groupKeys(snapshot.groups, "archived")).toEqual(["a"]);
      expect(groupKeys(snapshot.groups, "pinned")).toEqual([]);
    });

    it("restores an archived session back to the active group", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { archived: true })]);

      const result = await bridge.toggleArchive("a");

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", archived: false });
      const snapshot = bridge.getSnapshot();
      expect(groupKeys(snapshot.groups, "active")).toEqual(["a"]);
    });
  });

  describe("renameSession", () => {
    it("sends a trimmed label", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.renameSession("a", "  New Name  ");

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", label: "New Name" });
    });

    it("clears the label when passed null", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { label: "Old" })]);

      const result = await bridge.renameSession("a", null);

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", label: null });
    });

    it("rejects a blank label without issuing an RPC", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.renameSession("a", "   ");

      expect(result.ok).toBe(false);
      expect(rpc.request).not.toHaveBeenCalled();
    });
  });

  describe("markUnread", () => {
    it("marks a session unread", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.markUnread("a", true);

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", unread: true });
    });

    it("marks a session read", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { unread: true })]);

      const result = await bridge.markUnread("a", false);

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", unread: false });
    });
  });

  describe("deleteSession", () => {
    it("deletes with deleteTranscript defaulting to true", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.deleteSession("a");

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.delete", {
        key: "a",
        deleteTranscript: true,
      });
    });

    it("deletes with deleteTranscript: false when requested", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.deleteSession("a", { deleteTranscript: false });

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.delete", {
        key: "a",
        deleteTranscript: false,
      });
    });

    it("blocks archivedOnly delete on an active session without issuing an RPC", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.deleteSession("a", { archivedOnly: true });

      expect(result.ok).toBe(false);
      expect(rpc.request).not.toHaveBeenCalled();
    });

    it("allows archivedOnly delete on an archived session", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { archived: true })]);

      const result = await bridge.deleteSession("a", { archivedOnly: true });

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.delete", {
        key: "a",
        deleteTranscript: true,
        archivedOnly: true,
      });
    });
  });

  describe("handleSidebarDomEvent", () => {
    it("routes the pin toggle event to togglePin", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.handleSidebarDomEvent(SIDEBAR_TOGGLE_PIN_EVENT, { key: "a" });

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", pinned: true });
    });

    it("routes the archive toggle event to toggleArchive", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.handleSidebarDomEvent(SIDEBAR_TOGGLE_ARCHIVE_EVENT, {
        key: "a",
      });

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", archived: true });
    });

    it("routes the rename event to renameSession with the label", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.handleSidebarDomEvent(SIDEBAR_RENAME_EVENT, {
        key: "a",
        label: "  新名字 ",
      });

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith("sessions.patch", { key: "a", label: "新名字" });
    });

    it("rejects a rename event with an empty label without calling the RPC", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.handleSidebarDomEvent(SIDEBAR_RENAME_EVENT, { key: "a" });

      expect(result?.ok).toBe(false);
      expect(rpc.request).not.toHaveBeenCalled();
    });

    it("routes the delete event to deleteSession", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.handleSidebarDomEvent(SIDEBAR_DELETE_EVENT, { key: "a" });

      expect(result).toEqual({ ok: true });
      expect(rpc.request).toHaveBeenCalledWith(
        "sessions.delete",
        expect.objectContaining({ key: "a", deleteTranscript: true }),
      );
    });

    it("returns null for an unknown event type", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.handleSidebarDomEvent("some-other-event", { key: "a" });

      expect(result).toBeNull();
      expect(rpc.request).not.toHaveBeenCalled();
    });

    it("returns null when detail has no key", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);

      const result = await bridge.handleSidebarDomEvent(SIDEBAR_TOGGLE_PIN_EVENT, {});

      expect(result).toBeNull();
      expect(rpc.request).not.toHaveBeenCalled();
    });
  });

  describe("setFilter / setKeyword / syncSessions projection", () => {
    it("exposes filter and keyword in the snapshot and notifies subscribers", () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      const listener = vi.fn();
      bridge.subscribe(listener);

      bridge.setFilter("running");
      bridge.setKeyword("foo");

      const snapshot = bridge.getSnapshot();
      expect(snapshot.filter).toBe("running");
      expect(snapshot.keyword).toBe("foo");
      expect(listener).toHaveBeenCalledTimes(2);
    });

    it("accepts all/running/waiting/unread/error filters", () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);

      for (const filter of ["all", "running", "waiting", "unread", "error"] as const) {
        bridge.setFilter(filter);
        expect(bridge.getSnapshot().filter).toBe(filter);
      }
    });

    it("projects synced rows into groups based on local pin/archive state", () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);

      bridge.syncSessions([
        makeRow("pinned-1", { pinned: true }),
        makeRow("active-1"),
        makeRow("archived-1", { archived: true }),
      ]);

      const snapshot = bridge.getSnapshot();
      expect(groupKeys(snapshot.groups, "pinned")).toEqual(["pinned-1"]);
      expect(groupKeys(snapshot.groups, "active")).toEqual(["active-1"]);
      expect(groupKeys(snapshot.groups, "archived")).toEqual(["archived-1"]);
      expect(snapshot.visibleCount).toBe(3);
    });

    it("keeps a row's locally-learned flags when a later sync omits them", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);
      await bridge.togglePin("a");

      bridge.syncSessions([makeRow("a")]);

      const snapshot = bridge.getSnapshot();
      expect(groupKeys(snapshot.groups, "pinned")).toEqual(["a"]);
    });
  });

  describe("setLocked", () => {
    it("blocks all five mutations without issuing any RPC", async () => {
      const rpc = makeRpc();
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a", { archived: true })]);
      bridge.setLocked(true);

      const results = await Promise.all([
        bridge.togglePin("a"),
        bridge.toggleArchive("a"),
        bridge.renameSession("a", "New"),
        bridge.markUnread("a", true),
        bridge.deleteSession("a"),
      ]);

      for (const result of results) {
        expect(result.ok).toBe(false);
      }
      expect(rpc.request).not.toHaveBeenCalled();
      expect(bridge.getSnapshot().locked).toBe(true);
    });
  });

  describe("in-flight dedupe and error surfacing", () => {
    it("rejects a second call for a key already pending", async () => {
      const rpc = makeRpc(() => new Promise(() => {}));
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      void bridge.togglePin("a");
      const second = await bridge.togglePin("a");

      expect(second.ok).toBe(false);
      expect(rpc.request).toHaveBeenCalledTimes(1);
    });

    it("surfaces an RPC rejection in lastError without corrupting local state", async () => {
      const rpc = makeRpc(async () => {
        throw new Error("boom");
      });
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const result = await bridge.togglePin("a");

      expect(result).toEqual({ ok: false, error: "boom" });
      const snapshot = bridge.getSnapshot();
      expect(snapshot.lastError).toBe("boom");
      expect(snapshot.pendingKeys).toEqual([]);
      expect(groupKeys(snapshot.groups, "active")).toEqual(["a"]);
      expect(groupKeys(snapshot.groups, "pinned")).toEqual([]);
    });

    it("clears pendingKeys and allows retry after a rejection", async () => {
      let shouldFail = true;
      const rpc = makeRpc(async () => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error("temporary");
        }
        return {};
      });
      const bridge = new SidebarManagementBridge(rpc);
      bridge.syncSessions([makeRow("a")]);

      const first = await bridge.togglePin("a");
      expect(first.ok).toBe(false);

      const second = await bridge.togglePin("a");
      expect(second.ok).toBe(true);
      expect(rpc.request).toHaveBeenCalledTimes(2);
    });
  });
});
