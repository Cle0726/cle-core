/**
 * Queue steering & retry recovery for the composer's message queue bar.
 *
 * Ported from the legacy `laolao-queue-steer.js` injection. While the chat
 * pane is busy, the native control-ui composer leaves submitted text as a
 * `chatQueue` item on the pane. This module never rewrites the pane's own
 * send handler and never sends a chat message itself: it only waits for the
 * native queue item to appear and then asks the pane's own
 * `steerQueuedChatMessage` / native queue methods to continue processing it.
 * Native submission de-duplication, attachment handling, persistence and
 * reconnect retry remain the single authoritative path.
 *
 * All host integration (the queue-delivery recovery bridge, repaint
 * notifications, DOM event wiring, and any polling) is supplied by the
 * caller through typed dependency injection. Nothing in this module runs on
 * import or on construction; every side effect happens inside an explicitly
 * invoked method.
 */

export type ChatQueueItemKind = "queued" | "steered" | string;

export interface ChatQueueItem {
  id: string;
  sessionKey?: string;
  kind?: ChatQueueItemKind;
  text?: string;
  createdAt?: number;
  sendAttempts?: number;
  sendState?: string;
  sendError?: string;
  pendingRunId?: string;
  sendRunId?: string;
  sendRequestStartedAtMs?: number;
  queueMode?: string;
}

export interface ChatPaneState {
  chatQueue?: ChatQueueItem[];
  chatRunId?: string;
  chatSending?: boolean;
  chatStream?: unknown;
  sessionKey?: string;
  currentSessionId?: string;
  connected?: boolean;
  chatMessages?: unknown[];
  requestUpdate?: () => void;
}

export interface ChatPane extends HTMLElement {
  state?: ChatPaneState;
  controller?: Record<string, unknown>;
  chatController?: Record<string, unknown>;
  requestUpdate?: () => void;
}

export interface SteerReceipt {
  status?: string;
  runId?: string;
}

export type NativeQueueMethod = (
  id: string,
) => Promise<SteerReceipt | undefined> | SteerReceipt | undefined;

export type SteerOutcomeState =
  | "gone"
  | "superseded"
  | "unconfirmed"
  | "delivered"
  | "queued"
  | "retained"
  | "steered";

export interface SteerOutcome {
  state: SteerOutcomeState;
}

export interface SteerOptions {
  automatic?: boolean;
}

export type FollowUpMode = "steer" | "queue";

export interface QueueRecoveryBridge {
  isDelivered?: (item: ChatQueueItem, messages: unknown[]) => boolean;
  recover?: (pane: ChatPane, reason: string) => Promise<unknown>;
  pruneDelivered?: (pane: ChatPane) => Promise<string[] | undefined>;
}

export interface QueueSteerControllerOptions {
  /** Surfaces a user-facing toast/snackbar message. Defaults to a no-op. */
  notify?: (message: string) => void;
  /** Bridges queue delivery recovery and pruning (K6-1 contract). */
  onQueueRecovery?: QueueRecoveryBridge;
  /** Bridges a chat-pane repaint/refresh (K6-1 contract). */
  onRefreshCurrentChat?: (pane: ChatPane) => void;
  /**
   * When false, `setFollowUpMode` / `syncQueueControls` keep the follow-up
   * state but never create the toggle or touch pane classes/datasets: a native
   * renderer draws them from `resolveFollowUpMode` instead. Defaults to true.
   */
  renderDomControls?: boolean;
}

/** Legacy `laolao-queue-steer.js` queue-row status label. */
export function queueRowLabel(item: Pick<ChatQueueItem, "kind" | "sendState">): string {
  if (item.kind === "steered") {
    return "确认追加中";
  }
  if (item.sendState === "unconfirmed") {
    return "送达待确认";
  }
  return item.sendState === "failed" ? "发送失败" : "结束后发送";
}

export interface FollowUpToggleCopy {
  label: string;
  ariaLabel: string;
  title: string;
  pressed: boolean;
}

/**
 * Follow-up toggle copy (label, aria-label, title) for a mode, verbatim from
 * the legacy injection: the button says「结束后发」while the queue row and
 * toasts say「结束后发送」. K6 is a faithful port; unifying the wording is a
 * separate ticket (#468 re-review ruling).
 */
