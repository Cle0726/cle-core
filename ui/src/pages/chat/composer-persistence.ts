import type { ReactiveController, ReactiveControllerHost } from "lit";
import type {
  ChatAttachment,
  ChatQueueItem,
  ChatQueueSkillWorkshopRevision,
} from "../../lib/chat/chat-types.ts";
import { isUnconfirmedQueueItem } from "../../lib/chat/chat-types.ts";
import {
  DEFAULT_AGENT_ID,
  normalizeAgentId,
  parseAgentSessionKey,
} from "../../lib/sessions/session-key.ts";
// Control UI chat module implements composer persistence behavior.
import { getSafeLocalStorage, getSafeSessionStorage } from "../../local-storage.ts";
import { getChatAttachmentDataUrl } from "./attachment-payload-store.ts";

const STORAGE_KEY_PREFIX = "openclaw.control.chatComposer.v1:";
const MAX_STORED_SESSIONS = 20;
const MAX_STORED_QUEUE_ITEMS = 50;
const CHAT_COMPOSER_DRAFT_PERSIST_DELAY_MS = 200;
export const INTERRUPTED_MODEL_WAIT_ERROR =
  "Model selection was interrupted. Review and retry when ready.";

type ChatComposerPersistenceState = {
  settings?: { gatewayUrl?: string | null };
  assistantAgentId?: string | null;
  agentsList?: { defaultId?: string | null; mainKey?: string | null } | null;
  hello?: {
    snapshot?: unknown;
  } | null;
  sessionKey: string;
  chatMessage: string;
  chatQueue: ChatQueueItem[];
};

export type ChatComposerScope = Pick<
  ChatComposerPersistenceState,
  "settings" | "assistantAgentId" | "agentsList" | "hello"
>;

type StoredComposerSession = {
  draft?: string;
  queue?: ChatQueueItem[];
  updatedAt: number;
};

type StoredComposerState = {
  version: 1;
  sessions: Record<string, StoredComposerSession>;
};

type RestoreOptions = {
  preserveCurrent?: boolean;
  sessionKey?: string;
};

function storageKeyForGateway(gatewayUrl: string | null | undefined): string {
  const scope = gatewayUrl?.trim() || "default";
  return `${STORAGE_KEY_PREFIX}${encodeURIComponent(scope).slice(0, 240)}`;
}

function readHelloDefaultAgentId(state: Pick<ChatComposerPersistenceState, "hello">) {
  const snapshot = state.hello?.snapshot;
  if (!snapshot || typeof snapshot !== "object") {
    return undefined;
  }
  const defaults = (snapshot as { sessionDefaults?: unknown }).sessionDefaults;
  if (!defaults || typeof defaults !== "object") {
    return undefined;
  }
  const defaultAgentId = (defaults as { defaultAgentId?: unknown }).defaultAgentId;
  return typeof defaultAgentId === "string" && defaultAgentId.trim()
    ? defaultAgentId.trim()
    : undefined;
}

function resolveComposerAgentScope(
  state: Pick<ChatComposerPersistenceState, "assistantAgentId" | "agentsList" | "hello">,
  sessionKey: string,
): string {
  const parsed = parseAgentSessionKey(sessionKey);
  if (parsed) {
    return normalizeAgentId(parsed.agentId);
  }
  const defaultAgentId =
    state.assistantAgentId?.trim() ||
    state.agentsList?.defaultId?.trim() ||
    readHelloDefaultAgentId(state) ||
    DEFAULT_AGENT_ID;
  return normalizeAgentId(defaultAgentId);
}

function storageSessionKeyForState(
  state: Pick<ChatComposerPersistenceState, "assistantAgentId" | "agentsList" | "hello">,
  sessionKey: string,
): string {
  const agentId = resolveComposerAgentScope(state, sessionKey);
  return `${sessionKey}\u0000agent:${agentId}`;
}

type ComposerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// Super Pinkie patch apply-composer-drafts (v4): the native store lives in sessionStorage, so an
// App restart lost unfinished drafts and the count bound could evict them. Draft text (never the
// queue: queued sends keep their own lifecycle and are not replayed because a text backup
// survived) is mirrored per gateway/session into localStorage; drafts are never evicted by count;
// changes are saved immediately and flushed on page suspension. Secondary split panes are
// read-only so they cannot overwrite the primary pane's composer.
const PINKIE_DURABLE_DRAFT_PREFIX = "pinkie.composerDraft.v2:";

type PinkieChatPaneElement = Element & { state?: unknown };

function pinkieDurableDraftKey(gatewayStorageKey: string, storeSessionKey: string): string {
  return `${PINKIE_DURABLE_DRAFT_PREFIX}${gatewayStorageKey}:${encodeURIComponent(storeSessionKey)}`;
}

function parseStoredJson(value: string | null | undefined): unknown {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
}

/** Native split panes share one WebView; only the primary pane owns the composer. */
export function pinkieComposerReadOnly(state: unknown): boolean {
  const doc = globalThis.document as Document | undefined;
  const panes = Array.from(
    doc?.querySelectorAll?.("openclaw-chat-pane") ?? [],
  ) as unknown as PinkieChatPaneElement[];
  const own = panes.find((pane) => pane.state === state);
  const readingViews = (
    globalThis as { __pinkieReadingViews?: { isReading: (pane: Element) => unknown } }
  )
    // oxlint-disable-next-line eslint/no-underscore-dangle -- cross-bundle window hook
    .__pinkieReadingViews;
  if (own && readingViews) {
    return Boolean(readingViews.isReading(own));
  }
  return Boolean(own && panes.length > 1 && own !== panes[0]);
}

export function pinkieDurableComposerStore(
  native: ComposerStorage | null,
  storeSessionKey: string,
  state: unknown,
): ComposerStorage {
  const keyFor = (key: string) => pinkieDurableDraftKey(key, storeSessionKey);
  const readOnly = () => pinkieComposerReadOnly(state);
  return {
    getItem(key) {
      let raw: string | null | undefined;
      try {
        raw = native?.getItem(key);
      } catch {}
      const saved = parseStoredJson(getSafeLocalStorage()?.getItem(keyFor(key))) as {
        draft?: unknown;
        updatedAt?: unknown;
      } | null;
      if (!saved || typeof saved.draft !== "string" || !saved.draft) {
        return raw ?? null;
      }
      const data = parseStoredJson(raw) as Partial<StoredComposerState> | null;
      const store: StoredComposerState =
        data?.version === 1 &&
        data.sessions &&
        typeof data.sessions === "object" &&
        !Array.isArray(data.sessions)
          ? (data as StoredComposerState)
          : { version: 1, sessions: {} };
      const entry = store.sessions[storeSessionKey];
      if (!entry || Number(saved.updatedAt) >= Number(entry.updatedAt || 0)) {
        store.sessions[storeSessionKey] = {
          ...entry,
          draft: saved.draft,
          updatedAt: saved.updatedAt as number,
        };
      }
      return JSON.stringify(store);
    },
    setItem(key, value) {
      if (readOnly()) {
        return;
      }
      try {
        native?.setItem(key, value);
      } catch {}
      const entry = (parseStoredJson(value) as Partial<StoredComposerState> | null)?.sessions?.[
        storeSessionKey
      ];
      const storage = getSafeLocalStorage();
      if (!storage) {
        return;
      }
      if (typeof entry?.draft === "string" && entry.draft) {
        const old = parseStoredJson(storage.getItem(keyFor(key))) as { draft?: unknown } | null;
        if (old?.draft !== entry.draft) {
          storage.setItem(
            keyFor(key),
            JSON.stringify({ draft: entry.draft, updatedAt: entry.updatedAt || Date.now() }),
          );
        }
      } else {
        storage.removeItem(keyFor(key));
      }
    },
    removeItem(key) {
      if (readOnly()) {
        return;
      }
      try {
        native?.removeItem(key);
      } catch {}
      getSafeLocalStorage()?.removeItem(keyFor(key));
    },
  };
}

