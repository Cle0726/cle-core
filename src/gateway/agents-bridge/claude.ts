// K8-2 P5-1: Claude Code adapter for the provider-adapter contract.
// It only drives the official `claude` CLI already installed on this machine (stream-json over stdio).
// It never reads, stores or forwards login information: authentication stays inside the CLI itself.
// Not wired to engines-bridge or the legacy session path yet (that is the later P210 switch-over).
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface, type Interface } from "node:readline";
import { redactSensitiveText } from "../../logging/redact.js";
import { ClaudeProcessGroup, type Platform, type ProcessSignal } from "./process-group.js";
import {
  classifyAdapterFailure,
  createAdapterEvent,
  normalizeRuntimePolicy,
  type AdapterEvent,
  type NormalizedRuntimePolicy,
  type RuntimeInteractionMode,
  type RuntimeMode,
  type RuntimePolicy,
} from "./provider-adapter.js";
import { captureStderr, type StderrBuffer } from "./stderr-diagnostics.js";

const TERMINAL: ReadonlySet<TurnStatus> = new Set([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);
const LIVE: ReadonlySet<TurnStatus> = new Set(["starting", "running"]);
const MODE_FLAGS: Readonly<Record<RuntimeMode, string>> = Object.freeze({
  "full-access": "bypassPermissions",
  auto: "acceptEdits",
  "auto-accept-edits": "acceptEdits",
  "approval-required": "default",
});
const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]]{0,80}$/;
const SAFE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOW = new Set(["allow", "accept", "accepted", "approve", "approved"]);

export type ClaudeSpawnOptions = {
  cwd: string | undefined;
  env?: NodeJS.ProcessEnv;
  stdio: ["pipe", "pipe", "pipe"];
  windowsHide: true;
  shell: boolean;
};

export type ClaudeSpawnImpl = (
  command: string,
  args: string[],
  options: ClaudeSpawnOptions,
) => ChildProcess;

export type ClaudeAdapterOptions = {
  spawnImpl?: ClaudeSpawnImpl;
  command?: string;
  interruptSettleMs?: number;
  env?: Record<string, string | undefined>;
  /** K8 §3.4: process-group lifecycle knobs (all optional, test-injectable). */
  platform?: Platform;
  processGroupStateDir?: string;
  watchdogIntervalMs?: number;
  spawnWatchdogImpl?: ConstructorParameters<typeof ClaudeProcessGroup>[0]["spawnWatchdogImpl"];
  writeFileSyncImpl?: ConstructorParameters<typeof ClaudeProcessGroup>[0]["writeFileSyncImpl"];
  processGroupReapImpl?: (pid: number, signal?: ProcessSignal) => Promise<void>;
};

type TurnStatus =
  | "idle"
  | "starting"
  | "running"
  | "completed"
  | "failed"
  | "interrupted"
  | "cancelled";

type TurnState = {
  id: string;
  status: TurnStatus;
  lastUuid: string | null;
  pendingOutputs?: Map<string, "command" | "patch">;
  usage?: TurnUsage;
};
type ChildState = { id: string; status: string; background?: boolean };
type ApprovalState = { threadId: string; turnId: string; tool: unknown; input: unknown };
type ProcessState = {
  child: ChildProcess;
  mode: string;
  lines: Interface | null;
  control: number;
  group: ClaudeProcessGroup | null;
  stderr: StderrBuffer;
};
type TaskOwner = { kind: "child" | "background"; id: string };
type HistoryEntry = { turnId: string; uuid: string | null };

type ThreadState = {
  threadId: string;
  providerThreadId: string | null;
  started: boolean;
  forkFrom: string | null;
  resumeAt: string | null;
  model: string | null;
  proc: ProcessState | null;
  mode: string | null;
  turns: Map<string, TurnState>;
  resultQueue: TurnState[];
  children: Map<string, ChildState>;
  background: Map<string, string>;
  taskOwner: Map<string, TaskOwner>;
  history: HistoryEntry[];
  limitResetAt: number | undefined;
  settle: (() => void) | null;
  cwd: string | undefined;
};

type RateLimitInfo = { status?: string; resetsAt?: unknown };

// K8: token counts the Claude 2.1 stream carries on `message_delta.usage` (and the
// final `result`). Normalized to the adapter's camelCase keys, additive only.
type TurnUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
};

type ProviderMessage = {
  type?: string;
  subtype?: string;
  uuid?: string;
  session_id?: string;
  message?: { id?: string; content?: unknown };
  event?: {
    type?: string;
    delta?: {
      type?: string;
      text?: string;
      thinking?: string;
      estimated_tokens?: number;
      signature?: string;
    };
    usage?: Record<string, unknown>;
  };
  rate_limit_info?: RateLimitInfo;
  request_id?: string;
  request?: { subtype?: string; tool_name?: string; input?: unknown };
  task_id?: string;
  task_type?: string;
  tool_use_id?: string;
  tool_use_result?: { stdout?: unknown; stderr?: unknown; structuredPatch?: unknown };
  status?: string;
  is_error?: boolean;
  result?: string;
  usage?: Record<string, unknown>;
  api_error_status?: unknown;
};

type ContentBlock = {
  type?: string;
  text?: string;
  id: string;
  name: string;
  input?: { run_in_background?: unknown };
  tool_use_id: string;
  is_error?: unknown;
};

