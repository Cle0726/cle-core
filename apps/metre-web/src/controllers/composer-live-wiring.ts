// K8-3 W5 (W5a + W5b + W5c): 独立的输入栏实连控制器（`ComposerLiveWiring`）。
// 把发送键偏好、运行中 30px 紧凑排队/取消/插话/回合结束自动出队、思考档位持久化与透传、
// chat.send 失败脱敏中文报错（runtimeError + toast），以及附件托盘/引用回复/斜杠命令
// 收拢到单一纯 TypeScript 控制器，使 `metre-app.ts` 与 `main.ts` 仅保留薄接线。
// 零 DOM 全局、零 Lit、零 any、零品牌词。

import {
  addAttachments,
  clearAttachments,
  INITIAL_ATTACHMENT_MODEL,
  removeAttachment,
  type AttachmentEntry,
  type AttachmentFile,
  type AttachmentKind,
  type AttachmentModel,
} from "../state/attachment-state.js";
import {
  canSteerQueueItem,
  queueItemInFlight,
  editQueueItem,
  removeFromQueue,
  reorderQueue,
  visibleQueueItems,
  type ComposerQueueItem,
  type QueueSendState,
} from "../state/composer-queue-store.js";
import type { StorageLike } from "../state/workspace-prefs-bridge.js";
import {
  clearQuotedReply,
  consumeQuotedReplyForSubmit,
  NO_QUOTED_REPLY,
  setQuotedReply,
  type QuotedMessage,
  type QuoteReplyState,
} from "../components/assist/quote-reply-store.js";
import type { SlashCommand } from "../components/assist/slash-menu-state.js";
import { TEMPO_TIER_ORDER, type TempoTier } from "../components/composer/composer-tempo.js";
import {
  COMPOSER_ATTACH_EVENT,
  COMPOSER_ATTACHMENT_REMOVE_EVENT,
  COMPOSER_QUOTE_CLEAR_EVENT,
  type ComposerAttachEventDetail,
  type ComposerAttachmentRemoveEventDetail,
} from "../components/composer/metre-composer-bar.js";
import {
  QUEUE_CLEAR_EVENT,
  QUEUE_RESUME_EVENT,
  QUEUE_EDIT_EVENT,
  QUEUE_REMOVE_EVENT,
  QUEUE_REORDER_EVENT,
  QUEUE_STEER_EVENT,
  type QueueEditEventDetail,
  type QueueItemEventDetail,
  type QueueReorderEventDetail,
  type QueueSessionEventDetail,
} from "../components/composer/metre-queue-strip.js";
import { MetreTempoChangeEvent, MetreTempoMenuEvent, type TempoChoice } from "../components/composer/metre-tempo-chip.js";
import {
  mapError,
  type ErrorCategory,
  type RawErrorInput,
  type UserFacingError,
} from "../components/error-boundary/error-zh-mapper.js";
import type { SendKeyPreference } from "../components/settings/settings-store.js";
import {
  DEFAULT_TOAST_DURATION_MS,
  dismissToast,
  EMPTY_TOAST_QUEUE_STATE,
  enqueueToast,
  expireToasts,
  pauseToast,
  redactToastQueueForLock,
  resumeToast,
  type ToastItem,
  type ToastQueueState,
} from "../components/toast/toast-queue-store.js";
import type { ThreadEventEnvelope } from "../transport/rpc-types.js";

import { isGatewayConnectionError } from "../transport/gateway-client.js";

export const COMPOSER_QUOTE_SET_EVENT = "metre-composer-quote-set";
export const TEMPO_DEFAULT_STORAGE_KEY = "pk.metre.tempo.tier";
export const TEMPO_SESSION_STORAGE_KEY = "pk.metre.tempo.sessions";
// Old builds mirrored every session override into TEMPO_DEFAULT_STORAGE_KEY.
const EXPLICIT_DEFAULT_STORAGE_KEY = "pk.metre.tempo.default.v2";
const MAX_STORED_SESSION_TEMPOS = 64;

export const DEFAULT_METRE_SLASH_COMMANDS: readonly SlashCommand[] = Object.freeze([
  { id: "new", label: "/new", hint: "新建会话" },
  { id: "compact", label: "/compact", hint: "压缩上下文" },
  { id: "stop", label: "/stop", hint: "停止当前任务" },
  { id: "status", label: "/status", hint: "查看会话状态" },
  { id: "help", label: "/help", hint: "命令一览" },
]);