export function followUpToggleCopy(mode: FollowUpMode): FollowUpToggleCopy {
  return mode === "queue"
    ? {
        label: "结束后发",
        ariaLabel: "当前：结束后发（点击切换为立即追加）",
        title: "当前发送方式：本轮结束后发。点此切换为立即追加。",
        pressed: true,
      }
    : {
        label: "立即追加",
        ariaLabel: "当前：立即追加（点击切换为结束后发）",
        title: "当前发送方式：立即追加。输入后按 Enter 或点发送；点此切换为结束后发。",
        pressed: false,
      };
}

interface QueueSessionScope {
  state: ChatPaneState | undefined;
  sessionKey: string | undefined;
  sessionId: string | undefined;
}

function captureScope(pane: ChatPane): QueueSessionScope {
  const state = pane.state;
  return { state, sessionKey: state?.sessionKey, sessionId: state?.currentSessionId };
}

function scopeMatches(pane: ChatPane, scope: QueueSessionScope): boolean {
  return (
    pane.state === scope.state &&
    pane.state?.sessionKey === scope.sessionKey &&
    pane.state?.currentSessionId === scope.sessionId
  );
}

interface PendingSteerTicket {
  scope: QueueSessionScope;
  runId: string | undefined;
  text: string;
  ids: Set<string>;
  startedAt: number;
  attempts: number;
}

interface ReceiptCheck {
  scope: QueueSessionScope;
  at: number;
  promise: Promise<string[]> | null;
}

const ACCEPTED_STATUSES = new Set(["ok", "accepted", "in_flight", "started"]);
const IN_FLIGHT_SEND_STATES = new Set([
  "sending",
  "submitting",
  "waiting-model",
  "unconfirmed",
  "held",
  "delivery-unknown",
]);
const INCLUDED_FOLLOW_UP_MODES = new Set([
  "chat",
  "main",
  "project",
  "thinking",
  "learning",
  "unrestricted",
]);
const EXCLUDED_SEND_BUTTON_CLASSES = [
  "chat-send-btn--stop",
  "chat-send-btn--voice",
  "chat-send-btn--laolao-dictation",
  "chat-send-btn--queue",
];
const EXCLUDED_TOGGLE_BUTTON_CLASSES = [
  "chat-send-btn--stop",
  "chat-send-btn--voice",
  "chat-send-btn--laolao-dictation",
];
const DEFAULT_UNCONFIRMED_ERROR = "送达未确认，请核对聊天记录后再重试。";
const SUPPORTED_QUEUE_SESSION_RE = /^agent:(?:main|project|thinking|learning|unrestricted):/;
const METRE_SESSION_RE = /^agent:metre:/;

// The native busy queue allocates its future send ID and timestamp before
// sending anything. This treats that exact untouched state as queued; an ID
// by itself is not a receipt or an in-flight submission. The native cards
// for the metre session behave the same way (they are just never offered
// the queue/append toggle).
export function nativeQueueItemInFlight(item: ChatQueueItem | null | undefined): boolean {
  const reservedOnly =
    (SUPPORTED_QUEUE_SESSION_RE.test(String(item?.sessionKey ?? "")) ||
      METRE_SESSION_RE.test(String(item?.sessionKey ?? ""))) &&
    item?.sendAttempts === 0 &&
    !item?.sendState &&
    !item?.pendingRunId &&
    !item?.sendRequestStartedAtMs &&
    item?.queueMode !== "steer" &&
    item?.kind !== "steered";
  if (reservedOnly) {
    return false;
  }
  return Boolean(
    item?.kind === "steered" ||
    item?.sendRunId ||
    item?.pendingRunId ||
    item?.sendRequestStartedAtMs ||
    item?.queueMode === "steer" ||
    IN_FLIGHT_SEND_STATES.has(String(item?.sendState)),
  );
}

export function matchesQueueItemSession(
  item: ChatQueueItem,
  sessionKey: string | undefined,
): boolean {
  return !item.sessionKey || item.sessionKey === sessionKey;
}

export class QueueSteerController {
  private readonly notify: (message: string) => void;
  private readonly recoveryBridge: QueueRecoveryBridge | undefined;
  private readonly refreshCurrentChat: ((pane: ChatPane) => void) | undefined;
  private readonly renderDomControls: boolean;