function composerStorage(
  state: Pick<ChatComposerPersistenceState, "assistantAgentId" | "agentsList" | "hello">,
  sessionKey: string,
): ComposerStorage {
  return pinkieDurableComposerStore(
    getSafeSessionStorage(),
    storageSessionKeyForState(state, sessionKey),
    state,
  );
}

function handlePinkieComposerInput(event: Event) {
  const target = event.target as Element | null;
  const textarea = target?.closest?.(
    ".agent-chat__composer-combobox textarea",
  ) as HTMLTextAreaElement | null;
  const owner = textarea?.closest?.("openclaw-chat-pane") as PinkieChatPaneElement | null;
  const doc = globalThis.document as Document | undefined;
  const state = (owner?.state ||
    (doc?.documentElement?.hasAttribute?.("data-laolao-startup-home")
      ? (doc.querySelector("openclaw-chat-pane") as PinkieChatPaneElement | null)?.state
      : null)) as ChatComposerPersistenceState | null | undefined;
  if (
    !textarea ||
    !state?.sessionKey ||
    typeof textarea.value !== "string" ||
    pinkieComposerReadOnly(state)
  ) {
    return;
  }
  try {
    const storage = getSafeLocalStorage();
    if (!storage) {
      return;
    }
    const key = pinkieDurableDraftKey(
      storageKeyForGateway(state.settings?.gatewayUrl),
      storageSessionKeyForState(state, state.sessionKey),
    );
    if (textarea.value) {
      storage.setItem(key, JSON.stringify({ draft: textarea.value, updatedAt: Date.now() }));
    } else {
      storage.removeItem(key);
    }
  } catch {
    // The native store remains available when persistent storage is full.
  }
}

/** Mirror every composer keystroke to durable storage, once per document. */
export function pinkieCaptureComposerInput(): void {
  const flagHost = globalThis as { __pinkieDurableComposerInput?: boolean };
  const doc = globalThis.document as Document | undefined;
  // oxlint-disable-next-line eslint/no-underscore-dangle -- cross-bundle window hook
  if (flagHost.__pinkieDurableComposerInput || !doc?.querySelectorAll) {
    return;
  }
  // oxlint-disable-next-line eslint/no-underscore-dangle -- cross-bundle window hook
  flagHost.__pinkieDurableComposerInput = true;
  doc.addEventListener("input", handlePinkieComposerInput, true);
}

function readStore(storage: ComposerStorage, key: string): StoredComposerState {
  const raw = storage.getItem(key);
  if (!raw) {
    return { version: 1, sessions: {} };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredComposerState>;
    if (
      !parsed ||
      parsed.version !== 1 ||
      !parsed.sessions ||
      typeof parsed.sessions !== "object"
    ) {
      return { version: 1, sessions: {} };
    }
    const sessions: Record<string, StoredComposerSession> = {};
    for (const [sessionKey, value] of Object.entries(parsed.sessions)) {
      const session = normalizeStoredSession(value);
      if (session) {
        sessions[sessionKey] = session;
      }
    }
    return { version: 1, sessions };
  } catch {
    return { version: 1, sessions: {} };
  }
}

function writeStore(storage: ComposerStorage, key: string, store: StoredComposerState): void {
  // Super Pinkie patch apply-composer-drafts: only queue-only entries are bounded by count;
  // an unfinished draft is never evicted.
  let queueOnlyCount = 0;
  const entries = Object.entries(store.sessions)
    .toSorted((a, b) => b[1].updatedAt - a[1].updatedAt)
    .filter(([, entry]) => Boolean(entry.draft) || queueOnlyCount++ < MAX_STORED_SESSIONS);
  if (entries.length === 0) {
    storage.removeItem(key);
    return;
  }
  storage.setItem(key, JSON.stringify({ version: 1, sessions: Object.fromEntries(entries) }));
}

function normalizeOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function normalizeOptionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function normalizeChatAttachment(value: unknown): ChatAttachment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const entry = value as Record<string, unknown>;
  const id = normalizeOptionalString(entry.id);
  const mimeType = normalizeOptionalString(entry.mimeType);
  if (!id || !mimeType) {
    return null;
  }
  const restored: ChatAttachment = { id, mimeType };
  const fileName = normalizeOptionalString(entry.fileName);
  if (fileName) {
    restored.fileName = fileName;
  }
  if (typeof entry.sizeBytes === "number" && Number.isFinite(entry.sizeBytes)) {
    restored.sizeBytes = entry.sizeBytes;
  }
  const dataUrl = normalizeOptionalString(entry.dataUrl);
  if (dataUrl) {
    restored.dataUrl = dataUrl;
  }
  return restored;
}

function serializeChatAttachment(attachment: ChatAttachment): ChatAttachment | null {
  const dataUrl = getChatAttachmentDataUrl(attachment);
  if (!dataUrl) {
    return null;
  }
  return {
    id: attachment.id,
    mimeType: attachment.mimeType,
    ...(attachment.fileName ? { fileName: attachment.fileName } : {}),
    ...(typeof attachment.sizeBytes === "number" ? { sizeBytes: attachment.sizeBytes } : {}),
    dataUrl,
  };
}

function normalizeSkillWorkshopRevision(
  value: unknown,
): ChatQueueSkillWorkshopRevision | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const entry = value as Record<string, unknown>;
  const proposalId = normalizeOptionalString(entry.proposalId);
  if (!proposalId) {
    return undefined;
  }
  const agentId = normalizeOptionalString(entry.agentId);
  return {
    proposalId,
    ...(agentId ? { agentId: normalizeAgentId(agentId) } : {}),
  };
}

function serializeQueueItem(item: ChatQueueItem): ChatQueueItem | null {
  const id = normalizeOptionalString(item.id);
  const text = typeof item.text === "string" ? item.text : "";
  if (!id || (!text.trim() && !item.attachments?.length)) {
    return null;
  }
  const unconfirmed = isUnconfirmedQueueItem(item);
  if (item.pendingRunId && !unconfirmed) {
    return null;
  }
  if (item.sendState === "sending") {
    return null;
  }
  const attachments = item.attachments?.map(serializeChatAttachment) ?? [];
  if (item.attachments?.length && attachments.some((attachment) => attachment === null)) {
    return null;
  }
  const sendState =
    item.sendState === "failed" ||
    item.sendState === "waiting-reconnect" ||
    item.sendState === "waiting-model" ||
    unconfirmed
      ? item.sendState
      : undefined;
  const kind = unconfirmed
    ? "queued"
    : item.kind === "queued" || item.kind === "steered"
      ? item.kind
      : undefined;
  const skillWorkshopRevision = normalizeSkillWorkshopRevision(item.skillWorkshopRevision);
  return {
    id,
    text,
    createdAt:
      typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
        ? item.createdAt
        : Date.now(),
    ...(kind ? { kind } : {}),
    ...(attachments.length ? { attachments: attachments as ChatAttachment[] } : {}),
    ...(typeof item.refreshSessions === "boolean" ? { refreshSessions: item.refreshSessions } : {}),
    ...(item.localCommandArgs ? { localCommandArgs: item.localCommandArgs } : {}),
    ...(item.localCommandName ? { localCommandName: item.localCommandName } : {}),
    ...(item.sessionKey ? { sessionKey: item.sessionKey } : {}),
    ...(item.agentId ? { agentId: item.agentId } : {}),
    ...(skillWorkshopRevision ? { skillWorkshopRevision } : {}),
    ...(sendState ? { sendState } : {}),
    ...(item.sendError ? { sendError: item.sendError } : {}),
    ...(item.sendRunId ? { sendRunId: item.sendRunId } : {}),
    ...(typeof item.sendAttempts === "number" && Number.isFinite(item.sendAttempts)
      ? { sendAttempts: item.sendAttempts }
      : {}),
  };
}