export interface ComposerLiveRpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface ComposerLiveEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface ComposerLiveScheduler {
  setTimeout(fn: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ChatSendWireAttachment {
  readonly type: AttachmentKind;
  readonly fileName: string;
  readonly size: number;
  readonly mimeType?: string;
  readonly content?: string;
}

export interface LiveQueuedMessage extends ComposerQueueItem {
  readonly id: string;
  readonly text: string;
  readonly sessionKey: string;
  readonly kind?: "steered";
  readonly sendState?: QueueSendState;
  readonly idempotencyKey: string;
  readonly tempo?: TempoTier;
  readonly quotedReply?: QuotedMessage | null;
  readonly attachments?: readonly ChatSendWireAttachment[];
  readonly attachmentEntries?: readonly AttachmentEntry[];
}

export interface ComposerLiveState {
  readonly sendKey: SendKeyPreference;
  readonly tempoTier: TempoChoice;
  readonly queuePaused?: boolean;
  readonly queuedItems: readonly ComposerQueueItem[];
  readonly attachments: AttachmentModel;
  readonly quotedReply: QuoteReplyState;
  readonly slashCommands: readonly SlashCommand[];
}

export interface ComposerSessionSyncInput {
  readonly sessionKey: string | null;
  readonly streaming: boolean;
  readonly locked: boolean;
  readonly connected: boolean;
  readonly sendKey?: SendKeyPreference;
}

export interface ComposerSubmitInput {
  readonly sessionKey: string;
  readonly text: string;
  readonly idempotencyKey?: string;
  readonly streaming?: boolean;
}

export interface ComposerSubmitOutcome {
  readonly kind: "sent" | "queued" | "ignored";
  readonly idempotencyKey?: string;
  readonly queueItemId?: string;
}

export interface SanitizedRuntimeError {
  readonly mapped: UserFacingError;
  readonly runtimeError: RawErrorInput;
  readonly toastMessage: string;
}

export interface ComposerLiveWiringPorts {
  readonly rpc: ComposerLiveRpc;
  readonly storage: StorageLike;
  readonly refreshSessions: () => void | Promise<void>;
  readonly onChange: () => void;
  readonly onOptimisticUserMessage?: (entry: {
    readonly sessionKey: string;
    readonly text: string;
    readonly idempotencyKey: string;
  }) => void;
  readonly onRestoreDraft?: (text: string, focusOrigin?: Element) => void;
  readonly readAttachmentContent?: (file: Blob) => Promise<string | undefined>;
  readonly createId?: () => string;
  readonly now?: () => number;
  readonly scheduler?: ComposerLiveScheduler;
  readonly initialSendKey?: SendKeyPreference;
}

export function isTempoTier(value: unknown): value is TempoTier {
  return typeof value === "string" && (TEMPO_TIER_ORDER as readonly string[]).includes(value);
}

/** Converts an unknown rejection value into `RawErrorInput` without using `any`. */
export function toRawErrorInput(error: unknown): RawErrorInput {
  if (error instanceof Error) {
    const withCode = error as Error & { code?: unknown };
    const code =
      typeof withCode.code === "string" || typeof withCode.code === "number"
        ? withCode.code
        : undefined;
    return {
      name: error.name,
      message: error.message,
      ...(code !== undefined ? { code } : {}),
      ...(typeof error.stack === "string" ? { stack: error.stack } : {}),
    };
  }
  if (typeof error === "string") {
    return { message: error };
  }
  if (typeof error === "object" && error !== null) {
    const rec = error as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name : undefined;
    const code =
      typeof rec.code === "string" || typeof rec.code === "number" ? rec.code : undefined;
    const message = typeof rec.message === "string" ? rec.message : undefined;
    const stack = typeof rec.stack === "string" ? rec.stack : undefined;
    return {
      ...(name ? { name } : {}),
      ...(code !== undefined ? { code } : {}),
      ...(message ? { message } : {}),
      ...(stack ? { stack } : {}),
    };
  }
  return { message: "请求失败" };
}

function categoryCodeHint(category: ErrorCategory): number | undefined {
  switch (category) {
    case "auth-expired":
      return 401;
    case "rate-limited":
      return 429;
    case "network-timeout":
      return 408;
    case "disconnected":
    case "protocol-mismatch":
    case "unknown":
      return undefined;
  }
}

/**
 * Maps an arbitrary failure through `mapError()` and produces a pre-sanitized
 * `RawErrorInput` (no stack, no raw paths, no credentials) plus a pure Chinese
 * toast message so neither `<metre-error-card>` nor `<metre-toast>` can ever
 * leak sensitive diagnostics.
 */
export function mapToSanitizedRuntimeError(
  error: unknown,
  prefix = "发送失败",
): SanitizedRuntimeError {
  const mapped = mapError(toRawErrorInput(error));
  const code = categoryCodeHint(mapped.category);
  const runtimeError: RawErrorInput = {
    name: mapped.title,
    ...(code !== undefined ? { code } : {}),
    message: mapped.sanitizedDetail,
  };
  return {
    mapped,
    runtimeError,
    toastMessage: `${prefix}：${mapped.title}，${mapped.suggestion}`,
  };
}

/** Formats an outgoing user message with optional quoted-reply context. */
export function composeMessageWithQuote(text: string, quoted: QuotedMessage | null): string {
  const trimmed = text.trim();
  if (!quoted) {
    return trimmed;
  }
  const excerpt = quoted.excerpt.replace(/\s+/gu, " ").trim();
  if (!excerpt) {
    return trimmed;
  }
  const speaker = quoted.authorLabel?.trim();
  const header = speaker ? `> 引用 ${speaker}：${excerpt}` : `> 引用：${excerpt}`;
  return trimmed.length > 0 ? `${header}\n\n${trimmed}` : header;
}

/** Builds a schema-valid `chat.send` RPC parameter object (strict `additionalProperties: false`). */
export function buildChatSendParams(input: {
  readonly sessionKey: string;
  readonly message: string;
  readonly idempotencyKey: string;
  readonly thinking?: TempoTier;
  readonly attachments?: readonly ChatSendWireAttachment[];
}): Record<string, unknown> {
  const params: Record<string, unknown> = {
    sessionKey: input.sessionKey,
    message: input.message,
    idempotencyKey: input.idempotencyKey,
  };
  if (input.thinking !== undefined) {
    params.thinking = input.thinking;
  }
  if (input.attachments && input.attachments.length > 0) {
    params.attachments = input.attachments.map((att) => ({
      type: att.type,
      fileName: att.fileName,
      size: att.size,
      ...(att.mimeType ? { mimeType: att.mimeType } : {}),
      ...(att.content ? { content: att.content } : {}),
    }));
  }
  return params;
}

/** Projects gateway `commands.list` response onto `SlashCommand[]`, preserving defaults. */
export function projectGatewaySlashCommands(
  payload: unknown,
  defaults: readonly SlashCommand[] = DEFAULT_METRE_SLASH_COMMANDS,
): readonly SlashCommand[] {
  const result: SlashCommand[] = [];
  const seen = new Set<string>();
  const defaultById = new Map(defaults.map((cmd) => [cmd.id, cmd]));

  const pushCommand = (cmd: SlashCommand): void => {
    const cleanId = cmd.id.replace(/^\/+/, "").trim();
    if (!cleanId || /\s/.test(cleanId) || seen.has(cleanId)) {
      return;
    }
    seen.add(cleanId);
    result.push({
      id: cleanId,
      label: cmd.label.startsWith("/") ? cmd.label : `/${cleanId}`,
      ...(cmd.hint ? { hint: cmd.hint } : {}),
    });
  };

  if (typeof payload === "object" && payload !== null) {
    const rawCommands = (payload as { commands?: unknown }).commands;
    if (Array.isArray(rawCommands)) {
      for (const entry of rawCommands) {
        if (typeof entry !== "object" || entry === null) {
          continue;
        }
        const rec = entry as Record<string, unknown>;
        const rawName = typeof rec.name === "string" ? rec.name.replace(/^\/+/, "").trim() : "";
        if (!rawName || /\s/.test(rawName)) {
          continue;
        }
        const fallback = defaultById.get(rawName);
        const desc = typeof rec.description === "string" ? rec.description.trim() : "";
        const hint = fallback?.hint ?? (desc.length > 0 ? desc : undefined);
        pushCommand({
          id: rawName,
          label: `/${rawName}`,
          ...(hint ? { hint } : {}),
        });
      }
    }
  }

  for (const fallback of defaults) {
    pushCommand(fallback);
  }
  return result;
}

/** Reads a browser `Blob`/`File` into base64 without touching Node globals or overflowing stack. */
export async function readBrowserFileAsBase64(file: Blob): Promise<string | undefined> {
  if (typeof file.arrayBuffer !== "function") {
    return undefined;
  }
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const slice = bytes.subarray(offset, offset + chunkSize);
      let chunk = "";
      for (const byte of slice) {
        chunk += String.fromCharCode(byte);
      }
      binary += chunk;
    }
    return typeof btoa === "function" ? btoa(binary) : undefined;
  } catch {
    return undefined;
  }
}

