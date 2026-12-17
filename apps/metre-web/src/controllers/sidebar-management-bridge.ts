// Pure RPC bridge: wires sidebar pin/archive/rename/unread/delete actions to
// the gateway's `sessions.patch` / `sessions.delete` methods, and projects
// the resulting session rows through the existing session-tree + sidebar
// pure logic modules into render-ready groups. Zero DOM, zero `any`, zero
// third-party brand names. Does not touch metre-app.ts, main.ts, or
// metre-sidebar-panel.ts -- this file only composes their already-exported
// pure modules and constants behind a minimal injected RPC client.
//
// Verified backend RPC contracts (src/gateway/server-methods/sessions.ts &
// src/gateway/sessions-patch.ts):
//   - pin/unpin:   sessions.patch { key, pinned }   (server rejects pinning an archived session)
//   - archive:     sessions.patch { key, archived } (archiving clears pinned)
//   - rename:      sessions.patch { key, label }    (null clears the custom label)
//   - unread:      sessions.patch { key, unread }
//   - delete:      sessions.delete { key, deleteTranscript, archivedOnly? }

import {
  buildSessionTree,
  filterSessionTree,
  flattenSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "../state/session-tree-store.js";
import {
  filterSessionTreeByKeyword,
  groupSidebarSessions,
  type SidebarGroup,
  type SidebarSessionMeta,
} from "../components/sidebar/index.js";
import {
  SIDEBAR_TOGGLE_ARCHIVE_EVENT,
  SIDEBAR_TOGGLE_PIN_EVENT,
} from "../components/sidebar/metre-sidebar-panel.js";
import type { SessionRow } from "../transport/rpc-types.js";

export type { SessionFilter, SessionTreeNode, SidebarGroup, SidebarSessionMeta };
export { SIDEBAR_TOGGLE_ARCHIVE_EVENT, SIDEBAR_TOGGLE_PIN_EVENT };

/** Minimal injected RPC interface -- structurally compatible with the real gateway client. */
export interface SidebarRpcClient {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** A session row plus the pin/archive/unread flags the gateway reports. */
export interface SidebarSessionRow extends SessionRow {
  readonly pinned?: boolean;
  readonly archived?: boolean;
  readonly unread?: boolean;
}

export interface SidebarActionResult {
  readonly ok: boolean;
  readonly error?: string;
}

export interface SidebarManagementSnapshot {
  readonly filter: SessionFilter;
  readonly keyword: string;
  readonly locked: boolean;
  readonly groups: readonly SidebarGroup[];
  readonly visibleCount: number;
  readonly pendingKeys: readonly string[];
  readonly lastError: string | null;
}

export interface DeleteSessionOptions {
  readonly deleteTranscript?: boolean;
  readonly archivedOnly?: boolean;
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "未知错误";
}

/**
 * Live state + mutation bridge between the sidebar's pure presentation
 * modules and the gateway's `sessions.patch` / `sessions.delete` RPCs.
 * Every mutation is optimistic-free: local state only changes after the
 * RPC resolves, and a failure is surfaced in `lastError` rather than
 * swallowed. `locked` and in-flight dedupe block a mutation before any RPC
 * is issued, so a blocked call never reaches the network.
 */
export class SidebarManagementBridge {
  private sessions: readonly SidebarSessionRow[] = [];
  private metaByKey = new Map<string, SidebarSessionMeta>();
  private filter: SessionFilter = "all";
  private keyword = "";
  private locked = false;
  private readonly pendingKeys = new Set<string>();
  private lastError: string | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly rpc: SidebarRpcClient) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * Replaces the known session rows and reconciles `metaByKey`: a row that
   * reports `pinned`/`archived` sets that key's local flag; a row that
   * omits one (the server did not send it) keeps whatever this bridge
   * already believed locally, so an optimistic-free local update from
   * `togglePin`/`toggleArchive` is never clobbered by the next generic
   * `sessions.changed` snapshot.
   */
  syncSessions(rows: readonly SidebarSessionRow[]): void {
    this.sessions = rows;
    const nextMeta = new Map<string, SidebarSessionMeta>();
    for (const row of rows) {
      const prior = this.metaByKey.get(row.key);
      const pinned = row.pinned !== undefined ? row.pinned : prior?.pinned;
      const archived = row.archived !== undefined ? row.archived : prior?.archived;
      if (pinned !== undefined || archived !== undefined) {
        nextMeta.set(row.key, { pinned, archived });
      }
    }
    this.metaByKey = nextMeta;
    this.notify();
  }

  setFilter(filter: SessionFilter): void {
    this.filter = filter;
    this.notify();
  }

  setKeyword(keyword: string): void {
    this.keyword = keyword;
    this.notify();
  }

  setLocked(locked: boolean): void {
    this.locked = locked === true;
    this.notify();
  }

  clearError(): void {
    this.lastError = null;
    this.notify();
  }

  getSnapshot(): SidebarManagementSnapshot {
    const tree = filterSessionTreeByKeyword(
      filterSessionTree(buildSessionTree(this.sessions), this.filter),
      this.keyword,
    );
    const flat = flattenSessionTree(tree);
    const groups = groupSidebarSessions(flat, this.metaByKey);
    return {
      filter: this.filter,
      keyword: this.keyword,
      locked: this.locked,
      groups,
      visibleCount: flat.length,
      pendingKeys: Array.from(this.pendingKeys),
      lastError: this.lastError,
    };
  }

  /**
   * Raw pinned/archived flags for every known session, unfiltered by the
   * bridge's own `filter`/`keyword` -- unlike `getSnapshot().groups`, a host
   * that does its own status-filtered rendering (e.g. `<metre-sidebar-panel>`
   * via `roots` + `metaByKey`) needs this un-narrowed view so a session
   * excluded by the bridge's current filter still reports its true
   * pinned/archived state once that filter changes.
   */
  getMetaByKey(): ReadonlyMap<string, SidebarSessionMeta> {
    return this.metaByKey;
  }

  private isPinned(key: string): boolean {
    return this.metaByKey.get(key)?.pinned === true;
  }

  private isArchived(key: string): boolean {
    return this.metaByKey.get(key)?.archived === true;
  }

  private beginMutation(key: string): boolean {
    this.pendingKeys.add(key);
    this.notify();
    // A subscriber may synchronously lock the workspace while rendering pending state.
    if (!this.locked) {
      return true;
    }
    this.pendingKeys.delete(key);
    this.notify();
    return false;
  }

  private async runPatch(
    key: string,
    params: Readonly<Record<string, unknown>>,
    onSuccess: () => void,
  ): Promise<SidebarActionResult> {
    if (!this.beginMutation(key)) {
      return { ok: false, error: "已锁定，解锁后才能操作会话" };
    }
    try {
      await this.rpc.request("sessions.patch", { key, ...params });
      onSuccess();
      this.pendingKeys.delete(key);
      this.notify();
      return { ok: true };
    } catch (error) {
      this.pendingKeys.delete(key);
      this.lastError = describeError(error);
      this.notify();
      return { ok: false, error: this.lastError };
    }
  }

  async togglePin(key: string): Promise<SidebarActionResult> {
    if (this.locked) {
      return { ok: false, error: "已锁定，解锁后才能置顶或取消置顶" };
    }
    if (this.isArchived(key)) {
      return { ok: false, error: "已归档的会话不能置顶，请先恢复" };
    }
    if (this.pendingKeys.has(key)) {
      return { ok: false, error: "操作进行中，请稍候" };
    }
    const nextPinned = !this.isPinned(key);
    return this.runPatch(key, { pinned: nextPinned }, () => {
      const prior = this.metaByKey.get(key);
      this.metaByKey.set(key, { ...prior, pinned: nextPinned });
    });
  }

  async toggleArchive(key: string): Promise<SidebarActionResult> {
    if (this.locked) {
      return { ok: false, error: "已锁定，解锁后才能归档或恢复会话" };
    }
    if (this.pendingKeys.has(key)) {
      return { ok: false, error: "操作进行中，请稍候" };
    }
    const nextArchived = !this.isArchived(key);
    return this.runPatch(key, { archived: nextArchived }, () => {
      const prior = this.metaByKey.get(key);
      this.metaByKey.set(key, {
        archived: nextArchived,
        pinned: nextArchived ? false : prior?.pinned,
      });
    });
  }

  async renameSession(key: string, nextLabel: string | null): Promise<SidebarActionResult> {
    if (this.locked) {
      return { ok: false, error: "已锁定，解锁后才能重命名会话" };
    }
    let trimmed: string | null = null;
    if (nextLabel !== null) {
      trimmed = nextLabel.trim();
      if (trimmed.length === 0) {
        return { ok: false, error: "会话名称不能为空" };
      }
    }
    if (this.pendingKeys.has(key)) {
      return { ok: false, error: "操作进行中，请稍候" };
    }
    return this.runPatch(key, { label: trimmed }, () => {
      this.sessions = this.sessions.map((row) =>
        row.key === key ? { ...row, label: trimmed ?? undefined } : row,
      );
    });
  }

  async markUnread(key: string, unread: boolean): Promise<SidebarActionResult> {
    if (this.locked) {
      return { ok: false, error: "已锁定，解锁后才能标记未读状态" };
    }
    if (this.pendingKeys.has(key)) {
      return { ok: false, error: "操作进行中，请稍候" };
    }
    return this.runPatch(key, { unread }, () => {
      this.sessions = this.sessions.map((row) => (row.key === key ? { ...row, unread } : row));
    });
  }

  async deleteSession(key: string, options?: DeleteSessionOptions): Promise<SidebarActionResult> {
    if (this.locked) {
      return { ok: false, error: "已锁定，解锁后才能删除会话" };
    }
    if (options?.archivedOnly === true && !this.isArchived(key)) {
      return { ok: false, error: "请先归档会话再删除" };
    }
    if (this.pendingKeys.has(key)) {
      return { ok: false, error: "操作进行中，请稍候" };
    }
    if (!this.beginMutation(key)) {
      return { ok: false, error: "已锁定，解锁后才能操作会话" };
    }
    try {
      await this.rpc.request("sessions.delete", {
        key,
        deleteTranscript: options?.deleteTranscript ?? true,
        ...(options?.archivedOnly ? { archivedOnly: true } : {}),
      });
      this.sessions = this.sessions.filter((row) => row.key !== key);
      this.metaByKey.delete(key);
      this.pendingKeys.delete(key);
      this.notify();
      return { ok: true };
    } catch (error) {
      this.pendingKeys.delete(key);
      this.lastError = describeError(error);
      this.notify();
      return { ok: false, error: this.lastError };
    }
  }

  /** Routes the sidebar's pin/archive DOM events to the matching mutation. */
  async handleSidebarDomEvent(
    type: string,
    detail?: { readonly key?: string } | null,
  ): Promise<SidebarActionResult | null> {
    const key = detail?.key;
    if (!key) {
      return null;
    }
    if (type === SIDEBAR_TOGGLE_PIN_EVENT) {
      return this.togglePin(key);
    }
    if (type === SIDEBAR_TOGGLE_ARCHIVE_EVENT) {
      return this.toggleArchive(key);
    }
    return null;
  }
}