  private readonly steeringByPane = new WeakMap<
    ChatPane,
    { scope: QueueSessionScope; pending: Map<string, Promise<SteerOutcome>> }
  >();
  private readonly pendingByPane = new WeakMap<ChatPane, PendingSteerTicket[]>();
  private readonly followUpModeByPane = new WeakMap<
    ChatPane,
    QueueSessionScope & { mode: FollowUpMode }
  >();
  private readonly receiptChecks = new WeakMap<ChatPane, ReceiptCheck>();

  constructor(options: QueueSteerControllerOptions = {}) {
    this.notify = options.notify ?? (() => {});
    this.recoveryBridge = options.onQueueRecovery;
    this.refreshCurrentChat = options.onRefreshCurrentChat;
    this.renderDomControls = options.renderDomControls ?? true;
  }

  /** Resolves the chat pane an Enter/click event was dispatched within. */
  paneForEvent(event: Event): ChatPane | null {
    const path = event.composedPath();
    const fromPath = path.find(
      (node) => (node as Element).tagName?.toLowerCase?.() === "openclaw-chat-pane",
    );
    if (fromPath) {
      return fromPath as ChatPane;
    }
    const target = event.target as Element | null;
    const fromTarget = target?.closest("openclaw-chat-pane") ?? null;
    if (fromTarget) {
      return fromTarget as ChatPane;
    }
    const panes = document.querySelectorAll("openclaw-chat-pane");
    return panes.length === 1 ? (panes[0] as ChatPane) : null;
  }

  // The native composer lives in a shadow root in current control-ui builds.
  // At document capture phase event.target is retargeted to the chat pane, so
  // this inspects composedPath() instead of assuming closest() can see the
  // textarea.
  private pathMatch(event: Event, selector: string): Element | null {
    const path = event.composedPath();
    const matched = path.find((node) => (node as Element).matches?.(selector));
    if (matched) {
      return matched as Element;
    }
    const target = event.target as Element | null;
    return target?.closest(selector) ?? null;
  }

  private composerForEvent(event: Event): HTMLTextAreaElement | null {
    return this.pathMatch(
      event,
      ".agent-chat__composer-combobox textarea",
    ) as HTMLTextAreaElement | null;
  }

  private queueFor(pane: ChatPane | null | undefined): ChatQueueItem[] {
    const queue = pane?.state?.chatQueue;
    return Array.isArray(queue) ? queue : [];
  }

  // Current control-ui exposes queue actions on its state/controller object,
  // while a few older builds proxy them onto the custom element. This
  // resolves the public native action rather than assuming either shape, and
  // never recreates its chat.send protocol.
  nativeQueueMethod(pane: ChatPane | null | undefined, name: string): NativeQueueMethod | null {
    for (const owner of [pane, pane?.state, pane?.controller, pane?.chatController]) {
      const candidate = (owner as Record<string, unknown> | undefined)?.[name];
      if (typeof candidate === "function") {
        return (candidate as NativeQueueMethod).bind(owner);
      }
    }
    return null;
  }

  private paneBusy(pane: ChatPane | null | undefined): boolean {
    const state = pane?.state;
    if (state?.chatRunId || state?.chatSending || state?.chatStream) {
      return true;
    }
    const stop = pane?.querySelector(".chat-send-btn--stop") as HTMLElement | null;
    return Boolean(stop && stop.offsetParent !== null);
  }

  private requestPaint(pane: ChatPane | null | undefined): void {
    pane?.state?.requestUpdate?.();
    pane?.requestUpdate?.();
    if (pane) {
      this.refreshCurrentChat?.(pane);
    }
  }

  private static normalizedText(value: unknown): string {
    return String(value ?? "").trim();
  }

  private static supportedQueueSession(key: unknown): boolean {
    return SUPPORTED_QUEUE_SESSION_RE.test(String(key ?? ""));
  }

  private sameSession(
    pane: ChatPane | null | undefined,
    item: ChatQueueItem | null | undefined,
  ): boolean {
    return item != null && matchesQueueItemSession(item, pane?.state?.sessionKey);
  }

  private itemFor(
    pane: ChatPane | null | undefined,
    id: string | null | undefined,
  ): ChatQueueItem | null {
    return (
      this.queueFor(pane).find((item) => item?.id === id && this.sameSession(pane, item)) ?? null
    );
  }

