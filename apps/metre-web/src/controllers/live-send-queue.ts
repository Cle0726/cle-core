// K8-3 2.8 运行中排队（live）：会话在跑时，composer 提交的消息不直接 `chat.send`，而是停在
// 客户端队列里，显示在 composer 上方，可重排 / 删除 / 取回编辑 / 立即插入（steer）；上一轮
// 结束后才发下一条。
//
// 为什么在客户端排：网关的 `chat.send` 没有排队方式字段（schema 是 additionalProperties:
// false），运行中收到的消息由服务端自己塞进 followup 队列，客户端既看不到也不能重排。所以这里
// 只在会话空闲时才发队首；steer 走 `chat.send`（服务端此时会把它排进 followup）+
// `queued-message.promote-to-steer`（按原文把它从 followup 提成当前 run 的 steer）。
//
// 调度规则（每个会话独立）：
//   - 一个会话同一时刻最多一条在途（`inFlight`）：发出前同步置位，`chat.send` 落地并且其后的一次
//     `sessions.list` 刷新回来之后才清掉，所以抖动重连连续触发 `pump()` 也只会发一条。
//   - 只有 `canDispatch()`（已连接且未锁屏）、会话不在跑（`isSessionBusy`）、未暂停时才发队首。
//   - 断连导致的失败（发前未连，或请求在途时 socket 断开；由 `isDisconnectedError` 判，live 里按
//     `GatewayConnectionError` 的 code）：原样放回队首，等重连后的 `pump()` 用同一个
//     idempotencyKey 再发（不标失败、不暂停）。
//   - 其他失败：放回队首、标 `sendState: "failed"` 并暂停该会话；`resume()` 清标记后续发。
//     steer 失败同样处理（条目留在原位）。steer 发送期间也算该会话的那一条在途。
//   - 用户点「停止」：暂停该会话，避免中断后队列立刻接着发；`resume()` 继续。
//   - 队列是所有会话共用的一份状态，任何操作都只改目标会话自己的数组，不会互相覆盖。
//
// 纯逻辑：不碰 DOM / 全局；网关、会话状态、重绘都经 `ports` 注入，便于单测。

import {
  canSteerQueueItem,
  editQueueItem,
  removeFromQueue,
  reorderQueue,
  type ComposerQueueItem,
} from "../state/composer-queue-store.ts";

export interface LiveSendEntry {
  readonly sessionKey: string;
  readonly text: string;
  readonly idempotencyKey: string;
}

export interface LiveSendQueuePorts {
  /** `chat.send`. Resolves once the gateway admits the turn (not when the turn ends). */
  send(entry: LiveSendEntry): Promise<unknown>;
  /** `queued-message.promote-to-steer` for the message just sent into a running session. */
  promoteToSteer(entry: { readonly sessionKey: string; readonly text: string }): Promise<unknown>;
  /** Whether `sessionKey` currently has a run in progress (from the latest sessions/board state). */
  isSessionBusy(sessionKey: string): boolean;
  /** Connected and not behind the Metre lock. */
  canDispatch(): boolean;
  /** Re-reads `sessions.list`; awaited after each send before the session counts as free again. */
  refreshSessions(): Promise<void> | void;
  /** Mints the `chat.send` idempotency key (also the run id). */
  createId(): string;
  /** Called right before a message actually goes out (optimistic echo). */
  onDispatched?(entry: LiveSendEntry): void;
  /** Queue contents / paused flags changed; the host repaints. */
  onChange?(): void;
  /** Distinguishes "not connected" rejections (requeue silently) from real failures. */
  isDisconnectedError?(error: unknown): boolean;
}

export interface LiveQueueView {
  readonly items: readonly ComposerQueueItem[];
  readonly paused: boolean;
}

export type LiveSubmitResult = "sent" | "queued";

export type LiveQueueAction = "up" | "down" | "edit" | "steer" | "remove" | "resume";

interface SessionQueue {
  items: readonly ComposerQueueItem[];
  paused: boolean;
  inFlight: boolean;
}

const EMPTY_VIEW: LiveQueueView = { items: [], paused: false };

/** Copy of `items` with the one item `id` replaced by `{ ...item, ...patch }` (same array if absent). */
function patchQueueItem(
  items: readonly ComposerQueueItem[],
  id: string,
  patch: Partial<ComposerQueueItem>,
): readonly ComposerQueueItem[] {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) {
    return items;
  }
  const next = items.slice();
  next[index] = { ...items[index]!, ...patch };
  return next;
}

