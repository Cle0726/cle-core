// Gateway-backed controller for the project-memory editor panel. No DOM access here --
// this only owns the RPC round-trips and the resulting state; `memory-editor-state.ts`
// owns the pure inline-edit state machine the panel renders on top of this.
//
// Talks to a single gateway method, `pinkie.metre.memory`, dispatched by an `action`
// field (`list` / `edit` / `pin` / `delete`). Per W12 ("项目记忆失败要有提示"), every
// RPC failure -- load, edit, pin, delete -- must surface a non-empty, Chinese, "clean"
// (sanitized, no raw transport text) message in `error` rather than being swallowed.
//
// Two gates sit in front of every write (and `load`):
//  - `locked`: the session disallows memory operations right now (e.g. a read-only
//    replay). Blocks with 0 RPC calls.
//  - `supported`: flips to `false` the first time the gateway reports the RPC method
//    itself is unknown/unsupported (an older gateway build without this feature). Once
//    flipped, every subsequent write short-circuits with 0 RPC calls so the panel can
//    hide its action buttons instead of repeatedly hitting a method that doesn't exist.

import {
  type MemoryItem,
  MAX_MEMORY_TEXT_LENGTH,
} from "../components/memory-editor/memory-editor-state.js";

/** Minimal RPC client the bridge needs -- intentionally has no gateway/transport details. */
export interface MemoryEditorRpc {
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
}

export interface MemoryEditorBridgeSnapshot {
  readonly sessionKey: string;
  readonly items: readonly MemoryItem[];
  readonly loading: boolean;
  readonly supported: boolean;
  readonly locked: boolean;
  readonly error: string | null;
  readonly busyIds: ReadonlySet<string>;
}

type Listener = () => void;

interface ListMemoryResponse {
  readonly ok: true;
  readonly items: readonly MemoryItem[];
}

interface ItemMemoryResponse {
  readonly ok: true;
  readonly item: MemoryItem;
}

const MEMORY_RPC_METHOD = "pinkie.metre.memory";

const LOCKED_ERROR = "当前会话已锁定，暂时无法操作项目记忆";
const UNSUPPORTED_ERROR = "当前网关未启用项目记忆服务";
const EMPTY_TEXT_ERROR = "记忆内容不能为空";
const TEXT_TOO_LONG_ERROR = `记忆内容过长，最多 ${MAX_MEMORY_TEXT_LENGTH} 字`;
const LOAD_FAILED_ERROR = "加载项目记忆失败";
const EDIT_FAILED_ERROR = "保存记忆失败";
const PIN_FAILED_ERROR = "更新记忆置顶状态失败";
const DELETE_FAILED_ERROR = "删除记忆失败";

/** Shape a gateway "unknown/unsupported method" error is expected to take. */
interface RpcErrorLike {
  readonly code?: unknown;
  readonly message?: unknown;
}

const UNKNOWN_METHOD_JSON_RPC_CODE = -32601;

function isUnknownMethodError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const candidate = error as RpcErrorLike;
  if (
    candidate.code === UNKNOWN_METHOD_JSON_RPC_CODE ||
    candidate.code === "METHOD_NOT_FOUND"
  ) {
    return true;
  }
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return /unknown method|method not found|not supported|unsupported method/i.test(message);
}

export class MemoryEditorBridge {
  private readonly rpc: MemoryEditorRpc;
  private readonly listeners = new Set<Listener>();

  // Capture by identity: even A → B → A invalidates A's earlier operations.
  private session: { readonly key: string } | null;
  // Only the newest list can publish; track writes confirmed while it is in flight.
  private pendingList: Map<string, MemoryItem | null> | null = null;
  private items: readonly MemoryItem[] = [];
  private loading = false;
  private supported = true;
  private locked = false;
  private error: string | null = null;
  private busyIds: ReadonlySet<string> = new Set();
  private snapshot: MemoryEditorBridgeSnapshot;