  // A queued card is already the recoverable source of the user's text.
  // Copying it into the composer as well would make Enter submit a second
  // copy.
  private restoreOrKeep(_pane: ChatPane, _item: ChatQueueItem, reason?: string): false {
    this.notify(reason || "暂时没能确认送达，原文已保留在消息卡片里。");
    return false;
  }

  makeQueuedAgain(pane: ChatPane, id: string): ChatQueueItem | null {
    const state = pane.state;
    const item = this.itemFor(pane, id);
    if (!state || !item) {
      return null;
    }
    // An accepted steer cannot be taken back locally. Re-queueing it would
    // send the same instruction again after the current run ends.
    if (nativeQueueItemInFlight(item)) {
      return null;
    }
    state.chatQueue = this.queueFor(pane).map((entry) =>
      entry === item
        ? Object.assign({}, entry, {
            kind: "queued",
            pendingRunId: undefined,
            sendState: undefined,
            sendError: undefined,
          })
        : entry,
    );
    this.requestPaint(pane);
    return this.itemFor(pane, id);
  }

  private locallyDelivered(pane: ChatPane, item: ChatQueueItem): boolean {
    const delivered = this.recoveryBridge?.isDelivered;
    if (typeof delivered !== "function") {
      return false;
    }
    try {
      return delivered(item, pane.state?.chatMessages ?? []);
    } catch {
      return false;
    }
  }

  // `steerQueuedChatMessage()` has one awkward native race: terminal handling
  // can remove its pending card before the steer RPC returns `timeout`. This
  // keeps a copy as unconfirmed until delivery is visible. An ambiguous
  // timeout is never permission to send a second copy automatically.
  restoreMissingQueuedItem(pane: ChatPane, original: ChatQueueItem | null): ChatQueueItem | null {
    const state = pane.state;
    if (!state || !original || !this.sameSession(pane, original)) {
      return null;
    }
    const existing = this.itemFor(pane, original.id);
    if (existing) {
      return existing;
    }
    state.chatQueue = [
      ...this.queueFor(pane),
      {
        ...original,
        kind: "queued",
        pendingRunId: undefined,
        sendState: "unconfirmed",
        sendError: DEFAULT_UNCONFIRMED_ERROR,
      },
    ];
    this.requestPaint(pane);
    return this.itemFor(pane, original.id);
  }

  private async queueRecovery(pane: ChatPane, reason: string): Promise<unknown> {
    const recover = this.recoveryBridge?.recover;
    if (typeof recover !== "function") {
      return null;
    }
    try {
      return await recover(pane, reason);
    } catch {
      return null;
    }
  }

  async pruneDelivered(pane: ChatPane, force = false): Promise<string[]> {
    const prune = this.recoveryBridge?.pruneDelivered;
    if (typeof prune !== "function") {
      return [];
    }
    const idsToCheck = new Set(
      this.queueFor(pane)
        .filter((item) => this.sameSession(pane, item) && nativeQueueItemInFlight(item))
        .map((item) => item.id),
    );
    if (idsToCheck.size === 0) {
      return [];
    }
    const existing = this.receiptChecks.get(pane);
    const previous = existing && scopeMatches(pane, existing.scope) ? existing : undefined;
    if (previous?.promise) {
      return previous.promise;
    }
    if (!force && previous && Date.now() - previous.at < 1000) {
      return [];
    }
    const check: ReceiptCheck = { scope: captureScope(pane), at: Date.now(), promise: null };
    this.receiptChecks.set(pane, check);
    check.promise = Promise.resolve()
      .then(() => (scopeMatches(pane, check.scope) ? prune(pane) : []))
      .then((ids) => {
        if (!scopeMatches(pane, check.scope)) {
          return [];
        }
        const confirmed = Array.isArray(ids)
          ? [...new Set(ids.filter((id) => idsToCheck.has(id)))]
          : [];
        if (confirmed.length) {
          this.notify("已追加到当前任务。");
        }
        return confirmed;
      })
      .catch(() => [] as string[])
      .finally(() => {
        check.promise = null;
      });
    return check.promise;
  }