function normalizeQueueItem(value: unknown): ChatQueueItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const entry = value as Record<string, unknown>;
  const id = normalizeOptionalString(entry.id);
  const text = typeof entry.text === "string" ? entry.text : "";
  const createdAt =
    typeof entry.createdAt === "number" && Number.isFinite(entry.createdAt)
      ? entry.createdAt
      : Date.now();
  if (!id || (!text.trim() && !Array.isArray(entry.attachments))) {
    return null;
  }
  const attachments = Array.isArray(entry.attachments)
    ? entry.attachments
        .map(normalizeChatAttachment)
        .filter((item): item is ChatAttachment => item !== null)
    : [];
  const item: ChatQueueItem = { id, text, createdAt };
  if (entry.kind === "queued" || entry.kind === "steered") {
    item.kind = entry.kind;
  }
  if (attachments.length) {
    item.attachments = attachments;
  }
  const refreshSessions = normalizeOptionalBoolean(entry.refreshSessions);
  if (refreshSessions !== undefined) {
    item.refreshSessions = refreshSessions;
  }
  if (
    entry.sendState === "failed" ||
    entry.sendState === "waiting-reconnect" ||
    isUnconfirmedQueueItem(entry)
  ) {
    item.sendState = entry.sendState as NonNullable<ChatQueueItem["sendState"]>;
  } else if (entry.sendState === "waiting-model") {
    item.sendState = "failed";
    item.sendError = INTERRUPTED_MODEL_WAIT_ERROR;
  }
  const sendError = normalizeOptionalString(entry.sendError);
  if (sendError) {
    item.sendError = sendError;
  }
  const sendRunId = normalizeOptionalString(entry.sendRunId);
  if (sendRunId) {
    item.sendRunId = sendRunId;
  }
  if (typeof entry.sendAttempts === "number" && Number.isFinite(entry.sendAttempts)) {
    item.sendAttempts = entry.sendAttempts;
  }
  const localCommandArgs = normalizeOptionalString(entry.localCommandArgs);
  if (localCommandArgs) {
    item.localCommandArgs = localCommandArgs;
  }
  const localCommandName = normalizeOptionalString(entry.localCommandName);
  if (localCommandName) {
    item.localCommandName = localCommandName;
  }
  const sessionKey = normalizeOptionalString(entry.sessionKey);
  if (sessionKey) {
    item.sessionKey = sessionKey;
  }
  const agentId = normalizeOptionalString(entry.agentId);
  if (agentId) {
    item.agentId = normalizeAgentId(agentId);
  }
  const skillWorkshopRevision = normalizeSkillWorkshopRevision(entry.skillWorkshopRevision);
  if (skillWorkshopRevision) {
    item.skillWorkshopRevision = skillWorkshopRevision;
  }
  return item;
}

function normalizeStoredSession(value: unknown): StoredComposerSession | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const entry = value as Record<string, unknown>;
  const draft = typeof entry.draft === "string" ? entry.draft : undefined;
  const queue = Array.isArray(entry.queue)
    ? entry.queue
        .slice(0, MAX_STORED_QUEUE_ITEMS)
        .map(normalizeQueueItem)
        .filter((item): item is ChatQueueItem => item !== null)
    : undefined;
  if (!draft && (!queue || queue.length === 0)) {
    return null;
  }
  return {
    ...(draft ? { draft } : {}),
    ...(queue && queue.length > 0 ? { queue } : {}),
    updatedAt:
      typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
        ? entry.updatedAt
        : Date.now(),
  };
}