function defaultCreateId(): string {
  const cryptoLike = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoLike?.randomUUID) {
    return cryptoLike.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readStorageRaw(storage: StorageLike, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageRaw(storage: StorageLike, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Best-effort persistence only.
  }
}

function readStoredSessionTempos(storage: StorageLike): Map<string, TempoTier> {
  const map = new Map<string, TempoTier>();
  const raw = readStorageRaw(storage, TEMPO_SESSION_STORAGE_KEY);
  if (!raw) {
    return map;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return map;
    }
    for (const [sessionKey, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (sessionKey.length > 0 && isTempoTier(value)) {
        map.set(sessionKey, value);
      }
    }
  } catch {
    // Ignore malformed persisted tempo map.
  }
  return map;
}

function writeStoredSessionTempos(storage: StorageLike, map: Map<string, TempoTier>): void {
  const entries = [...map.entries()].slice(-MAX_STORED_SESSION_TEMPOS);
  writeStorageRaw(storage, TEMPO_SESSION_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
}

function isTerminalTurnEvent(envelope: Pick<ThreadEventEnvelope, "kind">): boolean {
  const kind = envelope.kind.toLowerCase();
  return (
    kind === "run.completed" ||
    kind === "run.aborted" ||
    kind === "run.failed" ||
    kind === "turn_completed" ||
    kind === "turn_failed"
  );
}

/** Already-mapped attachment (has a string id) vs. a raw DOM File from the picker/paste. */
function isAttachmentFile(file: File | AttachmentFile): file is AttachmentFile {
  return "id" in file && typeof file.id === "string";
}

export class ComposerLiveWiring {
  private readonly ports: ComposerLiveWiringPorts;
  private readonly createId: () => string;
  private readonly now: () => number;

  private sendKey: SendKeyPreference;
  private activeSessionKey: string | null = null;
  private activeStreaming = false;
  private locked = false;
  private connected = false;
  private connectionKnown = false;
  private connectionEpoch = 0;
  private readonly pausedSessions = new Set<string>();
  private readonly parkedSessions = new Set<string>();
  private readonly echoedKeys = new Set<string>();
  private disposed = false;

  private defaultTempo: TempoTier | null;
  private tempoMenuScope: AbortController | null = null;
  private readonly sessionTempos: Map<string, TempoTier>;
  private queue: readonly LiveQueuedMessage[] = [];
  private readonly streamingBySession = new Map<string, boolean>();
  private readonly drainingSessions = new Set<string>();
  /** Sessions mid-「插话」(abort -> send); auto-dequeue is held so the steered item goes first. */
  private readonly interruptingSessions = new Set<string>();

  private attachments: AttachmentModel = INITIAL_ATTACHMENT_MODEL;
  private readonly attachmentContentPromises = new Map<string, Promise<string | undefined>>();
  private readonly attachmentContents = new Map<string, string>();
  private quotedReply: QuoteReplyState = NO_QUOTED_REPLY;
  private slashRefreshSequence = 0;
  private slashCommands: readonly SlashCommand[] = DEFAULT_METRE_SLASH_COMMANDS;

  private runtimeError: RawErrorInput | null = null;
  private toastQueue: ToastQueueState = EMPTY_TOAST_QUEUE_STATE;
  private toastExpiryHandle: unknown = null;

  constructor(ports: ComposerLiveWiringPorts) {
    this.ports = ports;
    this.createId = ports.createId ?? defaultCreateId;
    this.now = ports.now ?? (() => Date.now());
    this.sendKey = ports.initialSendKey ?? "enter";
    this.sessionTempos = readStoredSessionTempos(ports.storage);
    let storedDefault = readStorageRaw(ports.storage, EXPLICIT_DEFAULT_STORAGE_KEY);
    if (storedDefault === null) {
      const legacy = readStorageRaw(ports.storage, TEMPO_DEFAULT_STORAGE_KEY);
      if (isTempoTier(legacy)) {
        // Preserve a standalone default. With session records, the old global
        // was ambiguous: keep every session choice but never assign it to others.
        storedDefault = this.sessionTempos.size === 0 ? legacy : "inherit";
        writeStorageRaw(ports.storage, EXPLICIT_DEFAULT_STORAGE_KEY, storedDefault);
      }
    }
    this.defaultTempo = isTempoTier(storedDefault) ? storedDefault : null;
  }

  getState(): ComposerLiveState {
    const tempo = this.resolveTempoSelection(this.activeSessionKey);
    const visibleQueue =
      this.locked || !this.activeSessionKey
        ? []
        : visibleQueueItems(this.queue, this.activeSessionKey);
    return {
      sendKey: this.sendKey,
      tempoTier: tempo.explicit ? tempo.tier : "inherit",
      queuedItems: visibleQueue,
      ...(!this.locked && this.activeSessionKey && this.pausedSessions.has(this.activeSessionKey)
        ? { queuePaused: true }
        : {}),
      attachments: this.attachments,
      quotedReply: this.quotedReply,
      slashCommands: this.slashCommands,
    };
  }

  getRuntimeError(): RawErrorInput | null {
    return this.runtimeError;
  }

  getToasts(locked = this.locked): readonly ToastItem[] {
    const effective = locked ? redactToastQueueForLock(this.toastQueue) : this.toastQueue;
    return effective.items;
  }

  hasPendingAttachments(): boolean {
    return this.attachments.entries.length > 0;
  }

  isActiveSessionStreaming(): boolean {
    return this.activeStreaming;
  }

  /** Resolves the effective tempo tier and whether it was explicitly chosen/persisted. */
  resolveTempoSelection(sessionKey: string | null): {
    readonly tier: TempoTier;
    readonly explicit: boolean;
  } {
    if (sessionKey) {
      const perSession = this.sessionTempos.get(sessionKey);
      if (perSession !== undefined) {
        return { tier: perSession, explicit: true };
      }
    }
    if (this.defaultTempo !== null) {
      return { tier: this.defaultTempo, explicit: true };
    }
    return { tier: "off", explicit: false };
  }

  setSendKey(sendKey: SendKeyPreference): void {
    this.sendKey = sendKey;
  }

  setTempoTier(tier: TempoChoice, sessionKey: string | null = this.activeSessionKey): void {
    if (tier !== "inherit" && !isTempoTier(tier)) {
      return;
    }
    if (sessionKey) {
      if (tier === "inherit") {
        this.sessionTempos.delete(sessionKey);
      } else {
        this.sessionTempos.set(sessionKey, tier);
      }
      writeStoredSessionTempos(this.ports.storage, this.sessionTempos);
    } else {
      this.defaultTempo = tier === "inherit" ? null : tier;
      writeStorageRaw(this.ports.storage, EXPLICIT_DEFAULT_STORAGE_KEY, tier);
    }
    this.ports.onChange();
  }

  setQuotedReply(message: QuotedMessage): void {
    const excerpt = message.excerpt.trim();
    if (!message.messageId || !excerpt) {
      return;
    }
    this.quotedReply = setQuotedReply({
      messageId: message.messageId,
      excerpt,
      ...(message.authorLabel ? { authorLabel: message.authorLabel } : {}),
    });
    this.ports.onChange();
  }

  clearQuotedReply(): void {
    if (this.quotedReply === null) {
      return;
    }
    this.quotedReply = clearQuotedReply();
    this.ports.onChange();
  }

  addFiles(files: readonly (File | AttachmentFile)[]): void {
    const mapped: AttachmentFile[] = [];
    const blobById = new Map<string, Blob>();
    for (const file of files) {
      if (isAttachmentFile(file)) {
        mapped.push(file);
      } else {
        const id = `att-${this.createId()}`;
        mapped.push({
          id,
          name: file.name,
          size: file.size,
          ...(file.type ? { mimeType: file.type } : {}),
        });
        blobById.set(id, file);
      }
    }
    const result = addAttachments(this.attachments, mapped);
    this.attachments = result.model;

    const reader = this.ports.readAttachmentContent;
    if (reader) {
      for (const entry of result.accepted) {
        const blob = blobById.get(entry.file.id);
        if (!blob) {
          continue;
        }
        // The promise retains the result. A late read must not repopulate a consumed draft.
        const readPromise = reader(blob).catch(() => undefined);
        this.attachmentContentPromises.set(entry.file.id, readPromise);
      }
    }

    for (const rejected of result.rejected) {
      this.pushToast(`${rejected.file.name}：${rejected.reason}`);
    }
    this.ports.onChange();
  }

  removeAttachmentById(id: string): void {
    const next = removeAttachment(this.attachments, id);
    if (next === this.attachments) {
      return;
    }
    this.attachments = next;
    this.attachmentContentPromises.delete(id);
    this.attachmentContents.delete(id);
    this.ports.onChange();
  }

  /** Fetches gateway slash commands when connected, merging with built-in defaults. */
  async refreshSlashCommands(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const sequence = ++this.slashRefreshSequence;
    try {
      const payload = await this.ports.rpc.request("commands.list", { scope: "text" });
      if (this.disposed || sequence !== this.slashRefreshSequence) {
        return;
      }
      this.slashCommands = projectGatewaySlashCommands(payload);
      this.ports.onChange();
    } catch {
      // Fall back to default slash commands when gateway does not expose commands.list.
    }
  }

  /** Synchronizes live session / streaming state and auto-dequeues on streaming true -> false. */
  syncSessionState(input: ComposerSessionSyncInput): void {
    if (input.sendKey !== undefined) {
      this.sendKey = input.sendKey;
    }
    const becameAvailable = input.connected && !input.locked && (!this.connected || this.locked);
    this.connectionKnown = true;
    if (input.sessionKey !== this.activeSessionKey || input.locked) {
      this.tempoMenuScope?.abort();
      this.tempoMenuScope = null;
    }
    this.activeSessionKey = input.sessionKey;
    this.activeStreaming = input.streaming;
    this.locked = input.locked;
    this.connected = input.connected;

    if (!input.sessionKey) {
      return;
    }
    const wasStreaming = this.streamingBySession.get(input.sessionKey) ?? false;
    this.streamingBySession.set(input.sessionKey, input.streaming);

    if (becameAvailable) {
      this.connectionEpoch++;
      for (const key of this.parkedSessions) {
        this.parkedSessions.delete(key);
        if (!this.streamingBySession.get(key)) {
          void Promise.resolve().then(() => this.drainNextForSession(key));
        }
      }
    }
    if (wasStreaming && !input.streaming && !input.locked && input.connected) {
      const targetSessionKey = input.sessionKey;
      void Promise.resolve().then(() => this.drainNextForSession(targetSessionKey));
    }
  }

  /** Observes live thread events; terminal events clear per-session streaming and drain queue. */
  notifyThreadEvent(envelope: ThreadEventEnvelope): void {
    if (this.disposed || !isTerminalTurnEvent(envelope)) {
      return;
    }
    const wasStreaming = this.streamingBySession.get(envelope.threadId) ?? false;
    if (!wasStreaming) {
      return;
    }
    this.streamingBySession.set(envelope.threadId, false);
    if (envelope.threadId === this.activeSessionKey) {
      this.activeStreaming = false;
    }
    if (!this.locked && this.connected) {
      void this.drainNextForSession(envelope.threadId);
    }
  }

  /** Submits a composer message: enqueues while streaming, or sends immediately when idle. */
  async submit(input: ComposerSubmitInput): Promise<ComposerSubmitOutcome> {
    if (this.disposed) {
      return { kind: "ignored" };
    }
    const trimmed = input.text.trim();
    const pendingEntries = this.attachments.entries;
    if (trimmed.length === 0 && pendingEntries.length === 0) {
      return { kind: "ignored" };
    }

    const { quoted, next: clearedQuote } = consumeQuotedReplyForSubmit(this.quotedReply);
    this.quotedReply = clearedQuote;

    const consumedEntries = [...pendingEntries];
    const consumedPromises = new Map<string, Promise<string | undefined>>();
    const consumedContents = new Map<string, string>();
    for (const entry of consumedEntries) {
      const cached = this.attachmentContents.get(entry.file.id);
      if (cached) {
        consumedContents.set(entry.file.id, cached);
      }
      const pending = this.attachmentContentPromises.get(entry.file.id);
      if (pending) {
        consumedPromises.set(entry.file.id, pending);
      }
      this.attachmentContents.delete(entry.file.id);
      this.attachmentContentPromises.delete(entry.file.id);
    }
    this.attachments = clearAttachments(this.attachments);

    const idempotencyKey = input.idempotencyKey ?? this.createId();
    const tempoSelection = this.resolveTempoSelection(input.sessionKey);
    // A standalone /think is a user-authored session directive. Do not attach a different
    // browser-local per-turn override to that one request, or change the local preference.
    const level = /^\/think[ \t]+([a-z]+)$/i.exec(trimmed)?.[1]?.toLowerCase();
    const standaloneThink = !quoted && !consumedEntries.length &&
      (level === "default" || isTempoTier(level));
    const thinking = tempoSelection.explicit && !standaloneThink ? tempoSelection.tier : undefined;
    const isStreaming =
      input.streaming ??
      (this.streamingBySession.get(input.sessionKey) ??
        (input.sessionKey === this.activeSessionKey ? this.activeStreaming : false));

    const wireAttachments = await this.resolveWireAttachments(
      consumedEntries,
      consumedContents,
      consumedPromises,
    );
    if (this.disposed) {
      return { kind: "ignored" };
    }

    const queuedItem: LiveQueuedMessage = {
      id: `q-${this.createId()}`,
      text: trimmed,
      sessionKey: input.sessionKey,
      idempotencyKey,
      ...(thinking !== undefined ? { tempo: thinking } : {}),
      ...(quoted ? { quotedReply: quoted } : {}),
      ...(wireAttachments.length > 0 ? { attachments: wireAttachments } : {}),
      ...(consumedEntries.length > 0 ? { attachmentEntries: consumedEntries } : {}),
    };
    const queued = { kind: "queued" as const, idempotencyKey, queueItemId: queuedItem.id };
    const unavailable = this.locked || (this.connectionKnown && !this.connected);
    const wait =
      unavailable ||
      isStreaming ||
      this.pausedSessions.has(input.sessionKey) ||
      this.drainingSessions.has(input.sessionKey) ||
      this.interruptingSessions.has(input.sessionKey) ||
      this.queue.some((entry) => entry.sessionKey === input.sessionKey);
    this.queue = [...this.queue, queuedItem];
    if (unavailable) {
      this.parkedSessions.add(input.sessionKey);
    }
    if (wait) {
      this.ports.onChange();
      return queued;
    }
    return (await this.drainNextForSession(input.sessionKey))
      ? { kind: "sent", idempotencyKey }
      : queued;
  }

  private parkAfterDisconnect(sessionKey: string, epoch: number): void {
    this.parkedSessions.add(sessionKey);
    if (this.connected && !this.locked && this.connectionEpoch > epoch) {
      this.parkedSessions.delete(sessionKey);
      void Promise.resolve().then(() => this.drainNextForSession(sessionKey));
    }
  }

  private pruneQueueState(): void {
    const keys = new Set(this.queue.map((item) => item.sessionKey));
    for (const key of this.pausedSessions) {
      if (!keys.has(key)) {
        this.pausedSessions.delete(key);
      }
    }
    for (const key of this.parkedSessions) {
      if (!keys.has(key)) {
        this.parkedSessions.delete(key);
      }
    }
  }

  pauseQueued(sessionKey: string): void {
    if (this.queue.some((item) => item.sessionKey === sessionKey)) {
      this.pausedSessions.add(sessionKey);
      this.ports.onChange();
    }
  }

  resumeQueued(sessionKey = this.activeSessionKey): void {
    if (this.locked || !sessionKey || !this.pausedSessions.delete(sessionKey)) {
      return;
    }
    for (const item of this.queue) {
      if (item.sessionKey === sessionKey && item.sendState === "failed") {
        this.updateQueueItem(item.id, { sendState: undefined });
      }
    }
    this.ports.onChange();
    if (!this.connected && this.connectionKnown) {
      this.parkedSessions.add(sessionKey);
    } else {
      void this.drainNextForSession(sessionKey);
    }
  }

  removeQueuedItem(id: string): void {
    const item = this.queue.find((entry) => entry.id === id);
    if (!item || queueItemInFlight(item)) {
      return;
    }
    this.echoedKeys.delete(item.idempotencyKey);
    const next = removeFromQueue(this.queue, id) as readonly LiveQueuedMessage[];
    if (next === this.queue) {
      return;
    }
    this.queue = next;
    this.pruneQueueState();
    this.ports.onChange();
  }

  clearQueuedForSession(sessionKey: string | null = this.activeSessionKey): void {
    if (!sessionKey) {
      return;
    }
    const next = this.queue.filter((item) => {
      if (queueItemInFlight(item) || (sessionKey && item.sessionKey !== sessionKey)) {
        return true;
      }
      this.echoedKeys.delete(item.idempotencyKey);
      return false;
    });
    if (next.length === this.queue.length) {
      return;
    }
    this.queue = next;
    this.pruneQueueState();
    this.ports.onChange();
  }

  reorderQueuedItem(id: string, direction: "up" | "down"): void {
    const next = reorderQueue(this.queue, id, direction) as readonly LiveQueuedMessage[] | null;
    if (!next) {
      return;
    }
    this.queue = next;
    this.pruneQueueState();
    this.ports.onChange();
  }

  editQueuedItem(id: string): string | null {
    return this.restoreQueuedItem(id);
  }

  private restoreQueuedItem(id: string, focusOrigin?: Element): string | null {
    const target = this.queue.find((item) => item.id === id);
    if (!target || queueItemInFlight(target)) {
      return null;
    }
    // Validate the whole merge before consuming the queued draft or its attachment data.
    if (target.attachmentEntries?.length) {
      const merged = addAttachments(this.attachments, target.attachmentEntries.map((entry) => entry.file));
      const conflict = merged.rejected[0];
      if (conflict) {
        this.pushToast(`无法编辑，消息仍在队列中：${conflict.reason}`);
        this.ports.onChange();
        return null;
      }
    }
    this.echoedKeys.delete(target.idempotencyKey);
    const result = editQueueItem(this.queue, id);
    if (!result) {
      return null;
    }
    this.queue = result.items as readonly LiveQueuedMessage[];
    this.pruneQueueState();
    if (target?.quotedReply) {
      this.quotedReply = setQuotedReply(target.quotedReply);
    }
    if (target?.attachmentEntries && target.attachmentEntries.length > 0) {
      this.attachments = { entries: [...this.attachments.entries, ...target.attachmentEntries] };
      // resolveWireAttachments emits one slot per entry, even when a read fails.
      // Display names alone are not unique (different sizes are allowed).
      for (const [index, entry] of target.attachmentEntries.entries()) {
        const content = target.attachments?.[index]?.content;
        if (content) {
          this.attachmentContents.set(entry.file.id, content);
        }
      }
    }
    if (focusOrigin) {
      this.ports.onRestoreDraft?.(result.draftText, focusOrigin);
    } else {
      this.ports.onRestoreDraft?.(result.draftText);
    }
    this.ports.onChange();
    return result.draftText;
  }

  /**
   * 「插话」(立即追加): interrupts the running turn right away -- `chat.abort` keeps the output
   * and tool results produced so far -- then sends this item as a new turn. It never waits for
   * the turn to end and is sent exactly once; if the abort fails nothing is sent and the item
   * stays in the queue marked failed. Auto-dequeue for the session is held meanwhile so the
   * turn-end drain cannot send another queued item ahead of this one.
   */
  async steerQueuedItem(id: string): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    const item = this.queue.find((entry) => entry.id === id);
    if (
      !item ||
      !canSteerQueueItem(item) ||
      item.sendState === "unconfirmed" ||
      this.interruptingSessions.has(item.sessionKey) ||
      this.drainingSessions.has(item.sessionKey) ||
      this.locked ||
      (this.connectionKnown && !this.connected)
    ) {
      return false;
    }
    const running =
      this.streamingBySession.get(item.sessionKey) ??
      (item.sessionKey === this.activeSessionKey && this.activeStreaming);
    const epoch = this.connectionEpoch;
    this.interruptingSessions.add(item.sessionKey);
    this.updateQueueItem(id, { kind: undefined, sendState: "unconfirmed" });
    this.ports.onChange();

    const canContinue = () => {
      if (this.disposed) {
        return false;
      }
      if (this.locked || (this.connectionKnown && !this.connected) || this.connectionEpoch !== epoch) {
        this.updateQueueItem(id, { sendState: undefined });
        this.parkAfterDisconnect(item.sessionKey, epoch);
        this.ports.onChange();
        return false;
      }
      return true;
    };
    try {
      if (!canContinue()) {
        return false;
      }
      if (running) {
        try {
          await this.ports.rpc.request("chat.abort", { sessionKey: item.sessionKey });
        } catch (error: unknown) {
          if (!this.disposed) {
            if (isGatewayConnectionError(error)) {
              this.parkAfterDisconnect(item.sessionKey, epoch);
              this.updateQueueItem(id, { sendState: undefined });
            } else {
              this.reportError(error, "打断失败");
              this.pausedSessions.add(item.sessionKey);
              this.updateQueueItem(id, { sendState: "failed" });
            }
            this.ports.onChange();
          }
          return false;
        }
        if (!canContinue()) {
          return false;
        }
      }

      const ok = await this.dispatchChatSend({
        sessionKey: item.sessionKey,
        text: item.text,
        idempotencyKey: item.idempotencyKey,
        ...(item.tempo !== undefined ? { thinking: item.tempo } : {}),
        quotedReply: item.quotedReply ?? null,
        attachments: item.attachments ?? [],
      });
      if (this.disposed) {
        return ok === "sent";
      }
      if (ok === "sent") {
        this.queue = removeFromQueue(this.queue, id) as readonly LiveQueuedMessage[];
        this.echoedKeys.delete(item.idempotencyKey);
        this.pruneQueueState();
      } else if (ok === "offline") {
        this.parkAfterDisconnect(item.sessionKey, epoch);
        this.updateQueueItem(id, { sendState: undefined });
      } else {
        this.pausedSessions.add(item.sessionKey);
        this.updateQueueItem(id, { sendState: "failed" });
      }
      this.ports.onChange();
      return ok === "sent";
    } finally {
      this.interruptingSessions.delete(item.sessionKey);
    }
  }

  /** Dequeues and sends the next eligible FIFO queued message for `sessionKey`. */
  async drainNextForSession(sessionKey: string): Promise<boolean> {
    if (
      this.disposed ||
      this.drainingSessions.has(sessionKey) ||
      this.interruptingSessions.has(sessionKey)
    ) {
      return false;
    }
    if (
      this.locked ||
      (this.connectionKnown && !this.connected) ||
      this.pausedSessions.has(sessionKey) ||
      this.streamingBySession.get(sessionKey)
    ) {
      return false;
    }
    const nextItem = this.queue.find((item) => item.sessionKey === sessionKey);
    if (
      !nextItem ||
      nextItem.kind === "steered" ||
      nextItem.sendState === "failed" ||
      nextItem.sendState === "unconfirmed"
    ) {
      return false;
    }
    const epoch = this.connectionEpoch;
    this.drainingSessions.add(sessionKey);
    this.updateQueueItem(nextItem.id, { sendState: "unconfirmed" });
    this.ports.onChange();

    try {
      const ok = await this.dispatchChatSend({
        sessionKey: nextItem.sessionKey,
        text: nextItem.text,
        idempotencyKey: nextItem.idempotencyKey,
        ...(nextItem.tempo !== undefined ? { thinking: nextItem.tempo } : {}),
        quotedReply: nextItem.quotedReply ?? null,
        attachments: nextItem.attachments ?? [],
      });
      if (this.disposed) {
        return ok === "sent";
      }
      if (ok === "sent") {
        this.queue = removeFromQueue(this.queue, nextItem.id) as readonly LiveQueuedMessage[];
        this.echoedKeys.delete(nextItem.idempotencyKey);
        this.pruneQueueState();
      } else if (ok === "offline") {
        this.parkAfterDisconnect(sessionKey, epoch);
        this.updateQueueItem(nextItem.id, { sendState: undefined });
      } else {
        this.pausedSessions.add(sessionKey);
        this.updateQueueItem(nextItem.id, { sendState: "failed" });
      }
      this.ports.onChange();
      return ok === "sent";
    } finally {
      this.drainingSessions.delete(sessionKey);
    }
  }

  /** Surfaces an error through `mapError()` into both `runtimeError` and `toasts`. */
  reportError(error: unknown, prefix = "发送失败"): SanitizedRuntimeError {
    const sanitized = mapToSanitizedRuntimeError(error, prefix);
    this.runtimeError = sanitized.runtimeError;
    this.pushToast(sanitized.toastMessage);
    this.ports.onChange();
    return sanitized;
  }

  dismissRuntimeError(): void {
    if (this.runtimeError === null) {
      return;
    }
    this.runtimeError = null;
    this.ports.onChange();
  }

  dismissToastById(id: string): void {
    const next = dismissToast(this.toastQueue, id);
    if (next === this.toastQueue) {
      return;
    }
    this.toastQueue = next;
    this.scheduleToastExpiry();
    this.ports.onChange();
  }

  pauseToastById(id: string): void {
    const next = pauseToast(this.toastQueue, id, this.now());
    if (next === this.toastQueue) {
      return;
    }
    this.toastQueue = next;
    this.scheduleToastExpiry();
    this.ports.onChange();
  }

  resumeToastById(id: string): void {
    const next = resumeToast(this.toastQueue, id, this.now());
    if (next === this.toastQueue) {
      return;
    }
    this.toastQueue = next;
    this.scheduleToastExpiry();
    this.ports.onChange();
  }

  /** Subscribes to composer, queue, tempo, error-dismiss, and toast DOM events on `target`. */
  bind(target: ComposerLiveEventTarget): () => void {
    const onTempoMenu = (event: Event): void => {
      if (!(event instanceof MetreTempoMenuEvent)) {
        return;
      }
      if (this.disposed || this.locked) {
        event.preventDefault();
        return;
      }
      this.tempoMenuScope ??= new AbortController();
      event.scope = this.tempoMenuScope.signal;
    };
    const onTempoChange = (event: Event): void => {
      const detail = (event as CustomEvent<{ tier?: unknown }>).detail;
      const staleMenu = event instanceof MetreTempoChangeEvent && event.scope !== undefined &&
        event.scope !== this.tempoMenuScope?.signal;
      if (this.disposed || this.locked || staleMenu) {
        event.preventDefault();
        return;
      }
      if (detail?.tier === "inherit" || isTempoTier(detail?.tier)) {
        this.setTempoTier(detail.tier);
      }
    };
    const onAttach = (event: Event): void => {
      const detail = (event as CustomEvent<ComposerAttachEventDetail>).detail;
      if (detail && Array.isArray(detail.files) && detail.files.length > 0) {
        this.addFiles(detail.files);
      }
    };
    const onAttachmentRemove = (event: Event): void => {
      const detail = (event as CustomEvent<ComposerAttachmentRemoveEventDetail>).detail;
      if (detail && typeof detail.id === "string") {
        this.removeAttachmentById(detail.id);
      }
    };
    const onQuoteSet = (event: Event): void => {
      const detail = (event as CustomEvent<QuotedMessage>).detail;
      if (detail && typeof detail.messageId === "string" && typeof detail.excerpt === "string") {
        this.setQuotedReply(detail);
      }
    };
    const onQuoteClear = (): void => {
      this.clearQuotedReply();
    };
    // Session state can change before the old strip is replaced in the DOM.
    const ownsRow = (id: unknown): id is string =>
      !this.locked && typeof id === "string" &&
      this.queue.some((item) => item.id === id && item.sessionKey === this.activeSessionKey);
    const ownsQueue = (event: Event): boolean => {
      const detail = (event as CustomEvent<QueueSessionEventDetail | null>).detail;
      // Older event producers omit the session and address the current queue.
      return !this.locked && Boolean(this.activeSessionKey) &&
        (detail == null || detail.sessionKey === this.activeSessionKey);
    };
    const onQueueRemove = (event: Event): void => {
      const detail = (event as CustomEvent<QueueItemEventDetail>).detail;
      if (detail && ownsRow(detail.id)) {
        this.removeQueuedItem(detail.id);
      }
    };
    const onQueueSteer = (event: Event): void => {
      const detail = (event as CustomEvent<QueueItemEventDetail>).detail;
      if (detail && ownsRow(detail.id)) {
        void this.steerQueuedItem(detail.id);
      }
    };
    const onQueueReorder = (event: Event): void => {
      const detail = (event as CustomEvent<QueueReorderEventDetail>).detail;
      if (detail && ownsRow(detail.id) && (detail.direction === "up" || detail.direction === "down")) {
        this.reorderQueuedItem(detail.id, detail.direction);
      }
    };
    const onQueueEdit = (event: Event): void => {
      const detail = (event as CustomEvent<QueueEditEventDetail>).detail;
      if (detail && ownsRow(detail.id)) {
        const origin = detail.focusOrigin;
        const root =
          typeof origin?.getRootNode === "function"
            ? (origin.getRootNode() as Partial<ShadowRoot>)
            : undefined;
        const source = event.composedPath()[0];
        this.restoreQueuedItem(detail.id, source && root?.host === source ? origin : undefined);
      }
    };
    const onQueueClear = (event: Event): void => {
      if (ownsQueue(event)) {
        this.clearQueuedForSession();
      }
    };
    const onQueueResume = (event: Event): void => {
      if (ownsQueue(event)) {
        this.resumeQueued();
      }
    };
    const onErrorDismiss = (): void => {
      this.dismissRuntimeError();
    };
    const onToastDismiss = (event: Event): void => {
      const detail = (event as CustomEvent<{ id?: unknown }>).detail;
      if (typeof detail?.id === "string") {
        this.dismissToastById(detail.id);
      }
    };
    const onToastPause = (event: Event): void => {
      const detail = (event as CustomEvent<{ id?: unknown }>).detail;
      if (typeof detail?.id === "string") {
        this.pauseToastById(detail.id);
      }
    };
    const onToastResume = (event: Event): void => {
      const detail = (event as CustomEvent<{ id?: unknown }>).detail;
      if (typeof detail?.id === "string") {
        this.resumeToastById(detail.id);
      }
    };

    const bindings: ReadonlyArray<readonly [string, (event: Event) => void]> = [
      [MetreTempoMenuEvent.eventType, onTempoMenu],
      [MetreTempoChangeEvent.eventType, onTempoChange],
      [COMPOSER_ATTACH_EVENT, onAttach],
      [COMPOSER_ATTACHMENT_REMOVE_EVENT, onAttachmentRemove],
      [COMPOSER_QUOTE_SET_EVENT, onQuoteSet],
      [COMPOSER_QUOTE_CLEAR_EVENT, onQuoteClear],
      [QUEUE_REMOVE_EVENT, onQueueRemove],
      [QUEUE_STEER_EVENT, onQueueSteer],
      [QUEUE_REORDER_EVENT, onQueueReorder],
      [QUEUE_EDIT_EVENT, onQueueEdit],
      [QUEUE_CLEAR_EVENT, onQueueClear],
      [QUEUE_RESUME_EVENT, onQueueResume],
      ["metre-error-dismiss", onErrorDismiss],
      ["metre-toast-dismiss", onToastDismiss],
      ["metre-toast-pause", onToastPause],
      ["metre-toast-resume", onToastResume],
    ];
    for (const [type, handler] of bindings) {
      target.addEventListener(type, handler);
    }
    return () => {
      this.tempoMenuScope?.abort();
      this.tempoMenuScope = null;
      for (const [type, handler] of bindings) {
        target.removeEventListener(type, handler);
      }
    };
  }

  dispose(): void {
    this.disposed = true;
    this.tempoMenuScope?.abort();
    this.tempoMenuScope = null;
    this.clearToastTimer();
    this.drainingSessions.clear();
    this.parkedSessions.clear();
    this.pausedSessions.clear();
    this.echoedKeys.clear();
    this.interruptingSessions.clear();
  }

  /** Syncs session/streaming state and returns the three live `MetreAppModel` fields in one call. */
  syncAndProjectModelPatch(input: ComposerSessionSyncInput): {
    readonly composerLive: ComposerLiveState;
    readonly runtimeError: RawErrorInput | null;
    readonly toasts: readonly ToastItem[];
  } {
    this.syncSessionState(input);
    return {
      composerLive: this.getState(),
      runtimeError: this.getRuntimeError(),
      toasts: this.getToasts(input.locked),
    };
  }

  private async resolveWireAttachments(
    entries: readonly AttachmentEntry[],
    cachedContents: ReadonlyMap<string, string>,
    pendingPromises: ReadonlyMap<string, Promise<string | undefined>>,
  ): Promise<readonly ChatSendWireAttachment[]> {
    const out: ChatSendWireAttachment[] = [];
    for (const entry of entries) {
      let content = cachedContents.get(entry.file.id);
      if (content === undefined) {
        const pending = pendingPromises.get(entry.file.id);
        if (pending) {
          content = await pending;
        }
      }
      out.push({
        type: entry.kind,
        fileName: entry.displayName,
        size: entry.file.size,
        ...(entry.file.mimeType ? { mimeType: entry.file.mimeType } : {}),
        ...(content ? { content } : {}),
      });
    }
    return out;
  }

  private async dispatchChatSend(input: {
    readonly sessionKey: string;
    readonly text: string;
    readonly idempotencyKey: string;
    readonly thinking?: TempoTier;
    readonly quotedReply: QuotedMessage | null;
    readonly attachments: readonly ChatSendWireAttachment[];
  }): Promise<"sent" | "offline" | "failed"> {
    const composedMessage = composeMessageWithQuote(input.text, input.quotedReply);
    const echoText =
      composedMessage.length > 0
        ? composedMessage
        : input.attachments.length > 0
          ? "（附件）"
          : "";
    try {
      if (!this.echoedKeys.has(input.idempotencyKey)) {
        this.echoedKeys.add(input.idempotencyKey);
        this.ports.onOptimisticUserMessage?.({
          sessionKey: input.sessionKey,
          text: echoText,
          idempotencyKey: input.idempotencyKey,
        });
      }
    } catch {
      // Optimistic echo errors never block chat.send.
    }

    const params = buildChatSendParams({
      sessionKey: input.sessionKey,
      message: composedMessage,
      idempotencyKey: input.idempotencyKey,
      ...(input.thinking !== undefined ? { thinking: input.thinking } : {}),
      ...(input.attachments.length > 0 ? { attachments: input.attachments } : {}),
    });

    try {
      await this.ports.rpc.request("chat.send", params);
      if (this.disposed) {
        return "sent";
      }
      if (this.runtimeError !== null) {
        this.runtimeError = null;
        this.ports.onChange();
      }
      try {
        await this.ports.refreshSessions();
      } catch {
        /* chat.send already succeeded. */
      }
      return "sent";
    } catch (error: unknown) {
      if (isGatewayConnectionError(error)) {
        return "offline";
      }
      if (!this.disposed) {
        this.reportError(error, "发送失败");
      }
      return "failed";
    }
  }

  private updateQueueItem(
    id: string,
    patch: { readonly kind?: "steered" | undefined; readonly sendState?: QueueSendState },
  ): void {
    this.queue = this.queue.map((item) => {
      if (item.id !== id) {
        return item;
      }
      const next: LiveQueuedMessage = {
        ...item,
        ...("kind" in patch ? { kind: patch.kind } : {}),
        ...("sendState" in patch ? { sendState: patch.sendState } : {}),
      };
      return next;
    });
  }

  private pushToast(message: string): void {
    this.toastQueue = enqueueToast(
      this.toastQueue,
      {
        id: `toast-${this.createId()}`,
        message,
        kind: "info",
        durationMs: DEFAULT_TOAST_DURATION_MS,
      },
      this.now(),
    );
    this.scheduleToastExpiry();
  }

  private clearToastTimer(): void {
    if (this.toastExpiryHandle !== null && this.ports.scheduler) {
      this.ports.scheduler.clearTimeout(this.toastExpiryHandle);
    }
    this.toastExpiryHandle = null;
  }

  private scheduleToastExpiry(): void {
    this.clearToastTimer();
    if (this.disposed || !this.ports.scheduler) {
      return;
    }
    const now = this.now();
    let earliest: number | null = null;
    for (const item of this.toastQueue.items) {
      if (item.pausedAt !== null) {
        continue;
      }
      if (earliest === null || item.expiresAt < earliest) {
        earliest = item.expiresAt;
      }
    }
    if (earliest === null) {
      return;
    }
    const delayMs = Math.max(0, earliest - now);
    this.toastExpiryHandle = this.ports.scheduler.setTimeout(() => {
      this.toastExpiryHandle = null;
      if (this.disposed) {
        return;
      }
      const next = expireToasts(this.toastQueue, this.now());
      if (next !== this.toastQueue) {
        this.toastQueue = next;
        this.ports.onChange();
      }
      this.scheduleToastExpiry();
    }, delayMs);
  }
}

export interface ComposerLiveAppHost extends ComposerLiveEventTarget {
  recordOptimisticUserMessage(threadId: string, text: string, idempotencyKey?: string): void;
  setComposerDraft(text: string, focusOrigin?: Element): void;
}

/** Instantiates `ComposerLiveWiring`, binds all composer events to `app`, and returns one dispose handle. */
export function createBoundComposerWiring(
  app: ComposerLiveAppHost,
  ports: Omit<ComposerLiveWiringPorts, "onOptimisticUserMessage" | "onRestoreDraft"> &
    Pick<ComposerLiveWiringPorts, "onOptimisticUserMessage" | "onRestoreDraft">,
): { readonly wiring: ComposerLiveWiring; readonly dispose: () => void } {
  const wiring = new ComposerLiveWiring({
    readAttachmentContent: readBrowserFileAsBase64,
    onOptimisticUserMessage: ({ sessionKey, text, idempotencyKey }) =>
      app.recordOptimisticUserMessage(sessionKey, text, idempotencyKey),
    onRestoreDraft: (text, focusOrigin) => app.setComposerDraft(text, focusOrigin),
    ...ports,
  });
  const unbind = wiring.bind(app);
  return {
    wiring,
    dispose: () => {
      unbind();
      wiring.dispose();
    },
  };
}