  private async settleFallback(pane: ChatPane, id: string, reason: string): Promise<void> {
    const scope = captureScope(pane);
    // Unknown delivery is not proof that sending failed. Only confirmed
    // unsent cards may enter the ordinary retry path.
    if (this.itemFor(pane, id)?.sendState !== "unconfirmed") {
      await this.queueRecovery(pane, reason);
    }
    // Native retry can be asynchronous. This keeps the original card as the
    // one recoverable source, including after a failure or disconnect.
    if (!scopeMatches(pane, scope)) {
      return;
    }
    setTimeout(() => {
      if (!scopeMatches(pane, scope)) {
        return;
      }
      const item = this.itemFor(pane, id);
      if (!item) {
        return;
      }
      if (item.sendState === "failed" || pane.state?.connected === false) {
        this.restoreOrKeep(pane, item);
      }
    }, 500);
  }

  private async performSteer(
    pane: ChatPane,
    id: string,
    { automatic = false }: SteerOptions = {},
  ): Promise<SteerOutcome> {
    const original = this.itemFor(pane, id);
    if (!original) {
      return { state: "gone" };
    }
    const scope = captureScope(pane);
    const state = scope.state;
    const currentScope = (): boolean => scopeMatches(pane, scope);

    if (nativeQueueItemInFlight(original)) {
      await this.pruneDelivered(pane, true);
      if (!currentScope()) {
        return { state: "superseded" };
      }
      return { state: this.itemFor(pane, id) ? "unconfirmed" : "delivered" };
    }

    // The delegated action only accepts an ID. Do not send it a key shared
    // by a different record, even if the visible card itself is scoped.
    if (this.queueFor(pane).some((entry) => entry !== original && entry.id === id)) {
      return { state: "retained" };
    }
    const runId = state?.chatRunId;
    const steer = this.nativeQueueMethod(pane, "steerQueuedChatMessage");
    if (!runId || !steer) {
      if (automatic) {
        this.notify("这轮结束后发送。");
      }
      await this.settleFallback(pane, id, "no-tracked-run");
      return { state: currentScope() ? "queued" : "superseded" };
    }

    let receipt: SteerReceipt | undefined;
    try {
      receipt = await steer(id);
    } catch {
      // Older bundles surface transport failures by throwing, newer ones
      // leave the original queued item in place. Both converge through this
      // branch.
    }
    if (!currentScope()) {
      return { state: "superseded" };
    }

    const current = this.itemFor(pane, id);
    // Native transitions may clone the queued record; a different payload
    // reusing its ID is not the row that this prior request submitted.
    if (
      current &&
      (current.text !== original.text ||
        current.createdAt !== original.createdAt ||
        (original.sendRunId && current.sendRunId !== original.sendRunId))
    ) {
      return { state: "superseded" };
    }
    if (!current) {
      if (this.locallyDelivered(pane, original) || ACCEPTED_STATUSES.has(String(receipt?.status))) {
        return { state: "delivered" };
      }
      const restored = this.restoreMissingQueuedItem(pane, original);
      if (!restored) {
        this.restoreOrKeep(pane, original);
        return { state: "retained" };
      }
      if (automatic) {
        this.notify("追加的送达状态还未确认，原文已保留，请勿重复发送。");
      }
      await this.settleFallback(pane, id, "steer-race-missing-card");
      return { state: currentScope() ? "unconfirmed" : "superseded" };
    }

    const accepted = ACCEPTED_STATUSES.has(String(receipt?.status));
    if (accepted || current.kind === "steered") {
      if (current.kind !== "steered" && state) {
        state.chatQueue = this.queueFor(pane).map((item) =>
          item === current
            ? Object.assign({}, item, {
                kind: "steered",
                pendingRunId: receipt?.runId || runId,
                sendState: "unconfirmed",
              })
            : item,
        );
      }
      await this.pruneDelivered(pane, true);
      if (!currentScope()) {
        return { state: "superseded" };
      }
      this.requestPaint(pane);
      return { state: this.itemFor(pane, id) ? "steered" : "delivered" };
    }

    // 2026.10 keeps the submission in its outbox and returns void. Its
    // sending/submitting fields and idempotency key must stay intact.
    if (nativeQueueItemInFlight(current)) {
      await this.pruneDelivered(pane, true);
      if (!currentScope()) {
        return { state: "superseded" };
      }
      return { state: this.itemFor(pane, id) ? "unconfirmed" : "delivered" };
    }

    // A thrown timeout or a void result is ambiguous, even when the card
    // remained in the queue. This keeps the original exactly once and asks
    // for proof.
    if (state) {
      state.chatQueue = this.queueFor(pane).map((item) =>
        item === current
          ? Object.assign({}, item, {
              sendState: item.sendState === "failed" ? "failed" : "unconfirmed",
              sendError: item.sendError || DEFAULT_UNCONFIRMED_ERROR,
            })
          : item,
      );
    }
    this.requestPaint(pane);
    await this.pruneDelivered(pane, true);
    if (!currentScope()) {
      return { state: "superseded" };
    }
    return { state: this.itemFor(pane, id) ? "unconfirmed" : "delivered" };
  }