export function loadChatComposerSnapshot(
  state: Pick<
    ChatComposerPersistenceState,
    "settings" | "assistantAgentId" | "agentsList" | "hello"
  >,
  sessionKey: string,
): { draft: string; queue: ChatQueueItem[] } | null {
  const storage = composerStorage(state, sessionKey);
  try {
    const key = storageKeyForGateway(state.settings?.gatewayUrl);
    const storeSessionKey = storageSessionKeyForState(state, sessionKey);
    const session = normalizeStoredSession(readStore(storage, key).sessions[storeSessionKey]);
    if (!session) {
      return null;
    }
    return {
      draft: session.draft ?? "",
      queue: session.queue ?? [],
    };
  } catch {
    return null;
  }
}

export function persistChatComposerState(
  state: ChatComposerPersistenceState,
  sessionKey: string = state.sessionKey,
): void {
  if (!sessionKey.trim()) {
    return;
  }
  const storage = composerStorage(state, sessionKey);
  try {
    const key = storageKeyForGateway(state.settings?.gatewayUrl);
    const store = readStore(storage, key);
    const storeSessionKey = storageSessionKeyForState(state, sessionKey);
    const draft = state.chatMessage;
    const queue = state.chatQueue
      .slice(0, MAX_STORED_QUEUE_ITEMS)
      .map(serializeQueueItem)
      .filter((item): item is ChatQueueItem => item !== null);
    if (!draft && queue.length === 0) {
      delete store.sessions[storeSessionKey];
    } else {
      store.sessions[storeSessionKey] = {
        ...(draft ? { draft } : {}),
        ...(queue.length > 0 ? { queue } : {}),
        updatedAt: Date.now(),
      };
    }
    writeStore(storage, key, store);
  } catch {
    // Best-effort only: quota and privacy-mode storage errors should not break chat.
  }
}

export function removeStoredChatComposerQueueItem(
  state: Pick<
    ChatComposerPersistenceState,
    "settings" | "assistantAgentId" | "agentsList" | "hello"
  >,
  sessionKey: string,
  id: string,
): void {
  if (!sessionKey.trim() || !id.trim()) {
    return;
  }
  const storage = composerStorage(state, sessionKey);
  try {
    const key = storageKeyForGateway(state.settings?.gatewayUrl);
    const store = readStore(storage, key);
    const storeSessionKey = storageSessionKeyForState(state, sessionKey);
    const session = normalizeStoredSession(store.sessions[storeSessionKey]);
    if (!session?.queue?.length) {
      return;
    }
    const queue = session.queue.filter((item) => item.id !== id);
    if (!session.draft && queue.length === 0) {
      delete store.sessions[storeSessionKey];
    } else {
      store.sessions[storeSessionKey] = {
        ...(session.draft ? { draft: session.draft } : {}),
        ...(queue.length ? { queue } : {}),
        updatedAt: Date.now(),
      };
    }
    writeStore(storage, key, store);
  } catch {
    // Best-effort only: queue persistence must not make cancellation fail.
  }
}

export function persistStoredChatComposerQueue(
  state: ChatComposerScope,
  sessionKey: string,
  queue: ChatQueueItem[],
): void {
  if (!sessionKey.trim()) {
    return;
  }
  const storage = composerStorage(state, sessionKey);
  try {
    const key = storageKeyForGateway(state.settings?.gatewayUrl);
    const store = readStore(storage, key);
    const storeSessionKey = storageSessionKeyForState(state, sessionKey);
    const session = normalizeStoredSession(store.sessions[storeSessionKey]);
    const serializedQueue = queue
      .slice(0, MAX_STORED_QUEUE_ITEMS)
      .map(serializeQueueItem)
      .filter((item): item is ChatQueueItem => item !== null);
    if (!session?.draft && serializedQueue.length === 0) {
      delete store.sessions[storeSessionKey];
    } else {
      store.sessions[storeSessionKey] = {
        ...(session?.draft ? { draft: session.draft } : {}),
        ...(serializedQueue.length ? { queue: serializedQueue } : {}),
        updatedAt: Date.now(),
      };
    }
    writeStore(storage, key, store);
  } catch {
    // Best-effort only: queue persistence must not make send recovery fail.
  }
}