type StartTurnParams = {
  threadId: string;
  turnId: string;
  input?: unknown;
  policy?: RuntimePolicy;
  model?: string | null;
};
type EnsureThreadParams = {
  threadId: string;
  policy?: RuntimePolicy;
  model?: string | null;
  providerThreadId?: unknown;
};
type ResumeThreadParams = {
  threadId: string;
  providerThreadId: unknown;
  policy?: RuntimePolicy;
  model?: string | null;
};
type RuntimeRequestParams = {
  threadId?: string;
  requestId: string;
  decision: unknown;
  input?: unknown;
};

// Permission mode a Claude process should run in. Claude has no sandbox/approvalPolicy knobs, so
// those policy fields are ignored; "auto" maps to the stricter acceptEdits, never to bypass.
export function claudePermissionMode(runtime: {
  runtimeMode: RuntimeMode;
  interactionMode: RuntimeInteractionMode;
}): string {
  return runtime.interactionMode === "plan" ? "plan" : MODE_FLAGS[runtime.runtimeMode];
}

const toMs = (value: unknown): number | undefined => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0
    ? n < 1e12
      ? Math.round(n * 1000)
      : Math.round(n)
    : undefined;
};

// K8: map the stream's snake_case usage (message_delta.usage / result.usage) to the
// adapter's camelCase token fields. Only counts; never carries message content.
const normalizeTurnUsage = (raw: Record<string, unknown>): TurnUsage | null => {
  const pick = (key: string): number | undefined => {
    const n = Number(raw[key]);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const inputTokens = pick("input_tokens");
  const outputTokens = pick("output_tokens");
  if (inputTokens === undefined && outputTokens === undefined) {
    return null;
  }
  const usage: TurnUsage = { inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 };
  const cacheRead = pick("cache_read_input_tokens");
  if (cacheRead !== undefined) {
    usage.cacheReadTokens = cacheRead;
  }
  const cacheCreation = pick("cache_creation_input_tokens");
  if (cacheCreation !== undefined) {
    usage.cacheCreationTokens = cacheCreation;
  }
  return usage;
};

// Later message_delta usages are cumulative for the turn; keep the max of each counter so a
// partial earlier delta is never lost to a smaller later one.
const mergeUsage = (prev: TurnUsage | undefined, next: TurnUsage): TurnUsage => {
  if (!prev) {
    return next;
  }
  return {
    inputTokens: Math.max(prev.inputTokens, next.inputTokens),
    outputTokens: Math.max(prev.outputTokens, next.outputTokens),
    ...(next.cacheReadTokens !== undefined || prev.cacheReadTokens !== undefined
      ? { cacheReadTokens: Math.max(prev.cacheReadTokens ?? 0, next.cacheReadTokens ?? 0) }
      : {}),
    ...(next.cacheCreationTokens !== undefined || prev.cacheCreationTokens !== undefined
      ? {
          cacheCreationTokens: Math.max(
            prev.cacheCreationTokens ?? 0,
            next.cacheCreationTokens ?? 0,
          ),
        }
      : {}),
  };
};

const errorField = (error: unknown, key: "message" | "code"): unknown =>
  error !== null && typeof error === "object" ? (error as Record<string, unknown>)[key] : undefined;

// The SessionRuntime contract types methods as `(...args: unknown[]) => unknown`; under
// strictFunctionTypes that shape rejects precise parameter types, so conformance is asserted
// structurally at runtime (see `assertSessionRuntime` in the tests) instead of via `implements`.
export class ClaudeAdapter {
  readonly spawnImpl: ClaudeSpawnImpl;
  readonly command: string;
  readonly interruptSettleMs: number;
  readonly env: Record<string, string | undefined>;
  readonly platform: Platform;
  readonly processGroupStateDir: string | undefined;
  readonly watchdogIntervalMs: number | undefined;
  readonly spawnWatchdogImpl: ConstructorParameters<
    typeof ClaudeProcessGroup
  >[0]["spawnWatchdogImpl"];
  readonly writeFileSyncImpl: ConstructorParameters<
    typeof ClaudeProcessGroup
  >[0]["writeFileSyncImpl"];
  readonly processGroupReapImpl:
    | ((pid: number, signal?: ProcessSignal) => Promise<void>)
    | undefined;
  readonly pendingReaps: Array<Promise<void>> = [];
  readonly threads = new Map<string, ThreadState>();
  readonly approvals = new Map<string, Map<string, ApprovalState>>();
  queue: AdapterEvent[] = [];
  waiters: Array<(result: IteratorResult<AdapterEvent, undefined>) => void> = [];
  closed = false;

  constructor({
    spawnImpl = spawn,
    command = "claude",
    interruptSettleMs = 3000,
    env = {},
    platform,
    processGroupStateDir,
    watchdogIntervalMs,
    spawnWatchdogImpl,
    writeFileSyncImpl,
    processGroupReapImpl,
  }: ClaudeAdapterOptions = {}) {
    this.spawnImpl = spawnImpl;
    this.command = command;
    this.interruptSettleMs = interruptSettleMs;
    this.env = { ...env };
    this.platform = platform ?? process.platform;
    this.processGroupStateDir = processGroupStateDir;
    this.watchdogIntervalMs = watchdogIntervalMs;
    this.spawnWatchdogImpl = spawnWatchdogImpl;
    this.writeFileSyncImpl = writeFileSyncImpl;
    this.processGroupReapImpl = processGroupReapImpl;
  }

  // ---- event stream (single consumer) ----
  emit(kind: string, fields: Record<string, unknown>): void {
    const event = createAdapterEvent(kind, fields);
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: event, done: false });
    } else {
      this.queue.push(event);
    }
  }
  async *events(): AsyncGenerator<AdapterEvent, void, unknown> {
    while (true) {
      const queued = this.queue.shift();
      if (queued) {
        yield queued;
        continue;
      }
      if (this.closed) {
        return;
      }
      const next = await new Promise<IteratorResult<AdapterEvent, undefined>>((resolve) => {
        this.waiters.push(resolve);
      });
      if (next.done) {
        return;
      }
      yield next.value;
    }
  }

  // ---- state ----
  state(threadId: string): ThreadState {
    if (typeof threadId !== "string" || !threadId) {
      throw new TypeError("threadId must be a non-empty string");
    }
    let state = this.threads.get(threadId);
    if (!state) {
      state = {
        threadId,
        providerThreadId: null,
        started: false,
        forkFrom: null,
        resumeAt: null,
        model: null,
        proc: null,
        mode: null,
        turns: new Map(),
        resultQueue: [],
        children: new Map(),
        background: new Map(),
        taskOwner: new Map(),
        history: [],
        limitResetAt: undefined,
        settle: null,
        cwd: undefined,
      };
      this.threads.set(threadId, state);
    }
    return state;
  }
  turn(state: ThreadState, turnId: string): TurnState {
    let turn = state.turns.get(turnId);
    if (!turn) {
      turn = { id: turnId, status: "idle", lastUuid: null };
      state.turns.set(turnId, turn);
    }
    return turn;
  }
  liveTurn(state: ThreadState): TurnState | undefined {
    return state.resultQueue.find((t) => LIVE.has(t.status));
  }
  pendingBackground(state: ThreadState): number {
    return [...state.background.values()].filter((s) => s === "running").length;
  }

  // ---- process plumbing ----
  spawnArgs(state: ThreadState, runtime: NormalizedRuntimePolicy): string[] {
    const args = [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-prompt-tool",
      "stdio",
      "--permission-mode",
      claudePermissionMode(runtime),
    ];
    if (state.model) {
      args.push("--model", state.model);
    }
    if (state.forkFrom) {
      args.push(
        "--resume",
        state.forkFrom,
        "--fork-session",
        "--session-id",
        state.providerThreadId as string,
      );
    } else if (state.started) {
      args.push("--resume", state.providerThreadId as string);
    } else {
      args.push("--session-id", state.providerThreadId as string);
    }
    if (state.resumeAt) {
      args.push("--resume-session-at", state.resumeAt);
    }
    return args;
  }
  ensureProcess(state: ThreadState, runtime: NormalizedRuntimePolicy): ProcessState {
    if (state.proc) {
      return state.proc;
    }
    // Fixed argv, ids/models validated; cwd goes through the spawn option, never the shell string.
    // K8 §3.4: spawn through a process group so shutdown/crash reaps grandchildren too.
    const group = new ClaudeProcessGroup({
      platform: this.platform,
      command: this.command,
      args: this.spawnArgs(state, runtime),
      cwd: runtime.cwd,
      env: Object.keys(this.env).length ? { ...process.env, ...this.env } : undefined,
      stateDir: this.processGroupStateDir,
      watchdogIntervalMs: this.watchdogIntervalMs,
      spawnImpl: this.spawnImpl as ConstructorParameters<typeof ClaudeProcessGroup>[0]["spawnImpl"],
      spawnWatchdogImpl: this.spawnWatchdogImpl,
      writeFileSyncImpl: this.writeFileSyncImpl,
      reapImpl: this.processGroupReapImpl
        ? (pid: number, sig?: ProcessSignal) => this.processGroupReapImpl!(pid, sig)
        : undefined,
    });
    const child = group.spawn();
    const proc: ProcessState = {
      child,
      mode: claudePermissionMode(runtime),
      lines: null,
      control: 0,
      group,
      stderr: captureStderr(child.stderr),
    };
    state.proc = proc;
    state.started = true;
    state.forkFrom = null;
    state.resumeAt = null;
    const gone = (error?: NodeJS.ErrnoException) => this.onProcessGone(state, proc, error);
    child.on("error", gone);
    child.on("exit", () => gone());
    child.stdin?.on("error", () => gone());
    child.stdout?.on("error", () => gone());
    proc.lines = createInterface({ input: child.stdout as NonNullable<ChildProcess["stdout"]> });
    proc.lines.on("line", (line) => this.onLine(state, proc, line));
    return proc;
  }
  write(state: ThreadState, message: Record<string, unknown>): void {
    const stdin = state.proc?.child.stdin;
    if (!stdin || stdin.destroyed) {
      throw new Error("Claude process unavailable");
    }
    stdin.write(JSON.stringify(message) + "\n");
  }
  control(state: ThreadState, request: Record<string, unknown>): void {
    const proc = state.proc;
    if (!proc) {
      throw new Error("Claude process unavailable");
    }
    this.write(state, {
      type: "control_request",
      request_id: `pk-${state.threadId}-${++proc.control}`,
      request,
    });
  }
  detach(state: ThreadState, reason: TurnStatus): void {
    const proc = state.proc;
    if (!proc) {
      return;
    }
    state.proc = null;
    proc.lines?.close();
    // K8 §3.4: reap the whole process group before/around the leader kill.
    // `shutdown()` is async but detach is sync; the promise is tracked on the
    // adapter so `close()` can await it and crash paths still fire the reap.
    const shutdown = proc.group?.shutdown("SIGTERM");
    if (shutdown) {
      this.pendingReaps.push(shutdown.catch(() => undefined));
    } else {
      try {
        proc.child.kill();
      } catch {
        /* already gone */
      }
    }
    for (const [id, status] of state.background) {
      if (status === "running") {
        this.setBackground(state, id, reason);
      }
    }
    for (const child of state.children.values()) {
      if (child.status === "running") {
        this.setChild(state, child.id, reason);
      }
    }
    state.resultQueue.length = 0;
    state.settle?.();
  }
  onProcessGone(state: ThreadState, proc: ProcessState, error?: NodeJS.ErrnoException): void {
    if (state.proc !== proc) {
      return;
    }
    // An unexpected exit fails the live turn only; the session id lets the next turn resume.
    const live = this.liveTurn(state);
    this.detach(state, "cancelled");
    if (live) {
      const diagnostic = proc.stderr.text();
      this.finish(
        state,
        live,
        "failed",
        {
          message: error?.code === "ENOENT" ? "claude CLI not found" : "claude process exited",
          code: error?.code,
        },
        diagnostic ? { diagnostic } : {},
      );
    }
  }

  // ---- finishing a turn ----
  finish(
    state: ThreadState,
    turn: TurnState,
    status: TurnStatus,
    error?: unknown,
    detail: {
      code?: unknown;
      status?: unknown;
      resetAt?: number | undefined;
      diagnostic?: string;
    } = {},
  ): void {
    if (TERMINAL.has(turn.status)) {
      return;
    }
    turn.status = status;
    turn.pendingOutputs?.clear();
    this.clearApprovals(state, turn.id, status !== "interrupted");
    this.emit("provider_turn.updated", { threadId: state.threadId, turnId: turn.id, status });
    const fields: Record<string, unknown> = {
      threadId: state.threadId,
      turnId: turn.id,
      status,
      threadDisposition: "reusable",
    };
    if (status === "failed") {
      fields.failure = classifyAdapterFailure({
        message: errorField(error, "message"),
        code: errorField(error, "code") ?? detail.code,
        status: detail.status,
        resetAt: detail.resetAt ?? state.limitResetAt,
      });
      fields.retry = false;
    }
    if (turn.usage) {
      fields.usage = turn.usage;
    }
    if (detail.diagnostic) {
      fields.diagnostic = detail.diagnostic;
    }
    this.emit("turn.terminal", fields);
  }
  clearApprovals(state: ThreadState, turnId: string, deny: boolean): void {
    const approvals = this.approvals.get(state.threadId);
    if (!approvals) {
      return;
    }
    for (const [id, approval] of approvals) {
      if (approval.turnId !== turnId) {
        continue;
      }
      approvals.delete(id);
      if (deny) {
        try {
          this.answer(state, id, false);
        } catch {
          /* process already gone */
        }
      }
      this.emit("runtime_request.updated", {
        threadId: approval.threadId,
        turnId,
        requestId: id,
        status: "cancelled",
      });
    }
    if (approvals.size === 0) {
      this.approvals.delete(state.threadId);
    }
  }
  answer(state: ThreadState, requestId: unknown, allow: boolean, input?: unknown): void {
    this.write(state, {
      type: "control_response",
      response: {
        subtype: "success",
        request_id: requestId,
        response: allow
          ? { behavior: "allow", updatedInput: input ?? {} }
          : { behavior: "deny", message: "Denied by user" },
      },
    });
  }
  setChild(state: ThreadState, id: string, status: string): void {
    const child = state.children.get(id) ?? { id };
    state.children.set(id, { ...child, status });
    this.emit("subagent.updated", { threadId: state.threadId, id, status });
  }
  setBackground(state: ThreadState, id: string, status: string): void {
    state.background.set(id, status);
    this.emit("background_work.updated", { threadId: state.threadId, id, status });
    this.emit("provider_thread.updated", {
      threadId: state.threadId,
      providerThreadId: state.providerThreadId,
      pendingBackgroundWork: this.pendingBackground(state),
    });
  }

  // ---- provider protocol in ----
  onLine(state: ThreadState, proc: ProcessState, line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object" || state.proc !== proc) {
      return;
    }
    const msg = parsed as ProviderMessage;
    const threadId = state.threadId;
    const turnId = this.liveTurn(state)?.id;
    switch (msg.type) {
      case "system":
        this.onSystem(state, msg, turnId);
        return;
      case "assistant":
        this.onBlocks(state, msg, turnId, true);
        return;
      case "user":
        this.onBlocks(state, msg, turnId, false);
        return;
      case "stream_event": {
        const event = msg.event;
        const delta = event?.delta;
        if (delta?.type === "text_delta") {
          this.emit("message.updated", { threadId, turnId, delta: delta.text });
        } else if (delta?.type === "thinking_delta") {
          // K8: surface reasoning text separately so it never folds into the reply body.
          // `estimated_tokens` is a running size hint, additive only.
          this.emit("message.updated", {
            threadId,
            turnId,
            thinking: typeof delta.thinking === "string" ? delta.thinking : "",
            ...(typeof delta.estimated_tokens === "number"
              ? { estimatedTokens: delta.estimated_tokens }
              : {}),
          });
        }
        if (event?.type === "message_delta" && event.usage) {
          const usage = normalizeTurnUsage(event.usage);
          const turn = turnId ? state.turns.get(turnId) : null;
          if (turn && usage) {
            turn.usage = mergeUsage(turn.usage, usage);
          }
        }
        return;
      }
      case "rate_limit_event": {
        const info = (msg.rate_limit_info ?? msg) as RateLimitInfo;
        if (info.status === "rejected") {
          state.limitResetAt = toMs(info.resetsAt);
        }
        return;
      }
      case "control_request":
        this.onControlRequest(state, msg);
        return;
      case "control_cancel_request": {
        const approvals = this.approvals.get(state.threadId);
        const approval = approvals?.get(msg.request_id as string);
        if (approval && approvals) {
          approvals.delete(msg.request_id as string);
          if (approvals.size === 0) {
            this.approvals.delete(state.threadId);
          }
          this.emit("runtime_request.updated", {
            ...this.brief(approval),
            requestId: msg.request_id,
            status: "cancelled",
          });
        }
        return;
      }
      case "result":
        this.onResult(state, msg);
        return;
      default:
        // unknown message types only advance; they must not break the stream
        break;
    }
  }
  brief({ threadId, turnId, tool }: ApprovalState): {
    threadId: string;
    turnId: string;
    tool: unknown;
  } {
    return { threadId, turnId, tool };
  }
  onSystem(state: ThreadState, msg: ProviderMessage, turnId: string | undefined): void {
    const threadId = state.threadId;
    if (msg.subtype === "init") {
      if (
        typeof msg.session_id === "string" &&
        msg.session_id !== state.providerThreadId &&
        SAFE_ID.test(msg.session_id)
      ) {
        state.providerThreadId = msg.session_id;
        this.emit("provider_session.updated", {
          threadId,
          providerThreadId: msg.session_id,
        });
      }
    } else if (msg.subtype === "task_started") {
      const owner = msg.tool_use_id;
      if (state.children.has(owner as string) || /agent/i.test(String(msg.task_type))) {
        const id = owner ?? msg.task_id;
        state.taskOwner.set(msg.task_id as string, { kind: "child", id: id as string });
        this.setChild(state, id as string, "running");
      } else {
        state.taskOwner.set(msg.task_id as string, {
          kind: "background",
          id: msg.task_id as string,
        });
        this.setBackground(state, msg.task_id as string, "running");
      }
    } else if (msg.subtype === "task_notification") {
      const owner = state.taskOwner.get(msg.task_id as string) ?? {
        kind: "background",
        id: msg.task_id as string,
      };
      const status =
        msg.status === "completed"
          ? "completed"
          : msg.status === "stopped"
            ? "cancelled"
            : "failed";
      if (owner.kind === "child") {
        this.setChild(state, owner.id, status);
      } else if (state.background.get(owner.id) === "running") {
        this.setBackground(state, owner.id, status);
      }
    } else if (
      msg.subtype === "status" ||
      msg.subtype === "compact_boundary" ||
      msg.subtype === "api_retry"
    ) {
      this.emit("provider_thread.updated", {
        threadId,
        turnId,
        status: msg.subtype === "api_retry" ? "api_retry" : (msg.status ?? msg.subtype),
      });
    }
  }
  onBlocks(
    state: ThreadState,
    msg: ProviderMessage,
    turnId: string | undefined,
    assistant: boolean,
  ): void {
    const threadId = state.threadId;
    const blocks = (
      Array.isArray(msg.message?.content) ? msg.message.content : []
    ) as ContentBlock[];
    const turn = turnId ? state.turns.get(turnId) : null;
    if (assistant && turn && typeof msg.uuid === "string") {
      turn.lastUuid = msg.uuid;
    }
    for (const block of blocks) {
      if (assistant && block.type === "text") {
        this.emit("message.updated", {
          threadId,
          turnId,
          messageId: msg.message?.id,
          text: block.text,
        });
      } else if (assistant && block.type === "tool_use") {
        if (turn && LIVE.has(turn.status) && typeof block.id === "string") {
          const outputKind =
            block.name === "Bash" || block.name === "PowerShell"
              ? "command"
              : ["Edit", "MultiEdit", "Write", "NotebookEdit"].includes(block.name)
                ? "patch"
                : undefined;
          if (outputKind) {
            (turn.pendingOutputs ??= new Map()).set(block.id, outputKind);
          }
        }
        const item = { id: block.id, type: "tool_use", name: block.name };
        this.emit("turn_item.updated", { threadId, turnId, item, status: "running" });
        this.emit("node.updated", { threadId, turnId, item, status: "running" });
        if (block.name === "Task" || block.name === "Agent") {
          state.children.set(block.id, {
            id: block.id,
            status: "running",
            background: block.input?.run_in_background === true,
          });
          this.emit("subagent.updated", {
            threadId,
            turnId,
            id: block.id,
            status: "running",
          });
        }
      } else if (!assistant && block.type === "tool_result") {
        const failed = block.is_error === true;
        this.emit("turn_item.updated", {
          threadId,
          turnId,
          item: { id: block.tool_use_id, type: "tool_use" },
          status: failed ? "failed" : "completed",
        });
        // stream-json user tool_result messages carry the native result next
        // to message.content. Project only known output, not the entire result
        // (which may include a full file, image or the original patch).
        const outputKind = turn?.pendingOutputs?.get(block.tool_use_id);
        turn?.pendingOutputs?.delete(block.tool_use_id);
        if (outputKind && blocks.length === 1 && msg.tool_use_result) {
          for (const channel of ["stdout", "stderr"] as const) {
            const value = msg.tool_use_result[channel];
            if (outputKind === "command" && typeof value === "string" && value) {
              this.emit("command_output.delta", {
                threadId,
                turnId,
                itemId: block.tool_use_id,
                channel,
                delta: redactSensitiveText(value, { mode: "tools" }),
              });
            }
          }
          if (
            outputKind === "patch" &&
            !failed &&
            Array.isArray(msg.tool_use_result.structuredPatch) &&
            msg.tool_use_result.structuredPatch.length
          ) {
            this.emit("turn_item.updated", {
              threadId,
              turnId,
              item: { id: block.tool_use_id, type: "diff", hasDiff: true },
              status: "completed",
            });
          }
        }
        const child = state.children.get(block.tool_use_id);
        // A background agent returns its "started" result at once; the task notification ends it.
        if (child?.status === "running" && !child.background) {
          this.setChild(state, child.id, failed ? "failed" : "completed");
        }
      }
    }
  }
  onControlRequest(state: ThreadState, msg: ProviderMessage): void {
    const request = msg.request ?? {};
    if (request.subtype !== "can_use_tool") {
      try {
        this.write(state, {
          type: "control_response",
          response: {
            subtype: "error",
            request_id: msg.request_id,
            error: "unsupported",
          },
        });
      } catch {
        /* gone */
      }
      return;
    }
    const turn = this.liveTurn(state);
    if (!turn) {
      try {
        this.answer(state, msg.request_id, false);
      } catch {
        /* gone */
      }
      return;
    }
    const approval: ApprovalState = {
      threadId: state.threadId,
      turnId: turn.id,
      tool: request.tool_name,
      input: request.input,
    };
    const approvals = this.approvals.get(state.threadId) ?? new Map<string, ApprovalState>();
    approvals.set(msg.request_id as string, approval);
    this.approvals.set(state.threadId, approvals);
    this.emit("runtime_request.updated", {
      ...this.brief(approval),
      requestId: msg.request_id,
      status: "pending",
    });
  }
  onResult(state: ThreadState, msg: ProviderMessage): void {
    const head = state.resultQueue.shift();
    state.settle?.();
    if (
      typeof msg.session_id === "string" &&
      SAFE_ID.test(msg.session_id) &&
      msg.session_id !== state.providerThreadId
    ) {
      state.providerThreadId = msg.session_id;
      this.emit("provider_session.updated", {
        threadId: state.threadId,
        providerThreadId: msg.session_id,
      });
    }
    // The reply to an already-interrupted/failed turn is dropped; it must not end a newer turn.
    if (!head || TERMINAL.has(head.status)) {
      return;
    }
    const rawUsage = msg.usage;
    if (rawUsage && typeof rawUsage === "object" && !Array.isArray(rawUsage)) {
      const usage = normalizeTurnUsage(rawUsage);
      if (usage) {
        head.usage = mergeUsage(head.usage, usage);
      }
    }
    state.history.push({ turnId: head.id, uuid: head.lastUuid });
    if (
      msg.is_error === true ||
      (typeof msg.subtype === "string" && msg.subtype.startsWith("error"))
    ) {
      const text = typeof msg.result === "string" ? msg.result : "";
      const stamp = /usage limit reached\|(\d{9,13})/i.exec(text);
      this.finish(
        state,
        head,
        "failed",
        { message: text, code: msg.subtype },
        { status: msg.api_error_status, resetAt: stamp ? toMs(stamp[1]) : undefined },
      );
    } else {
      this.finish(state, head, "completed");
    }
  }

  // ---- SessionRuntime ----
  async ensureThread({
    threadId,
    policy = {},
    model,
    providerThreadId,
  }: EnsureThreadParams): Promise<{ threadId: string; providerThreadId: string }> {
    const state = this.state(threadId);
    const runtime = normalizeRuntimePolicy(policy);
    state.cwd = runtime.cwd ?? state.cwd;
    if (model !== undefined) {
      this.setModel(state, model);
    }
    let providerId = state.providerThreadId;
    if (!providerId) {
      if (providerThreadId !== undefined && !SAFE_ID.test(providerThreadId as string)) {
        throw new TypeError("providerThreadId must be a UUID");
      }
      providerId = (providerThreadId as string | undefined) ?? randomUUID();
      state.providerThreadId = providerId;
      this.emit("provider_thread.updated", { threadId, providerThreadId: providerId });
    }
    return { threadId, providerThreadId: providerId };
  }
  async resumeThread({
    threadId,
    providerThreadId,
    policy = {},
    model,
  }: ResumeThreadParams): Promise<{ threadId: string; providerThreadId: string }> {
    if (typeof providerThreadId !== "string" || !SAFE_ID.test(providerThreadId)) {
      throw new TypeError("providerThreadId must be a UUID");
    }
    const state = this.state(threadId);
    state.cwd = normalizeRuntimePolicy(policy).cwd ?? state.cwd;
    if (model !== undefined) {
      this.setModel(state, model);
    }
    if (state.providerThreadId !== providerThreadId) {
      this.detach(state, "cancelled");
    }
    state.providerThreadId = providerThreadId;
    state.started = true;
    this.emit("provider_session.updated", { threadId, providerThreadId });
    return { threadId, providerThreadId };
  }
  setModel(state: ThreadState, model: unknown): void {
    if (model !== null && (typeof model !== "string" || !SAFE_MODEL.test(model))) {
      throw new TypeError("invalid model name");
    }
    state.model = model as string | null;
  }
  async startTurn({
    threadId,
    turnId,
    input = "",
    policy = {},
    model,
  }: StartTurnParams): Promise<{ status: TurnStatus; providerThreadId?: string | null }> {
    if (typeof turnId !== "string" || !turnId) {
      throw new TypeError("turnId must be a non-empty string");
    }
    const state = this.state(threadId);
    const turn = this.turn(state, turnId);
    if (turn.status !== "idle") {
      return { status: turn.status };
    }
    // Invalid input is rejected before the turn changes state: no terminal event, no process.
    const runtime = normalizeRuntimePolicy(policy);
    if (model !== undefined) {
      this.setModel(state, model);
    }
    this.userMessage(state, input);
    turn.status = "starting";
    try {
      await this.ensureThread({ threadId, policy });
      await this.settleStale(state);
      // A stop that arrived while we were preparing wins: no process, no running event.
      if (turn.status !== "starting") {
        return { status: turn.status };
      }
      const proc = this.ensureProcess(state, { ...runtime, cwd: runtime.cwd ?? state.cwd });
      const mode = claudePermissionMode(runtime);
      if (proc.mode !== mode) {
        this.control(state, { subtype: "set_permission_mode", mode });
        proc.mode = mode;
      }
      state.resultQueue.push(turn);
      turn.status = "running";
      this.emit("provider_turn.updated", {
        threadId,
        turnId,
        status: "running",
        providerThreadId: state.providerThreadId,
      });
      this.write(state, this.userMessage(state, input));
      return { status: "running", providerThreadId: state.providerThreadId };
    } catch (error) {
      if (LIVE.has(turn.status)) {
        this.finish(state, turn, "failed", error);
      }
      throw error;
    }
  }
  userMessage(state: ThreadState, input: unknown): Record<string, unknown> {
    if (typeof input !== "string" && !Array.isArray(input)) {
      throw new TypeError("input must be a string or content blocks");
    }
    return {
      type: "user",
      message: { role: "user", content: input },
      parent_tool_use_id: null,
      session_id: state.providerThreadId,
    };
  }
  // After an interrupt Claude still sends one result for that turn; wait for it (bounded) so it
  // cannot be mistaken for the next turn's result, and recycle the process if it never comes.
  async settleStale(state: ThreadState): Promise<void> {
    const stale = () => state.resultQueue.some((t) => TERMINAL.has(t.status));
    if (!stale()) {
      return;
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        state.settle = null;
        resolve();
      };
      const timer = setTimeout(done, this.interruptSettleMs);
      timer.unref?.();
      state.settle = () => {
        if (!stale()) {
          done();
        }
      };
    });
    if (stale()) {
      this.detach(state, "cancelled");
    }
  }
  async steerTurn({
    threadId,
    turnId,
    input,
  }: {
    threadId: string;
    turnId: string;
    input?: unknown;
  }): Promise<{ status: string }> {
    const state = this.state(threadId);
    const turn = state.turns.get(turnId);
    if (!turn || !LIVE.has(turn.status)) {
      throw new Error("turn is not running");
    }
    this.write(state, this.userMessage(state, input));
    this.emit("steer.updated", { threadId, turnId, status: "completed" });
    return { status: "completed" };
  }
  async interruptTurn({ threadId, turnId }: { threadId: string; turnId: string }): Promise<void> {
    const state = this.state(threadId);
    const turn = this.turn(state, turnId);
    if (TERMINAL.has(turn.status)) {
      return;
    }
    const wasLive = LIVE.has(turn.status) && state.resultQueue.includes(turn);
    this.finish(state, turn, "interrupted");
    if (wasLive && state.proc) {
      try {
        this.control(state, { subtype: "interrupt" });
      } catch {
        /* already gone */
      }
    }
  }
  async respondToRuntimeRequest({
    threadId,
    requestId,
    decision,
    input,
  }: RuntimeRequestParams): Promise<{ requestId: string; decision: "allow" | "deny" }> {
    const matches =
      threadId === undefined
        ? [...this.approvals.values()].flatMap((items) => {
            const item = items.get(requestId);
            return item ? [item] : [];
          })
        : [this.approvals.get(threadId)?.get(requestId)].filter((item): item is ApprovalState =>
            Boolean(item),
          );
    if (matches.length > 1) {
      throw new Error("approval is ambiguous");
    }
    const approval = matches[0];
    if (!approval) {
      throw new Error("approval is no longer pending");
    }
    const allow = ALLOW.has(String(decision).toLowerCase());
    this.answer(this.state(approval.threadId), requestId, allow, input ?? approval.input);
    const approvals = this.approvals.get(approval.threadId)!;
    approvals.delete(requestId);
    if (approvals.size === 0) {
      this.approvals.delete(approval.threadId);
    }
    this.emit("runtime_request.updated", {
      ...this.brief(approval),
      requestId,
      status: "completed",
      decision: allow ? "allow" : "deny",
    });
    return { requestId, decision: allow ? "allow" : "deny" };
  }
  async readThreadSnapshot({ threadId }: { threadId: string }): Promise<{
    threadId: string;
    providerThreadId: string | null;
    model: string | null;
    turnStatus: TurnStatus;
    children: Array<{ id: string; status: string }>;
    background: Array<{ id: string; status: string }>;
    pendingBackgroundWork: number;
    pendingApprovals: Array<{ id: string; turnId: string; tool: unknown }>;
  }> {
    const state = this.state(threadId);
    return {
      threadId,
      providerThreadId: state.providerThreadId,
      model: state.model,
      turnStatus: [...state.turns.values()].at(-1)?.status ?? "idle",
      children: [...state.children.values()].map(({ id, status }) => ({ id, status })),
      background: [...state.background].map(([id, status]) => ({ id, status })),
      pendingBackgroundWork: this.pendingBackground(state),
      pendingApprovals: [...(this.approvals.get(threadId) ?? new Map<string, ApprovalState>())].map(
        ([id, a]) => ({ id, turnId: a.turnId, tool: a.tool }),
      ),
    };
  }
  // Rewind by resuming the session at an earlier assistant message (applied when the process restarts).
  async rollbackThread({
    threadId,
    numTurns = 1,
  }: {
    threadId: string;
    numTurns?: number;
  }): Promise<{ threadId: string; providerThreadId: string | null; remainingTurns: number }> {
    const state = this.state(threadId);
    if (!Number.isInteger(numTurns) || numTurns < 1 || numTurns > state.history.length) {
      throw new RangeError("cannot roll back that many turns");
    }
    if (state.resultQueue.some((t) => LIVE.has(t.status))) {
      throw new Error("cannot roll back while a turn is running");
    }
    const keep = state.history.slice(0, state.history.length - numTurns);
    const target = keep.at(-1)?.uuid;
    if (!target || !SAFE_ID.test(target)) {
      throw new RangeError("no earlier message to roll back to");
    }
    this.detach(state, "cancelled");
    state.history = keep;
    state.resumeAt = target;
    return { threadId, providerThreadId: state.providerThreadId, remainingTurns: keep.length };
  }
  async forkThread({
    threadId,
    newThreadId,
  }: {
    threadId: string;
    newThreadId: string;
  }): Promise<{ threadId: string; providerThreadId: string }> {
    const source = this.state(threadId);
    if (!source.providerThreadId || !source.started) {
      throw new Error("thread has no Claude session to fork yet");
    }
    if (this.threads.has(newThreadId)) {
      throw new Error("newThreadId already exists");
    }
    const fork = this.state(newThreadId);
    Object.assign(fork, {
      providerThreadId: randomUUID(),
      forkFrom: source.providerThreadId,
      model: source.model,
      cwd: source.cwd,
    });
    this.emit("app_thread.created", {
      threadId: newThreadId,
      parentThreadId: threadId,
      providerThreadId: fork.providerThreadId,
    });
    return { threadId: newThreadId, providerThreadId: fork.providerThreadId as string };
  }

  // ---- optional methods ----
  hasPendingBackgroundWork(): boolean {
    return [...this.threads.values()].some((s) => this.pendingBackground(s) > 0);
  }
  hasPendingBackgroundWorkForThread({ threadId }: { threadId: string }): boolean {
    const state = this.threads.get(threadId);
    return state !== undefined && this.pendingBackground(state) > 0;
  }
  async applyModelSelection({
    threadId,
    model,
  }: {
    threadId: string;
    model: string | null;
  }): Promise<void> {
    const state = this.state(threadId);
    this.setModel(state, model);
    if (state.proc && model) {
      this.control(state, { subtype: "set_model", model });
    }
  }
  async unloadThread({ threadId }: { threadId: string }): Promise<void> {
    const state = this.threads.get(threadId);
    if (!state) {
      return;
    }
    for (const turn of state.turns.values()) {
      if (LIVE.has(turn.status)) {
        this.finish(state, turn, "cancelled");
      }
    }
    this.detach(state, "cancelled");
    this.threads.delete(threadId);
  }
  close(): void {
    this.closed = true;
    for (const state of this.threads.values()) {
      this.detach(state, "cancelled");
    }
    for (const resolve of this.waiters.splice(0)) {
      resolve({ done: true, value: undefined });
    }
  }
}

export function createClaudeAdapter(options?: ClaudeAdapterOptions): ClaudeAdapter {
  return new ClaudeAdapter(options);
}