  steerQueued(pane: ChatPane, id: string, options: SteerOptions = {}): Promise<SteerOutcome> {
    let entry = this.steeringByPane.get(pane);
    if (!entry || !scopeMatches(pane, entry.scope)) {
      entry = { scope: captureScope(pane), pending: new Map() };
      this.steeringByPane.set(pane, entry);
    }
    const pending = entry.pending;
    const existing = pending.get(id);
    if (existing) {
      return existing;
    }
    const promise = this.performSteer(pane, id, options).finally(() => pending.delete(id));
    pending.set(id, promise);
    return promise;
  }

  scheduleDefaultSteer(pane: ChatPane | null, text: string): void {
    if (!pane || !this.paneBusy(pane) || !QueueSteerController.normalizedText(text)) {
      return;
    }
    const scope = captureScope(pane);
    const pending = this.pendingByPane.get(pane) ?? [];
    const startedAt = Date.now();
    const ticket: PendingSteerTicket = {
      scope,
      runId: scope.state?.chatRunId,
      text: QueueSteerController.normalizedText(text),
      ids: new Set(this.queueFor(pane).map((item) => item?.id)),
      startedAt,
      attempts: 0,
    };
    // A click/keypress can be observed twice while a component remounts. This
    // keeps the one short-lived intent, but allows intentionally repeated
    // messages.
    if (
      pending.some(
        (entry) =>
          scopeMatches(pane, entry.scope) &&
          entry.runId === ticket.runId &&
          entry.text === ticket.text &&
          startedAt - entry.startedAt < 300,
      )
    ) {
      return;
    }
    pending.push(ticket);
    this.pendingByPane.set(pane, pending);

    const observe = (): void => {
      ticket.attempts += 1;
      // The queue item belongs to the run active when Enter/click was seen.
      // A later run in the same session must never receive this ticket.
      if (!scopeMatches(pane, scope) || pane.state?.chatRunId !== ticket.runId) {
        this.pendingByPane.set(
          pane,
          (this.pendingByPane.get(pane) ?? []).filter((entry) => entry !== ticket),
        );
        return;
      }
      const item = this.queueFor(pane).find(
        (entry) =>
          Boolean(entry) &&
          !ticket.ids.has(entry.id) &&
          this.sameSession(pane, entry) &&
          QueueSteerController.normalizedText(entry.text) === ticket.text,
      );
      if (item) {
        this.pendingByPane.set(
          pane,
          (this.pendingByPane.get(pane) ?? []).filter((entry) => entry !== ticket),
        );
        void this.steerQueued(pane, item.id, { automatic: true });
        return;
      }
      if (ticket.attempts < 30 && pane.isConnected && this.paneBusy(pane)) {
        setTimeout(observe, 25);
        return;
      }
      this.pendingByPane.set(
        pane,
        (this.pendingByPane.get(pane) ?? []).filter((entry) => entry !== ticket),
      );
    };
    // This lets the native event handler create the queue item first, which
    // also lets its chatSubmitGuards reject a duplicate before anything here
    // touches the queue.
    setTimeout(observe, 0);
  }

  private sendButton(event: Event): HTMLButtonElement | null {
    const button = this.pathMatch(event, ".chat-send-btn") as HTMLButtonElement | null;
    if (!button || button.disabled || button.hasAttribute("disabled")) {
      return null;
    }
    if (EXCLUDED_SEND_BUTTON_CLASSES.some((name) => button.classList.contains(name))) {
      return null;
    }
    return button;
  }

  private visibleQueueFor(pane: ChatPane): ChatQueueItem[] {
    return this.queueFor(pane).filter(
      (item) =>
        this.sameSession(pane, item) &&
        !["sending", "submitting"].includes(String(item?.sendState)),
    );
  }