export class LiveSendQueue {
  private readonly ports: LiveSendQueuePorts;
  private readonly sessions = new Map<string, SessionQueue>();

  constructor(ports: LiveSendQueuePorts) {
    this.ports = ports;
  }

  /** Sends now when the session is free and nothing is waiting ahead; otherwise queues. */
  submit(sessionKey: string, text: string): LiveSubmitResult {
    const queue = this.queueFor(sessionKey);
    const id = this.ports.createId();
    if (queue.items.length === 0 && this.isFree(sessionKey, queue)) {
      void this.dispatch(sessionKey, { id, sessionKey, text });
      return "sent";
    }
    queue.items = [...queue.items, { id, sessionKey, text }];
    this.changed();
    return "queued";
  }

  view(sessionKey: string | null): LiveQueueView {
    const queue = sessionKey ? this.sessions.get(sessionKey) : undefined;
    if (!queue || (queue.items.length === 0 && !queue.paused)) {
      return EMPTY_VIEW;
    }
    return { items: queue.items, paused: queue.paused };
  }

  /** Total queued messages across every session (for tests / diagnostics). */
  size(): number {
    let total = 0;
    for (const queue of this.sessions.values()) {
      total += queue.items.length;
    }
    return total;
  }

  reorder(sessionKey: string, id: string, direction: "up" | "down"): boolean {
    const queue = this.sessions.get(sessionKey);
    const next = queue ? reorderQueue(queue.items, id, direction) : null;
    if (!queue || next === null) {
      return false;
    }
    queue.items = next;
    this.changed();
    return true;
  }

  remove(sessionKey: string, id: string): boolean {
    const queue = this.sessions.get(sessionKey);
    if (!queue) {
      return false;
    }
    const next = removeFromQueue(queue.items, id);
    if (next === queue.items) {
      return false;
    }
    queue.items = next;
    this.settleEmpty(queue);
    this.changed();
    return true;
  }

  /** Takes `id` out of the queue and returns its text for the composer draft. */
  edit(sessionKey: string, id: string): string | null {
    const queue = this.sessions.get(sessionKey);
    const result = queue ? editQueueItem(queue.items, id) : null;
    if (!queue || result === null) {
      return null;
    }
    queue.items = result.items;
    this.settleEmpty(queue);
    this.changed();
    return result.draftText;
  }

  /**
   * Delivers `id` into the running turn right away. When the session is not running any more it
   * simply goes out as the next turn (ahead of the rest of the queue).
   */
  steer(sessionKey: string, id: string): boolean {
    const queue = this.sessions.get(sessionKey);
    const item = queue?.items.find((entry) => entry.id === id);
    if (!queue || !item || !canSteerQueueItem(item) || !this.ports.canDispatch()) {
      return false;
    }
    // One request in flight per session, steer included: otherwise a steer racing the end of the
    // turn could go out alongside the head that pump() sends next.
    if (queue.inFlight) {
      return false;
    }
    if (!this.ports.isSessionBusy(sessionKey)) {
      queue.items = removeFromQueue(queue.items, id);
      queue.paused = false;
      void this.dispatch(sessionKey, { ...item, sendState: undefined });
      return true;
    }
    queue.items = patchQueueItem(queue.items, id, { kind: "steered", sendState: undefined });
    this.changed();
    void this.deliverSteer(sessionKey, item);
    return true;
  }

  /** Stop pressed: hold the queue so the next message does not fire right after the abort. */
  pause(sessionKey: string): void {
    const queue = this.sessions.get(sessionKey);
    if (!queue || queue.items.length === 0 || queue.paused) {
      return;
    }
    queue.paused = true;
    this.changed();
  }

  resume(sessionKey: string): void {
    const queue = this.sessions.get(sessionKey);
    if (!queue) {
      return;
    }
    queue.paused = false;
    queue.items = queue.items.map((item) =>
      item.sendState === "failed" ? { ...item, sendState: undefined } : item,
    );
    this.settleEmpty(queue);
    this.changed();
    this.pump();
  }

