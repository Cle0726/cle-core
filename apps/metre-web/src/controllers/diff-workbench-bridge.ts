// K8-3 lane W8: diff panel + workbench real-data bridge.
//
// Pure-logic (no DOM) controller that bridges two already-shipped pure
// modules -- `components/diff/diff-parser.ts` and
// `components/workbench/workbench-tabs-store.ts` -- to live gateway data:
//   1. Aggregates `agent_patch` / patch-shaped `provider_event` thread
//      events into a per-thread, per-file unified diff text that always
//      parses cleanly with `parseUnifiedDiff`, with an optional RPC
//      refresh that overrides the aggregated text and falls back to it on
//      failure.
//   2. Gates workbench file/terminal tabs behind explicit capabilities: an
//      unsupported capability never adds a tab, full stop.
//
// Scope boundary: this file and its sibling test file only. No DOM, no
// global `window`/`document`, zero `any`, zero third-party brand names.

import { parseGitDiffHeader, parseUnifiedDiff, splitDiffRecords, type ParsedDiff } from "../components/diff/diff-parser.js";
import {
  activateWorkbenchTab,
  closeWorkbenchTab,
  createEmptyWorkbenchTabsState,
  openWorkbenchTab,
  sanitizeWorkbenchPath,
  type CloseTabResult,
  type WorkbenchTabsState,
} from "../components/workbench/workbench-tabs-store.js";
import type { ThreadEventEnvelope } from "../transport/rpc-types.js";

export interface DiffWorkbenchBridgeRpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface DiffWorkbenchBridgeCapabilities {
  readonly fileRead: boolean;
  readonly terminal: boolean;
  readonly diffRpc?: boolean;
}

export type OpenTabFailureReason = "unsupported" | "invalid_path" | "not_found";

export interface OpenTabOutcome {
  readonly opened: boolean;
  readonly reason?: OpenTabFailureReason;
  readonly tabId?: string;
}

export interface TabOutputEntry {
  readonly content: string;
  readonly exited: boolean;
  readonly exitCode: number | null;
  readonly error: string | null;
}

export interface DiffWorkbenchBridgeSnapshot {
  readonly activeThreadId: string | null;
  readonly diffText: string;
  readonly parsedDiff: ParsedDiff;
  readonly diffError: string | null;
  readonly capabilities: Readonly<Required<DiffWorkbenchBridgeCapabilities>>;
  readonly tabsState: WorkbenchTabsState;
  readonly activeContent: string | null;
  readonly tabOutputs: Readonly<Record<string, TabOutputEntry>>;
}

export interface DiffWorkbenchBridgeOptions {
  readonly capabilities?: DiffWorkbenchBridgeCapabilities;
  readonly rpc?: DiffWorkbenchBridgeRpc;
  readonly diffRpcMethod?: string;
  readonly fileReadMethod?: string;
  /** Use the native, session-scoped workspace preview instead of the legacy port. */
  readonly sessionFileRead?: boolean;
  readonly now?: () => number;
  readonly maxTabs?: number;
  readonly terminalBufferLimit?: number;
}

export interface DiffWorkbenchBridge {
  getSnapshot(): DiffWorkbenchBridgeSnapshot;
  subscribe(listener: (snapshot: DiffWorkbenchBridgeSnapshot) => void): () => void;
  ingestThreadEvent(envelope: ThreadEventEnvelope): void;
  ingestThreadEvents(envelopes: readonly ThreadEventEnvelope[]): void;
  refreshDiff(threadId: string): Promise<void>;
  setActiveThread(threadId: string | null): void;
  openFileTab(filePath: string, label?: string): Promise<OpenTabOutcome>;
  openTerminalTab(sessionId: string, label?: string): OpenTabOutcome;
  ingestTerminalEvent(
    eventName: "terminal.data" | "terminal.exit",
    payload: unknown,
  ): OpenTabOutcome;
  selectTab(tabId: string): void;
  closeTab(tabId: string, options?: { readonly force?: boolean }): CloseTabResult;
  dispose(): void;
}