  private queueSteerButton(event: Event): HTMLButtonElement | null {
    const button = this.pathMatch(event, ".chat-queue__steer") as HTMLButtonElement | null;
    if (!button || button.disabled || button.hasAttribute("disabled")) {
      return null;
    }
    return button;
  }

  private queueItemIdForRow(pane: ChatPane | null, row: Element | null): string | null {
    if (!pane || !row) {
      return null;
    }
    const el = row as HTMLElement;
    const direct = el.getAttribute("data-chat-queue-item") || el.dataset.pinkieQueueId;
    if (direct) {
      return this.itemFor(pane, direct) ? direct : null;
    }
    const visible = this.visibleQueueFor(pane);
    const rows = Array.from(pane.querySelectorAll(".chat-queue__item"));
    const index = rows.indexOf(row);
    return index >= 0 && index < visible.length ? (visible[index]?.id ?? null) : null;
  }

  /** True when the pane's session is offered the steer/queue follow-up toggle. */
  isIncludedModePane(pane: ChatPane | null): boolean {
    const key = String(pane?.state?.sessionKey ?? "");
    if (key) {
      return QueueSteerController.supportedQueueSession(key);
    }
    const mode = document.documentElement.getAttribute("data-laolao-mode") ?? "";
    return !mode || INCLUDED_FOLLOW_UP_MODES.has(mode);
  }

  getFollowUpMode(pane: ChatPane | null): FollowUpMode {
    const entry = pane ? this.followUpModeByPane.get(pane) : undefined;
    return pane && entry?.mode === "queue" && scopeMatches(pane, entry) ? "queue" : "steer";
  }

  /**
   * The pane's effective follow-up mode, after the legacy reset rules: a
   * "queue" choice is dropped once the session changes or the run ends. Pure
   * state — never touches the DOM, so a native renderer can call it per render.
   */
  resolveFollowUpMode(pane: ChatPane | null): FollowUpMode {
    if (!pane) {
      return "steer";
    }
    const busy = this.paneBusy(pane);
    const entry = this.followUpModeByPane.get(pane);
    if (entry && !scopeMatches(pane, entry)) {
      this.followUpModeByPane.delete(pane);
    }
    if (!busy && this.followUpModeByPane.has(pane)) {
      this.followUpModeByPane.delete(pane);
    }
    return busy ? this.getFollowUpMode(pane) : "steer";
  }