export function restoreChatComposerState(
  state: ChatComposerPersistenceState,
  options: RestoreOptions = {},
): boolean {
  const sessionKey = options.sessionKey ?? state.sessionKey;
  const snapshot = loadChatComposerSnapshot(state, sessionKey);
  if (!snapshot) {
    return false;
  }
  if (!options.preserveCurrent || !state.chatMessage) {
    state.chatMessage = snapshot.draft;
  }
  if ((!options.preserveCurrent && snapshot.queue.length > 0) || state.chatQueue.length === 0) {
    state.chatQueue = snapshot.queue;
  }
  return true;
}

export class ChatComposerPersistenceController implements ReactiveController {
  private timer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private ready = false;
  private lastPersisted: {
    sessionKey: string;
    chatMessage: string;
    chatQueue: ChatQueueItem[];
  } | null = null;

  constructor(
    host: ReactiveControllerHost,
    private readonly getState: () => ChatComposerPersistenceState | undefined,
  ) {
    host.addController(this);
  }

  hostDisconnected() {
    this.stop();
  }

  start() {
    const state = this.getState();
    if (!state) {
      return;
    }
    this.ready = true;
    this.lastPersisted = this.snapshot(state);
    // Super Pinkie patch apply-composer-drafts: mirror keystrokes durably and flush the
    // composer synchronously when the page is hidden (Safari tears the page down as soon as
    // the callback returns, so it cannot wait for the debounce).
    pinkieCaptureComposerInput();
    this.removeDraftFlush();
    this.draftFlush = () => {
      this.schedule();
      this.persistNow();
    };
    globalThis.document?.addEventListener?.("visibilitychange", this.draftFlush, {
      capture: true,
    });
  }

  stop() {
    this.persistNow();
    this.ready = false;
    this.clearTimer();
    this.removeDraftFlush();
  }

  private draftFlush: (() => void) | null = null;

  private removeDraftFlush() {
    if (this.draftFlush) {
      globalThis.document?.removeEventListener?.("visibilitychange", this.draftFlush, {
        capture: true,
      });
      this.draftFlush = null;
    }
  }

  restore(options: RestoreOptions = {}): boolean {
    const state = this.getState();
    if (!state) {
      return false;
    }
    const restored = restoreChatComposerState(state, options);
    this.lastPersisted = this.snapshot(state);
    return restored;
  }

  schedule() {
    this.persist(false);
  }

  persistNow() {
    this.persist(true);
  }

  persistChangedState() {
    // Super Pinkie patch apply-composer-drafts: save draft edits immediately, not only queue
    // changes, so a refresh or App exit right after typing keeps the text.
    this.persistNow();
  }

  private persist(immediate: boolean) {
    const state = this.getState();
    if (!this.ready || !state || this.isUnchanged(state)) {
      return;
    }
    this.clearTimer();
    if (!immediate) {
      this.timer = globalThis.setTimeout(
        () => this.persistNow(),
        CHAT_COMPOSER_DRAFT_PERSIST_DELAY_MS,
      );
      return;
    }
    persistChatComposerState(state);
    this.lastPersisted = this.snapshot(state);
  }

  private clearTimer() {
    if (this.timer === null) {
      return;
    }
    globalThis.clearTimeout(this.timer);
    this.timer = null;
  }

  private isUnchanged(state: ChatComposerPersistenceState): boolean {
    const last = this.lastPersisted;
    return Boolean(
      last &&
      last.sessionKey === state.sessionKey &&
      last.chatMessage === state.chatMessage &&
      last.chatQueue === state.chatQueue,
    );
  }

  private snapshot(state: ChatComposerPersistenceState) {
    return {
      sessionKey: state.sessionKey,
      chatMessage: state.chatMessage,
      chatQueue: state.chatQueue,
    };
  }
}