const DEFAULT_DIFF_RPC_METHOD = "pinkie.engines.diff";
const DEFAULT_FILE_READ_METHOD = "pinkie.fs.read";
const DEFAULT_TERMINAL_BUFFER_LIMIT = 64 * 1024;

const NEW_PATH_RE = /^\+\+\+ (?:b\/(.*)|\/dev\/null)$/;
const OLD_PATH_RE = /^--- (?:a\/(.*)|\/dev\/null)$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFiniteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asFiniteNumberOrDefault(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function firstString(...values: readonly unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return null;
}

function hasDiffFields(payload: Readonly<Record<string, unknown>>): boolean {
  if (firstString(payload.diff, payload.unifiedDiff, payload.patch) !== null) {
    return true;
  }
  if (typeof payload.path !== "string") {
    return false;
  }
  return (
    Array.isArray(payload.hunks) ||
    Array.isArray(payload.addedLines) ||
    Array.isArray(payload.removedLines) ||
    typeof payload.before === "string" ||
    typeof payload.after === "string"
  );
}

/** Recognizes an `agent_patch` event, or a patch-shaped `turn_item.updated` provider event. */
function extractPatchPayload(envelope: ThreadEventEnvelope): Record<string, unknown> | null {
  const payload = envelope.payload;
  if (!isPlainRecord(payload)) {
    return null;
  }
  if (envelope.kind === "agent_patch") {
    return payload;
  }
  if (envelope.kind === "provider_event" && payload.adapterKind === "turn_item.updated") {
    return payload.kind === "patch" || hasDiffFields(payload) ? payload : null;
  }
  return null;
}

function buildDiffFileHeader(path: string): string {
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}`;
}

function pathFromBlockLines(lines: readonly string[]): string | null {
  for (const line of lines) {
    const match = NEW_PATH_RE.exec(line);
    if (match?.[1]) {
      return match[1];
    }
  }
  for (const line of lines) {
    const match = OLD_PATH_RE.exec(line);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

interface DiffBlock {
  readonly path: string;
  readonly block: string;
}

/** Splits a (possibly multi-file) unified diff into per-file blocks, synthesizing a header for any file missing one. */
function splitDiffIntoBlocks(text: string): readonly DiffBlock[] {
  const lines = splitDiffRecords(text);
  const blocks: DiffBlock[] = [];
  let currentLines: string[] = [];
  let currentPath: string | null = null;

  const flush = (): void => {
    if (currentLines.length === 0) {
      return;
    }
    const path = currentPath ?? pathFromBlockLines(currentLines);
    if (path !== null) {
      if (currentPath === null) {
        currentLines.unshift(`diff --git a/${path} b/${path}`);
      }
      blocks.push({ path, block: currentLines.join("\n") });
    }
    currentLines = [];
    currentPath = null;
  };

  for (const line of lines) {
    const gitMatch = parseGitDiffHeader(line);
    if (gitMatch) {
      flush();
      currentPath = gitMatch.newPath || gitMatch.oldPath || null;
    }
    currentLines.push(line);
  }
  flush();
  return blocks;
}

function synthesizeHunkText(hunkRaw: unknown): string | null {
  if (!isPlainRecord(hunkRaw)) {
    return null;
  }
  const linesInput = Array.isArray(hunkRaw.lines) ? hunkRaw.lines : [];
  const bodyLines: string[] = [];
  let oldCount = 0;
  let newCount = 0;
  for (const lineRaw of linesInput) {
    if (!isPlainRecord(lineRaw)) {
      continue;
    }
    const content = typeof lineRaw.content === "string" ? lineRaw.content : "";
    if (lineRaw.type === "add") {
      bodyLines.push(`+${content}`);
      newCount += 1;
    } else if (lineRaw.type === "del") {
      bodyLines.push(`-${content}`);
      oldCount += 1;
    } else {
      bodyLines.push(` ${content}`);
      oldCount += 1;
      newCount += 1;
    }
  }
  const oldStart = asFiniteNumberOrDefault(hunkRaw.oldStart, 1);
  const newStart = asFiniteNumberOrDefault(hunkRaw.newStart, 1);
  const header = typeof hunkRaw.header === "string" && hunkRaw.header.length > 0 ? ` ${hunkRaw.header}` : "";
  const hunkHeader = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${header}`;
  return [hunkHeader, ...bodyLines].join("\n");
}