  private syncPaneFollowUpControls(pane: ChatPane): void {
    if (!this.isIncludedModePane(pane)) {
      return;
    }
    const mode = this.resolveFollowUpMode(pane);
    if (!this.renderDomControls) {
      return;
    }
    const busy = this.paneBusy(pane);
    if (pane.dataset.pinkieFollowupMode !== mode) {
      pane.dataset.pinkieFollowupMode = mode;
    }

    const actions = pane.querySelector(".agent-chat__composer-actions") as HTMLElement | null;
    if (actions) {
      let toggle = actions.querySelector(".laolao-followup-mode-btn") as HTMLButtonElement | null;
      if (!toggle && busy) {
        toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "laolao-followup-mode-btn";
        toggle.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.toggleFollowUpMode(pane);
        });
        actions.append(toggle);
      }
      if (toggle && toggle.dataset.pinkieFollowupMode !== mode) {
        const copy = followUpToggleCopy(mode);
        toggle.dataset.pinkieFollowupMode = mode;
        toggle.dataset.pinkieFollowupLabel = copy.label;
        toggle.setAttribute("aria-pressed", copy.pressed ? "true" : "false");
        toggle.setAttribute("aria-label", copy.ariaLabel);
        toggle.setAttribute("title", copy.title);
      }
    }

    const shouldQueue = busy && mode === "queue";
    pane.querySelectorAll(".chat-send-btn").forEach((btn) => {
      const el = btn as HTMLElement;
      if (EXCLUDED_TOGGLE_BUTTON_CLASSES.some((name) => el.classList.contains(name))) {
        return;
      }
      if (el.classList.contains("chat-send-btn--queue") !== shouldQueue) {
        el.classList.toggle("chat-send-btn--queue", shouldQueue);
      }
    });
  }

  setFollowUpMode(pane: ChatPane | null, mode: FollowUpMode): FollowUpMode {
    if (!pane) {
      return "steer";
    }
    const next: FollowUpMode =
      mode === "queue" && this.isIncludedModePane(pane) ? "queue" : "steer";
    if (next === "queue") {
      this.followUpModeByPane.set(pane, {
        mode: "queue",
        ...captureScope(pane),
      });
    } else {
      this.followUpModeByPane.delete(pane);
    }
    this.syncPaneFollowUpControls(pane);
    return next;
  }

  toggleFollowUpMode(pane: ChatPane): FollowUpMode {
    const next: FollowUpMode = this.getFollowUpMode(pane) === "queue" ? "steer" : "queue";
    const applied = this.setFollowUpMode(pane, next);
    this.notify(applied === "queue" ? "已切换为本轮结束后发送。" : "已切换为立即追加到当前任务。");
    return applied;
  }

  /**
   * Entry point for a document-level keydown capture listener the caller
   * installs. Steers the default-submit path (plain Enter) into the queue
   * when the pane is busy and follow-up mode is 'steer'.
   */
  handleKeydown(event: KeyboardEvent): void {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey
    ) {
      return;
    }
    const pane = this.paneForEvent(event);
    if (this.getFollowUpMode(pane) === "queue") {
      return;
    }
    const input = this.composerForEvent(event);
    if (input?.value) {
      this.scheduleDefaultSteer(pane, input.value);
    }
  }

  /**
   * Entry point for a document-level click capture listener the caller
   * installs. Handles both the per-row queue 'steer now' button and the
   * default send button's steer-on-busy path.
   */
  handleClick(event: MouseEvent): void {
    const steerBtn = this.queueSteerButton(event);
    if (steerBtn) {
      const pane = this.paneForEvent(event);
      if (!this.isIncludedModePane(pane)) {
        return;
      }
      const row =
        this.pathMatch(event, ".chat-queue__item") ?? steerBtn.closest(".chat-queue__item");
      const id = this.queueItemIdForRow(pane, row);
      if (pane && id) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        void this.steerQueued(pane, id, { automatic: false });
      }
      return;
    }

    const button = this.sendButton(event);
    if (!button) {
      return;
    }
    const pane = this.paneForEvent(event);
    if (this.getFollowUpMode(pane) === "queue") {
      return;
    }
    const input =
      this.composerForEvent(event) ||
      (pane?.querySelector(
        ".agent-chat__composer-combobox textarea",
      ) as HTMLTextAreaElement | null) ||
      (document.querySelector(
        ".agent-chat__composer-combobox textarea",
      ) as HTMLTextAreaElement | null);
    if (input?.value) {
      this.scheduleDefaultSteer(pane, input.value);
    }
  }

  /**
   * Re-derives every pane's queue-row labels and follow-up controls from
   * current state. The caller is responsible for invoking this whenever the
   * queue DOM may have changed (e.g. its own render tick or polling timer).
   */
  syncQueueControls(): void {
    const panes = document.querySelectorAll("openclaw-chat-pane") as NodeListOf<ChatPane>;
    for (const pane of panes) {
      void this.pruneDelivered(pane);
      this.syncPaneFollowUpControls(pane);
      if (!this.renderDomControls) {
        continue;
      }
      const visible = this.visibleQueueFor(pane);
      const rows = pane.querySelectorAll(".chat-queue__item");
      rows.forEach((row, index) => {
        const el = row as HTMLElement;
        const id = el.getAttribute("data-chat-queue-item");
        const item = id
          ? visible.find((entry) => entry.id === id)
          : rows.length === visible.length
            ? visible[index]
            : undefined;
        if (!item) {
          return;
        }
        el.dataset.pinkieQueueId = item.id;
        el.dataset.pinkieQueueLabel = queueRowLabel(item);
        el.querySelector(".chat-queue__pinkie-defer")?.remove();
      });
    }
  }

  /**
   * Starts a caller-owned polling loop that periodically prunes delivered
   * queue entries and refreshes follow-up controls: a durable receipt may
   * arrive while a run stays active even though the queue DOM never changes
   * on its own. Returns a stop function; nothing here starts automatically.
   */
  startPolling(intervalMs = 1000): () => void {
    const handle = setInterval(() => this.syncQueueControls(), intervalMs);
    return () => clearInterval(handle);
  }
}