  constructor(rpc: MemoryEditorRpc, sessionKey: string) {
    this.rpc = rpc;
    this.session = { key: sessionKey };
    this.snapshot = this.buildSnapshot();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  getSnapshot(): MemoryEditorBridgeSnapshot {
    return this.snapshot;
  }

  setSessionKey(key: string): void {
    if (this.session && this.session.key !== key) {
      this.resetSession(key);
    }
  }

  /** Prevent undispatched requests and discard late UI results. Sent RPCs are not aborted. */
  dispose(): void {
    this.listeners.clear();
    this.resetSession(null);
  }

  private resetSession(key: string | null): void {
    this.session = key === null ? null : { key };
    this.pendingList = null;
    this.items = [];
    this.busyIds = new Set();
    this.loading = false;
    this.error = null;
    this.emit();
  }

  setLocked(locked: boolean): void {
    if (this.locked === locked) {
      return;
    }
    this.locked = locked;
    this.emit();
  }

  clearError(): void {
    if (this.error === null) {
      return;
    }
    this.error = null;
    this.emit();
  }

  async load(category?: string): Promise<void> {
    const session = this.session;
    if (!session) {
      return;
    }
    if (this.locked) {
      this.error = LOCKED_ERROR;
      this.emit();
      return;
    }
    const confirmed = new Map<string, MemoryItem | null>();
    this.pendingList = confirmed;
    this.loading = true;
    this.error = null;
    this.emit();
    // A synchronous subscriber may navigate or start a different load before dispatch.
    if (this.pendingList !== confirmed) {
      return;
    }
    if (this.locked) {
      this.pendingList = null;
      this.loading = false;
      this.error = LOCKED_ERROR;
      this.emit();
      return;
    }
    try {
      const response = await this.rpc.request<ListMemoryResponse>(MEMORY_RPC_METHOD, {
        sessionKey: session.key,
        action: "list",
        ...(category ? { category } : {}),
      });
      if (this.pendingList !== confirmed) {
        return;
      }
      const rows = new Map(response.items.map((item) => [item.id, item]));
      for (const [id, item] of confirmed) {
        if (item && (!category || item.category === category)) {
          rows.set(id, item);
        } else {
          rows.delete(id);
        }
      }
      this.items = [...rows.values()];
      this.pendingList = null;
      this.loading = false;
      this.emit();
    } catch (error) {
      if (this.pendingList !== confirmed) {
        return;
      }
      this.pendingList = null;
      this.loading = false;
      if (isUnknownMethodError(error)) {
        this.supported = false;
        this.error = UNSUPPORTED_ERROR;
      } else {
        this.error = LOAD_FAILED_ERROR;
      }
      this.emit();
    }
  }

  async editItem(id: string, nextText: string): Promise<void> {
    const session = this.session;
    if (!session) {
      return;
    }
    if (this.locked) {
      this.error = LOCKED_ERROR;
      this.emit();
      return;
    }
    if (!this.supported) {
      this.error = UNSUPPORTED_ERROR;
      this.emit();
      return;
    }
    const trimmed = nextText.trim();
    if (trimmed.length === 0) {
      this.error = EMPTY_TEXT_ERROR;
      this.emit();
      return;
    }
    if (trimmed.length > MAX_MEMORY_TEXT_LENGTH) {
      this.error = TEXT_TOO_LONG_ERROR;
      this.emit();
      return;
    }
    if (!this.beginWrite(id)) {
      return;
    }
    try {
      const response = await this.rpc.request<ItemMemoryResponse>(MEMORY_RPC_METHOD, {
        sessionKey: session.key,
        action: "edit",
        id,
        text: trimmed,
      });
      if (session !== this.session) {
        return;
      }
      this.replaceItem(response.item);
      this.setBusy(id, false);
      this.emit();
    } catch {
      if (session !== this.session) {
        return;
      }
      this.setBusy(id, false);
      this.error = EDIT_FAILED_ERROR;
      this.emit();
    }
  }

  async togglePin(id: string, pinned: boolean): Promise<void> {
    const session = this.session;
    if (!session) {
      return;
    }
    if (this.locked) {
      this.error = LOCKED_ERROR;
      this.emit();
      return;
    }
    if (!this.supported) {
      this.error = UNSUPPORTED_ERROR;
      this.emit();
      return;
    }
    if (!this.beginWrite(id)) {
      return;
    }
    try {
      const response = await this.rpc.request<ItemMemoryResponse>(MEMORY_RPC_METHOD, {
        sessionKey: session.key,
        action: "pin",
        id,
        pinned,
      });
      if (session !== this.session) {
        return;
      }
      this.replaceItem(response.item);
      this.setBusy(id, false);
      this.emit();
    } catch {
      if (session !== this.session) {
        return;
      }
      this.setBusy(id, false);
      this.error = PIN_FAILED_ERROR;
      this.emit();
    }
  }

  async deleteItem(id: string): Promise<void> {
    const session = this.session;
    if (!session) {
      return;
    }
    if (this.locked) {
      this.error = LOCKED_ERROR;
      this.emit();
      return;
    }
    if (!this.supported) {
      this.error = UNSUPPORTED_ERROR;
      this.emit();
      return;
    }
    if (!this.beginWrite(id)) {
      return;
    }
    try {
      await this.rpc.request<ItemMemoryResponse>(MEMORY_RPC_METHOD, {
        sessionKey: session.key,
        action: "delete",
        id,
      });
      if (session !== this.session) {
        return;
      }
      this.removeItem(id);
      this.setBusy(id, false);
      this.emit();
    } catch {
      if (session !== this.session) {
        return;
      }
      this.setBusy(id, false);
      this.error = DELETE_FAILED_ERROR;
      this.emit();
    }
  }

  private replaceItem(item: MemoryItem): void {
    this.pendingList?.set(item.id, item);
    this.items = this.items.map((existing) => (existing.id === item.id ? item : existing));
  }

  private removeItem(id: string): void {
    this.pendingList?.set(id, null);
    this.items = this.items.filter((existing) => existing.id !== id);
  }

  private beginWrite(id: string): boolean {
    const session = this.session;
    this.setBusy(id, true);
    this.error = null;
    this.emit();
    // A subscriber can switch sessions or lock this one before dispatch.
    if (session !== this.session) {
      return false;
    }
    if (this.locked) {
      this.setBusy(id, false);
      this.error = LOCKED_ERROR;
      this.emit();
      return false;
    }
    return true;
  }

  private setBusy(id: string, busy: boolean): void {
    const next = new Set(this.busyIds);
    if (busy) {
      next.add(id);
    } else {
      next.delete(id);
    }
    this.busyIds = next;
  }

  private buildSnapshot(): MemoryEditorBridgeSnapshot {
    return {
      sessionKey: this.session?.key ?? "",
      items: this.items,
      loading: this.loading,
      supported: this.supported,
      locked: this.locked,
      error: this.error,
      busyIds: this.busyIds,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}