function synthesizeFromHunks(path: string, hunksInput: unknown): string {
  const list = Array.isArray(hunksInput) ? hunksInput : [];
  const hunkTexts = list.map(synthesizeHunkText).filter((text): text is string => text !== null);
  const header = buildDiffFileHeader(path);
  return hunkTexts.length > 0 ? `${header}\n${hunkTexts.join("\n")}` : header;
}

function toStringLines(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function synthesizeFromAddedRemoved(path: string, addedRaw: unknown, removedRaw: unknown): string {
  const added = toStringLines(addedRaw);
  const removed = toStringLines(removedRaw);
  const header = buildDiffFileHeader(path);
  if (added.length === 0 && removed.length === 0) {
    return header;
  }
  const hunkHeader = `@@ -1,${removed.length} +1,${added.length} @@`;
  const bodyLines = [...removed.map((line) => `-${line}`), ...added.map((line) => `+${line}`)];
  return `${header}\n${hunkHeader}\n${bodyLines.join("\n")}`;
}

function synthesizeFromBeforeAfter(path: string, before: string, after: string): string {
  const removed = before.length > 0 ? before.split("\n") : [];
  const added = after.length > 0 ? after.split("\n") : [];
  return synthesizeFromAddedRemoved(path, added, removed);
}

/** Extracts diff blocks (raw or synthesized) from one patch-shaped payload. */
function diffBlocksFromPayload(payload: Readonly<Record<string, unknown>>): readonly DiffBlock[] {
  const rawDiff = firstString(payload.diff, payload.unifiedDiff, payload.patch);
  if (rawDiff !== null) {
    return splitDiffIntoBlocks(rawDiff);
  }
  const path = typeof payload.path === "string" ? payload.path : null;
  if (path === null) {
    return [];
  }
  if (Array.isArray(payload.hunks)) {
    return [{ path, block: synthesizeFromHunks(path, payload.hunks) }];
  }
  if (Array.isArray(payload.addedLines) || Array.isArray(payload.removedLines)) {
    return [{ path, block: synthesizeFromAddedRemoved(path, payload.addedLines, payload.removedLines) }];
  }
  if (typeof payload.before === "string" || typeof payload.after === "string") {
    const before = typeof payload.before === "string" ? payload.before : "";
    const after = typeof payload.after === "string" ? payload.after : "";
    return [{ path, block: synthesizeFromBeforeAfter(path, before, after) }];
  }
  return [];
}

function extractDiffTextFromRpcResult(raw: unknown): string | null {
  if (typeof raw === "string") {
    return raw;
  }
  if (isPlainRecord(raw)) {
    return firstString(raw.diffText, raw.diff, raw.unifiedDiff, raw.patch);
  }
  return null;
}

function extractFileContent(raw: unknown): string | null {
  if (typeof raw === "string") {
    return raw;
  }
  if (isPlainRecord(raw)) {
    // Empty files are valid. Only fall back to aliases for non-string fields.
    for (const value of [raw.content, raw.text, raw.data]) {
      if (typeof value === "string") {
        return value;
      }
    }
  }
  return null;
}

function readSessionFileContent(raw: unknown, sessionKey: string | null): string | null {
  if (!isPlainRecord(raw) || raw.sessionKey !== sessionKey || !isPlainRecord(raw.file)) {
    return null;
  }
  return typeof raw.file.content === "string" ? raw.file.content : null;
}

/** K8-3 diff + workbench real-data bridge. See module header for scope. */
class DiffWorkbenchBridgeImpl implements DiffWorkbenchBridge {
  private readonly capabilities: Readonly<Required<DiffWorkbenchBridgeCapabilities>>;
  private readonly rpc: DiffWorkbenchBridgeRpc | undefined;
  private readonly diffRpcMethod: string;
  private readonly fileReadMethod: string;
  private readonly sessionFileRead: boolean;
  private readonly now: () => number;
  private readonly maxTabs: number | undefined;
  private readonly terminalBufferLimit: number;

  private activeThreadId: string | null = null;
  private readonly threadDiffBlocks = new Map<string, Map<string, string>>();
  private readonly rpcDiffOverride = new Map<string, string>();
  private readonly diffErrors = new Map<string, string | null>();
  private readonly pendingDiffs = new Map<string, symbol>();
  private readonly pendingReads = new Map<string, symbol>();
  private tabsState: WorkbenchTabsState = createEmptyWorkbenchTabsState();
  private readonly tabOutputs = new Map<string, TabOutputEntry>();
  private readonly listeners = new Set<(snapshot: DiffWorkbenchBridgeSnapshot) => void>();
  private disposed = false;

  constructor(options: DiffWorkbenchBridgeOptions) {
    this.capabilities = {
      fileRead: options.capabilities?.fileRead ?? false,
      terminal: options.capabilities?.terminal ?? false,
      diffRpc: options.capabilities?.diffRpc ?? false,
    };
    this.rpc = options.rpc;
    this.diffRpcMethod = options.diffRpcMethod ?? DEFAULT_DIFF_RPC_METHOD;
    this.fileReadMethod = options.fileReadMethod ?? DEFAULT_FILE_READ_METHOD;
    this.sessionFileRead = options.sessionFileRead ?? false;
    this.now = options.now ?? (() => Date.now());
    this.maxTabs = options.maxTabs;
    this.terminalBufferLimit = options.terminalBufferLimit ?? DEFAULT_TERMINAL_BUFFER_LIMIT;
  }

  // --- Diff aggregation ----------------------------------------------------

  ingestThreadEvent(envelope: ThreadEventEnvelope): void {
    this.applyEnvelope(envelope);
    this.emit();
  }

  ingestThreadEvents(envelopes: readonly ThreadEventEnvelope[]): void {
    for (const envelope of envelopes) {
      this.applyEnvelope(envelope);
    }
    this.emit();
  }

  private applyEnvelope(envelope: ThreadEventEnvelope): void {
    const payload = extractPatchPayload(envelope);
    if (payload === null) {
      return;
    }
    const blocks = diffBlocksFromPayload(payload);
    if (blocks.length === 0) {
      return;
    }
    let fileMap = this.threadDiffBlocks.get(envelope.threadId);
    if (!fileMap) {
      fileMap = new Map();
      this.threadDiffBlocks.set(envelope.threadId, fileMap);
    }
    for (const { path, block } of blocks) {
      fileMap.set(path, block);
    }
    // Fresher event data always wins over a previously cached RPC snapshot.
    this.pendingDiffs.delete(envelope.threadId);
    this.rpcDiffOverride.delete(envelope.threadId);
    this.diffErrors.delete(envelope.threadId);
  }

  async refreshDiff(threadId: string): Promise<void> {
    if (this.disposed || !this.capabilities.diffRpc || !this.rpc) {
      return;
    }
    const request = Symbol();
    this.pendingDiffs.set(threadId, request);
    try {
      const raw = await this.rpc.request(this.diffRpcMethod, { threadId });
      if (this.pendingDiffs.get(threadId) !== request) {
        return;
      }
      const diffText = extractDiffTextFromRpcResult(raw);
      if (diffText === null) {
        throw new Error("diff RPC 返回了无法识别的结果");
      }
      this.rpcDiffOverride.set(threadId, diffText);
      this.diffErrors.set(threadId, null);
    } catch (error) {
      if (this.pendingDiffs.get(threadId) !== request) {
        return;
      }
      this.rpcDiffOverride.delete(threadId);
      const message = error instanceof Error ? error.message : String(error);
      this.diffErrors.set(threadId, `刷新差异失败，已回退到事件聚合结果：${message}`);
    }
    this.pendingDiffs.delete(threadId);
    this.emit();
  }

  setActiveThread(threadId: string | null): void {
    if (this.sessionFileRead && this.activeThreadId !== threadId) {
      // File tabs belong to the selected workspace; retain terminal tabs.
      let next = this.tabsState;
      for (const tab of next.tabs) {
        if (tab.kind === "file") {
          next = closeWorkbenchTab(next, tab.id).state;
        }
      }
      this.applyOpenedTabs(next);
    }
    this.activeThreadId = threadId;
    this.emit();
  }

  private aggregatedDiffText(threadId: string): string {
    const fileMap = this.threadDiffBlocks.get(threadId);
    if (!fileMap || fileMap.size === 0) {
      return "";
    }
    return Array.from(fileMap.values()).join("\n\n");
  }

  private projectDiffText(threadId: string | null): string {
    if (threadId === null) {
      return "";
    }
    return this.rpcDiffOverride.get(threadId) ?? this.aggregatedDiffText(threadId);
  }

  // --- Workbench tabs --------------------------------------------------------

  private applyOpenedTabs(next: WorkbenchTabsState): void {
    // LRU eviction bypasses closeTab, so invalidate reads and buffers here too.
    const liveIds = new Set(next.tabs.map((tab) => tab.id));
    for (const tab of this.tabsState.tabs) {
      if (!liveIds.has(tab.id)) {
        this.pendingReads.delete(tab.id);
        this.tabOutputs.delete(tab.id);
      }
    }
    this.tabsState = next;
  }

  async openFileTab(filePath: string, label?: string): Promise<OpenTabOutcome> {
    if (this.disposed || !this.capabilities.fileRead) {
      return { opened: false, reason: "unsupported" };
    }
    const sessionKey = this.activeThreadId;
    const path = this.sessionFileRead ? sanitizeWorkbenchPath(filePath) : filePath;
    if (!path || (this.sessionFileRead && !sessionKey)) {
      return { opened: false, reason: "invalid_path" };
    }
    const tabId = `file:${path}`;
    const previousState = this.tabsState;
    const nextState = openWorkbenchTab(
      previousState,
      { id: tabId, kind: "file", label: label ?? path, path },
      this.now(),
      this.maxTabs as number,
    );
    if (nextState === previousState) {
      return { opened: false, reason: "invalid_path" };
    }
    this.applyOpenedTabs(nextState);
    const resolvedTabId = nextState.activeTabId ?? tabId;
    const request = Symbol();
    this.pendingReads.set(resolvedTabId, request);

    this.tabOutputs.delete(resolvedTabId);
    this.emit();

    let content = "";
    let error: string | null = null;
    if (this.rpc) {
      try {
        const raw = this.sessionFileRead
          ? await this.rpc.request("sessions.files.get", { sessionKey, path })
          : await this.rpc.request(this.fileReadMethod, { path: filePath });
        const read = this.sessionFileRead
          ? readSessionFileContent(raw, sessionKey)
          : extractFileContent(raw);
        if (read === null) {
          error = "文件内容读取失败：返回结果无法识别";
        } else {
          content = read;
        }
      } catch (err) {
        error = this.sessionFileRead
          ? "文件无法预览"
          : err instanceof Error
            ? err.message
            : String(err);
      }
    } else {
      error = "未提供 RPC 端口，无法读取文件内容";
    }
    if (this.pendingReads.get(resolvedTabId) === request) {
      this.pendingReads.delete(resolvedTabId);
      this.tabOutputs.set(resolvedTabId, { content, exited: false, exitCode: null, error });
      this.emit();
    }
    return { opened: true, tabId: resolvedTabId };
  }

  openTerminalTab(sessionId: string, label?: string): OpenTabOutcome {
    if (!this.capabilities.terminal) {
      return { opened: false, reason: "unsupported" };
    }
    const tabId = `terminal:${sessionId}`;
    const nextState = openWorkbenchTab(
      this.tabsState,
      { id: tabId, kind: "terminal", label: label ?? sessionId },
      this.now(),
      this.maxTabs as number,
    );
    this.applyOpenedTabs(nextState);
    if (!this.tabOutputs.has(tabId)) {
      this.tabOutputs.set(tabId, { content: "", exited: false, exitCode: null, error: null });
    }
    this.emit();
    return { opened: true, tabId };
  }

  ingestTerminalEvent(eventName: "terminal.data" | "terminal.exit", payload: unknown): OpenTabOutcome {
    if (!this.capabilities.terminal) {
      return { opened: false, reason: "unsupported" };
    }
    if (!isPlainRecord(payload) || typeof payload.sessionId !== "string") {
      return { opened: false, reason: "invalid_path" };
    }
    const tabId = `terminal:${payload.sessionId}`;
    const existing = this.tabOutputs.get(tabId);
    if (!existing) {
      return { opened: false, reason: "not_found" };
    }
    if (eventName === "terminal.data") {
      const chunk = firstString(payload.data, payload.chunk) ?? "";
      const combined = existing.content + chunk;
      const trimmed =
        combined.length > this.terminalBufferLimit
          ? combined.slice(combined.length - this.terminalBufferLimit)
          : combined;
      this.tabOutputs.set(tabId, { ...existing, content: trimmed });
    } else {
      this.tabOutputs.set(tabId, {
        ...existing,
        exited: true,
        exitCode: asFiniteNumberOrNull(payload.exitCode),
      });
    }
    this.emit();
    return { opened: true, tabId };
  }

  selectTab(tabId: string): void {
    this.tabsState = activateWorkbenchTab(this.tabsState, tabId, this.now());
    this.emit();
  }

  closeTab(tabId: string, options?: { readonly force?: boolean }): CloseTabResult {
    const result = closeWorkbenchTab(this.tabsState, tabId, options?.force ?? false);
    this.tabsState = result.state;
    if (!result.blockedByDirtyState) {
      this.pendingReads.delete(tabId);
      this.tabOutputs.delete(tabId);
    }
    this.emit();
    return result;
  }

  // --- Reactive subscription ---------------------------------------------------

  getSnapshot(): DiffWorkbenchBridgeSnapshot {
    const diffText = this.projectDiffText(this.activeThreadId);
    const activeTabId = this.tabsState.activeTabId;
    return {
      activeThreadId: this.activeThreadId,
      diffText,
      parsedDiff: parseUnifiedDiff(diffText),
      diffError: this.activeThreadId !== null ? this.diffErrors.get(this.activeThreadId) ?? null : null,
      capabilities: this.capabilities,
      tabsState: this.tabsState,
      activeContent: activeTabId !== null ? this.tabOutputs.get(activeTabId)?.content ?? null : null,
      tabOutputs: Object.fromEntries(this.tabOutputs),
    };
  }

  subscribe(listener: (snapshot: DiffWorkbenchBridgeSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.threadDiffBlocks.clear();
    this.rpcDiffOverride.clear();
    this.diffErrors.clear();
    this.pendingDiffs.clear();
    this.pendingReads.clear();
    this.tabOutputs.clear();
  }

  private emit(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}

export function createDiffWorkbenchBridge(options: DiffWorkbenchBridgeOptions = {}): DiffWorkbenchBridge {
  return new DiffWorkbenchBridgeImpl(options);
}