  apply(sessionKey: string, action: LiveQueueAction, id: string | null): string | null {
    switch (action) {
      case "up":
      case "down":
        if (id) {
          this.reorder(sessionKey, id, action);
        }
        return null;
      case "remove":
        if (id) {
          this.remove(sessionKey, id);
        }
        return null;
      case "edit":
        return id ? this.edit(sessionKey, id) : null;
      case "steer":
        if (id) {
          this.steer(sessionKey, id);
        }
        return null;
      case "resume":
        this.resume(sessionKey);
        return null;
    }
    return null;
  }

  /** Sends the head of every free session's queue. Safe to call as often as state changes. */
  pump(): void {
    for (const [sessionKey, queue] of this.sessions) {
      if (!this.isFree(sessionKey, queue)) {
        continue;
      }
      const head = queue.items.find((item) => item.kind !== "steered");
      if (!head) {
        continue;
      }
      queue.items = removeFromQueue(queue.items, head.id);
      void this.dispatch(sessionKey, head);
    }
  }

  private queueFor(sessionKey: string): SessionQueue {
    let queue = this.sessions.get(sessionKey);
    if (!queue) {
      queue = { items: [], paused: false, inFlight: false };
      this.sessions.set(sessionKey, queue);
    }
    return queue;
  }

  private isFree(sessionKey: string, queue: SessionQueue): boolean {
    return (
      !queue.inFlight &&
      !queue.paused &&
      this.ports.canDispatch() &&
      !this.ports.isSessionBusy(sessionKey)
    );
  }

  /** An empty queue has nothing to hold back, so it never stays paused. */
  private settleEmpty(queue: SessionQueue): void {
    if (queue.items.length === 0) {
      queue.paused = false;
    }
  }

  private changed(): void {
    try {
      this.ports.onChange?.();
    } catch {
      // A repaint failure must never break the queue.
    }
  }

  private isDisconnected(error: unknown): boolean {
    try {
      return this.ports.isDisconnectedError?.(error) ?? false;
    } catch {
      return false;
    }
  }

  /** `item` must already be out of `queue.items`; it is put back at the head on failure. */
  private async dispatch(sessionKey: string, item: ComposerQueueItem): Promise<void> {
    const queue = this.queueFor(sessionKey);
    queue.inFlight = true;
    const entry: LiveSendEntry = {
      sessionKey,
      text: String(item.text ?? item.message ?? ""),
      idempotencyKey: item.id,
    };
    this.changed();
    try {
      this.ports.onDispatched?.(entry);
    } catch {
      // An optimistic-echo failure must never block the send.
    }
    try {
      await this.ports.send(entry);
    } catch (error) {
      queue.inFlight = false;
      const restored: ComposerQueueItem = this.isDisconnected(error)
        ? { ...item, sendState: undefined }
        : { ...item, sendState: "failed" };
      queue.items = [restored, ...queue.items];
      if (restored.sendState === "failed") {
        queue.paused = true;
      }
      this.changed();
      return;
    }
    try {
      await this.ports.refreshSessions();
    } catch {
      // Keep going on a failed refresh; the next sessions.changed repaint pumps again.
    }
    queue.inFlight = false;
    this.changed();
    this.pump();
  }

  private async deliverSteer(sessionKey: string, item: ComposerQueueItem): Promise<void> {
    const queue = this.queueFor(sessionKey);
    const text = String(item.text ?? item.message ?? "");
    const entry: LiveSendEntry = { sessionKey, text, idempotencyKey: item.id };
    queue.inFlight = true;
    try {
      this.ports.onDispatched?.(entry);
    } catch {
      // An optimistic-echo failure must never block the send.
    }
    try {
      await this.ports.send(entry);
    } catch (error) {
      queue.inFlight = false;
      // Same rules as dispatch(): a lost connection leaves it queued as-is; anything else marks it
      // failed and pauses the session until resume().
      const failed = !this.isDisconnected(error);
      queue.items = patchQueueItem(queue.items, item.id, {
        kind: undefined,
        sendState: failed ? "failed" : undefined,
      });
      if (failed) {
        queue.paused = true;
      }
      this.changed();
      this.pump();
      return;
    }
    // Accepted: it now lives in the gateway's followup queue. Promotion is best-effort; when it is
    // unavailable (run already ended, collect mode) the message still runs as the next turn.
    queue.items = removeFromQueue(queue.items, item.id);
    this.settleEmpty(queue);
    this.changed();
    try {
      await this.ports.promoteToSteer({ sessionKey, text });
    } catch {
      // Same fallback as above.
    }
    queue.inFlight = false;
    this.changed();
    this.pump();
  }
}
