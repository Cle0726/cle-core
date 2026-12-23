// ACP client for an already installed official Antigravity ACP executable.
// It never installs, authenticates, or reads the provider's credentials.
import { spawn, type SpawnOptions } from "node:child_process";
import path from "node:path";
import { createInterface, type Interface as ReadlineInterface } from "node:readline";
import { redactSensitiveText } from "../../logging/redact.js";
import { buildWindowsCmdExeCommandLine } from "../../process/windows-command.js";
import {
  classifyAdapterFailure,
  createAdapterEvent,
  normalizeRuntimePolicy,
  type AdapterEvent,
  type AdapterEventKind,
  type ClassifiedAdapterFailure,
  type NormalizedRuntimePolicy,
  type RuntimePolicy,
} from "./provider-adapter.js";
import { captureStderr, type StderrBuffer } from "./stderr-diagnostics.js";

const ended = (status: AntigravityTurnStatus): boolean =>
  ["completed", "interrupted", "cancelled", "failed"].includes(status);

// ACP data is JSON. Scrub tool text before recording or emitting it.
function redactToolContent(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSensitiveText(value, { mode: "tools" });
  }
  if (Array.isArray(value)) {
    return value.map(redactToolContent);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, redactToolContent(child)]),
    );
  }
  return value;
}

const WINDOWS_CMD_SHIM = /\.(?:cmd|bat)$/i;

const hasControlChar = (value: string): boolean =>
  value.includes("\r") || value.includes("\n") || value.includes("\0");

// Windows .cmd/.bat files cannot be launched directly with shell:false on
// modern Node (EINVAL). Resolve an absolute cmd.exe and use the same checked
// command-line builder as the other Windows subprocesses.
const resolveWindowsCmdExe = (env: NodeJS.ProcessEnv): string => {
  const pick = (value: string | undefined): string | null => {
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed && path.win32.isAbsolute(trimmed) && !hasControlChar(trimmed) ? trimmed : null;
  };
  const fromEnv = pick(env.ComSpec ?? env.COMSPEC);
  if (fromEnv) {
    return fromEnv;
  }
  const systemRoot = pick(env.SystemRoot ?? env.SYSTEMROOT) ?? "C:\\Windows";
  return path.win32.join(systemRoot, "System32", "cmd.exe");
};

const resolveAntigravitySpawnSpec = (
  executable: string,
  args: readonly string[],
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): { command: string; args: readonly string[]; windowsVerbatimArguments?: true } => {
  if (hasControlChar(executable) || args.some(hasControlChar)) {
    throw new Error("Invalid control character in Antigravity ACP command");
  }
  if (platform === "win32" && WINDOWS_CMD_SHIM.test(executable)) {
    let commandLine: string;
    try {
      commandLine = buildWindowsCmdExeCommandLine(executable, args);
    } catch {
      // Arguments may contain sensitive data: do not expose them in an error.
      throw new Error("Unsafe Windows ACP shim command or argument");
    }
    return {
      command: resolveWindowsCmdExe(env),
      args: ["/d", "/v:off", "/s", "/c", commandLine],
      windowsVerbatimArguments: true,
    };
  }
  return { command: executable, args };
};

const unsupported = (operation: string): never => {
  throw new Error(`Antigravity ACP does not support ${operation}`);
};

export type AntigravityChildStream = {
  destroyed: boolean;
  write(chunk: string): boolean;
  on(event: "error", listener: (error: unknown) => void): unknown;
};

export type AntigravityChild = {
  stdin: AntigravityChildStream;
  stdout: NodeJS.ReadableStream;
  stderr?: NodeJS.ReadableStream | null;
  on(event: "error" | "exit", listener: (...args: unknown[]) => void): unknown;
  kill(): boolean;
};

export type AntigravitySpawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => AntigravityChild;

const defaultSpawn: AntigravitySpawn = (command, args, options) =>
  spawn(command, args, options) as unknown as AntigravityChild;

export type AcpCapabilities = {
  protocolVersion?: unknown;
  agentCapabilities?: { loadSession?: boolean };
};

type JsonRpcError = {
  code?: unknown;
  message?: unknown;
  data?: { resetAt?: unknown } | null;
} & Record<string, unknown>;

type JsonRpcMessage = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: JsonRpcError;
};

type JsonRpcRequest = JsonRpcMessage & { id: number; method: string };

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: NodeJS.Timeout | null;
};

export type AntigravityTransportOptions = {
  executable?: string;
  args?: readonly string[];
  spawnImpl?: AntigravitySpawn;
  timeout?: number;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  onNotification?: (message: JsonRpcMessage) => void;
  onRequest?: (message: JsonRpcRequest) => void;
  onDisconnect?: (diagnostic?: string) => void;
};

export class AntigravityTransport {
  executable: string;
  args: readonly string[];
  spawnImpl: AntigravitySpawn;
  timeout: number;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  onNotification: (message: JsonRpcMessage) => void;
  onRequest: (message: JsonRpcRequest) => void;
  onDisconnect: (diagnostic?: string) => void;
  pending: Map<number, PendingRequest>;
  nextId: number;
  child: AntigravityChild | null;
  opening: Promise<AcpCapabilities> | null;
  lines: ReadlineInterface | undefined;
  capabilities: AcpCapabilities | undefined;
  stderr: StderrBuffer | null = null;

  constructor({
    executable = "agy_acp_server",
    args = [],
    spawnImpl = defaultSpawn,
    timeout = 60000,
    env = {},
    platform = process.platform,
    onNotification = () => {},
    onRequest = () => {},
    onDisconnect = () => {},
  }: AntigravityTransportOptions = {}) {
    this.executable = executable;
    this.args = args;
    this.spawnImpl = spawnImpl;
    this.timeout = timeout;
    this.env = { ...env };
    this.platform = platform ?? process.platform;
    this.onNotification = onNotification;
    this.onRequest = onRequest;
    this.onDisconnect = onDisconnect;
    this.pending = new Map();
    this.nextId = 1;
    this.child = null;
    this.opening = null;
  }

  open(): Promise<AcpCapabilities> {
    if (this.opening) {
      return this.opening;
    }
    const opening = this.initialize().catch((error: unknown) => {
      if (this.opening === opening) {
        this.close();
      }
      throw error;
    });
    this.opening = opening;
    return opening;
  }

  async initialize(): Promise<AcpCapabilities> {
    const mergedEnv = Object.keys(this.env).length ? { ...process.env, ...this.env } : undefined;
    const spec = resolveAntigravitySpawnSpec(
      this.executable,
      this.args,
      this.platform,
      mergedEnv ?? process.env,
    );
    const child = this.spawnImpl(spec.command, spec.args, {
      ...(mergedEnv ? { env: mergedEnv } : {}),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
      ...(spec.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    this.child = child;
    this.stderr = captureStderr(child.stderr);
    const lastDiagnostic = (): string => this.stderr?.text() ?? "";
    const disconnect = (): void => {
      if (this.child !== child) {
        return;
      }
      const diagnostic = lastDiagnostic();
      this.close();
      this.onDisconnect(diagnostic || undefined);
    };
    child.on("error", disconnect);
    child.on("exit", disconnect);
    child.stdin.on("error", disconnect);
    child.stdout.on("error", disconnect);
    this.lines = createInterface({ input: child.stdout });
    this.lines.on("line", (line) => this.receive(line));
    this.capabilities = await this.request<AcpCapabilities>("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "super-pinkie", version: "1" },
    });
    if (this.capabilities?.protocolVersion !== 1) {
      throw new Error("Unsupported ACP protocol version");
    }
    return this.capabilities;
  }

  send(message: Record<string, unknown>): void {
    if (!this.child || this.child.stdin.destroyed) {
      throw new Error("Antigravity ACP unavailable");
    }
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  request<T = unknown>(
    method: string,
    params?: unknown,
    { timeout = this.timeout }: { timeout?: number } = {},
  ): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeout > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error("ACP request timed out"));
            }, timeout)
          : null;
      timer?.unref();
      this.pending.set(id, { resolve: (value: unknown) => resolve(value as T), reject, timer });
      try {
        this.send({ id, method, params });
      } catch (error) {
        if (timer) {
          clearTimeout(timer);
        }
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  receive(line: string): void {
    let message: JsonRpcMessage;
    try {
      message = JSON.parse(line) as JsonRpcMessage;
    } catch {
      return;
    }
    if (!message || typeof message !== "object") {
      return;
    }
    if (typeof message.method === "string") {
      if (Object.hasOwn(message, "id")) {
        this.onRequest(message as JsonRpcRequest);
      } else {
        this.onNotification(message);
      }
      return;
    }
    const entry = this.pending.get(message.id as number);
    if (!entry) {
      return;
    }
    this.pending.delete(message.id as number);
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    if (message.error) {
      const error = new Error("Antigravity ACP request failed") as Error & {
        failure?: ClassifiedAdapterFailure;
      };
      error.failure = classifyAdapterFailure({
        ...message.error,
        resetAt: message.error.data?.resetAt,
      });
      entry.reject(error);
    } else {
      entry.resolve(message.result);
    }
  }

  respond(id: number, result: unknown): void {
    this.send({ id, result });
  }

  reject(id: number): void {
    this.send({ id, error: { code: -32601, message: "Method not supported" } });
  }

  close(): void {
    const child = this.child;
    const lines = this.lines;
    // Clear state first: kill() can synchronously fire an exit/error event, and a
    // re-entrant close must neither re-kill nor tear down a replacement child.
    this.child = null;
    this.opening = null;
    this.lines = undefined;
    this.stderr = null;
    for (const entry of this.pending.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      entry.reject(new Error("ACP connection closed"));
    }
    this.pending.clear();
    try {
      lines?.close();
    } catch {
      /* already closed/exited */
    }
    try {
      child?.kill();
    } catch {
      /* already closed/exited */
    }
  }
}

export type AntigravityTurnStatus =
  | "idle"
  | "starting"
  | "running"
  | "completed"
  | "interrupted"
  | "cancelled"
  | "failed";

type Turn = {
  id: string;
  status: AntigravityTurnStatus;
  promptPending?: boolean;
  usage?: Record<string, number>;
};
type ChildState = { id: string; status: string };
type BackgroundItem = { kind?: unknown; status?: unknown } & Record<string, unknown>;
type ApprovalOption = { optionId: string; name?: string; kind?: string };
type Approval = {
  threadId: string;
  turnId: string;
  options: ApprovalOption[];
  toolCall?: unknown;
};

type ThreadState = {
  threadId: string;
  sessionId: string | null;
  turns: Map<string, Turn>;
  children: Map<string, ChildState>;
  background: Map<string, BackgroundItem>;
  policy?: NormalizedRuntimePolicy;
  creating?: Promise<{ sessionId?: string }> | null;
};

export type AntigravityThreadSnapshot = {
  threadId: string;
  providerThreadId: string | null;
  turnStatus: AntigravityTurnStatus;
  children: ChildState[];
  pendingApprovals: Array<{ id: number } & Approval>;
};

export class AntigravityAdapter {
  threads: Map<string, ThreadState>;
  approvals: Map<number, Approval>;
  queue: AdapterEvent[];
  waiters: Array<(result: IteratorResult<AdapterEvent>) => void>;
  closed: boolean;
  transport: AntigravityTransport;

  constructor(options: AntigravityTransportOptions = {}) {
    this.threads = new Map();
    this.approvals = new Map();
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    this.transport = new AntigravityTransport({
      ...options,
      onNotification: (message) => this.onNotification(message),
      onRequest: (message) => this.onRequest(message),
      onDisconnect: (diagnostic) => this.onDisconnect(diagnostic),
    });
  }

  emit(kind: AdapterEventKind, fields: Record<string, unknown>): void {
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
      if (this.queue.length) {
        yield this.queue.shift() as AdapterEvent;
        continue;
      }
      if (this.closed) {
        return;
      }
      const next = await new Promise<IteratorResult<AdapterEvent>>((resolve) => {
        this.waiters.push(resolve);
      });
      if (next.done) {
        return;
      }
      yield next.value;
    }
  }

  state(threadId: string): ThreadState {
    if (!this.threads.has(threadId)) {
      this.threads.set(threadId, {
        threadId,
        sessionId: null,
        turns: new Map(),
        children: new Map(),
        background: new Map(),
      });
    }
    return this.threads.get(threadId) as ThreadState;
  }

  turn(state: ThreadState, id: string): Turn {
    if (!state.turns.has(id)) {
      state.turns.set(id, { id, status: "idle" });
    }
    return state.turns.get(id) as Turn;
  }

  active(state: ThreadState): Turn | undefined {
    return [...state.turns.values()].find((t) => ["starting", "running"].includes(t.status));
  }

  bySession(id: unknown): ThreadState | undefined {
    return [...this.threads.values()].find((s) => s.sessionId === id);
  }

  async call<T = unknown>(
    method: string,
    params?: unknown,
    options?: { timeout?: number },
  ): Promise<T> {
    await this.transport.open();
    return this.transport.request<T>(method, params, options);
  }

  policy(policy?: unknown): NormalizedRuntimePolicy {
    const normalized = normalizeRuntimePolicy(policy);
    // request_permission gives the client a vote only when the peer asks.
    // Even agy's default review mode honors existing permission rules; it is
    // not a guarantee that an approval is requested before every action.
    if (normalized.runtimeMode === "approval-required") {
      unsupported("enforced approval-required mode; ACP can only answer peer permission requests");
    }
    // ACP has no standard sandbox or plan controls. Never pretend to enforce a ceiling.
    if (
      normalized.runtimeMode !== "full-access" ||
      normalized.interactionMode !== "default" ||
      normalized.approvalPolicy != null ||
      normalized.sandboxPolicy != null
    ) {
      unsupported("the requested runtime policy");
    }
    if (!normalized.cwd) {
      throw new Error("ACP requires a working directory");
    }
    return normalized;
  }

  async ensureThread({
    threadId,
    policy = {},
  }: {
    threadId: string;
    policy?: RuntimePolicy;
  }): Promise<{ threadId: string; providerThreadId: string }> {
    const state = this.state(threadId);
    const normalized = this.policy(Object.keys(policy).length ? policy : (state.policy ?? policy));
    if (state.sessionId) {
      return { threadId, providerThreadId: state.sessionId };
    }
    const { cwd } = normalized;
    state.policy = normalized;
    if (!state.creating) {
      state.creating = this.call<{ sessionId?: string }>("session/new", {
        cwd,
        mcpServers: [],
      }).finally(() => {
        state.creating = null;
      });
    }
    const result = await (state.creating as Promise<{ sessionId?: string }>);
    if (!result?.sessionId) {
      throw new Error("ACP session has no ID");
    }
    state.sessionId = result.sessionId;
    this.emit("provider_thread.updated", { threadId, providerThreadId: state.sessionId });
    return { threadId, providerThreadId: state.sessionId };
  }

  async resumeThread({
    threadId,
    providerThreadId,
    policy = {},
  }: {
    threadId: string;
    providerThreadId: string;
    policy?: RuntimePolicy;
  }): Promise<{ threadId: string; providerThreadId: string }> {
    const { cwd } = this.policy(policy);
    await this.transport.open();
    if (!this.transport.capabilities?.agentCapabilities?.loadSession) {
      unsupported("session loading");
    }
    await this.transport.request("session/load", {
      sessionId: providerThreadId,
      cwd,
      mcpServers: [],
    });
    this.state(threadId).sessionId = providerThreadId;
    this.state(threadId).policy = this.policy(policy);
    this.emit("provider_session.updated", { threadId, providerThreadId });
    return { threadId, providerThreadId };
  }

  async startTurn({
    threadId,
    turnId,
    input = "",
    policy = {},
  }: {
    threadId: string;
    turnId: string;
    input?: unknown;
    policy?: RuntimePolicy;
  }): Promise<{ status: string }> {
    const state = this.state(threadId);
    const turn = this.turn(state, turnId);
    if (turn.status !== "idle") {
      return { status: turn.status };
    }
    if (this.active(state) || [...state.turns.values()].some((t) => t.promptPending)) {
      throw new Error("Another turn is active or still cancelling");
    }
    turn.status = "starting";
    try {
      if (!state.sessionId) {
        await this.ensureThread({ threadId, policy });
      } else {
        this.policy(Object.keys(policy).length ? policy : state.policy);
      }
      if (turn.status !== "starting") {
        return { status: turn.status };
      }
      const prompt = typeof input === "string" ? [{ type: "text", text: input }] : input;
      turn.status = "running";
      this.emit("provider_turn.updated", { threadId, turnId, status: "running" });
      // session/prompt resolves only when the turn ends; do not block startTurn on it.
      turn.promptPending = true;
      this.transport
        .request<{ stopReason?: string }>(
          "session/prompt",
          { sessionId: state.sessionId, prompt },
          { timeout: 0 },
        )
        .then(
          (result) => {
            this.finish(
              state,
              turn,
              result?.stopReason === "cancelled" ? "interrupted" : "completed",
            );
          },
          (error: unknown) => this.finish(state, turn, "failed", error),
        )
        .finally(() => {
          turn.promptPending = false;
        });
      return { status: "running" };
    } catch (error) {
      if (!ended(turn.status)) {
        this.finish(state, turn, "failed", error);
      }
      throw error;
    }
  }

  async steerTurn(_input?: unknown): Promise<never> {
    return unsupported("steering");
  }

  async interruptTurn({ threadId, turnId }: { threadId: string; turnId: string }): Promise<void> {
    const state = this.state(threadId);
    const turn = this.turn(state, turnId);
    if (ended(turn.status)) {
      return;
    }
    const running = turn.status === "running";
    this.finish(state, turn, "interrupted");
    if (running && state.sessionId) {
      try {
        this.transport.send({ method: "session/cancel", params: { sessionId: state.sessionId } });
      } catch {
        // The transport may already be closed; cleanup must still proceed.
      }
    }
  }

  clearApprovals(state: ThreadState, turn: Turn): void {
    for (const [id, item] of this.approvals) {
      if (item.threadId === state.threadId && item.turnId === turn.id) {
        this.approvals.delete(id);
        try {
          this.transport.respond(id, { outcome: { outcome: "cancelled" } });
        } catch {
          // The transport may already be closed; approval cleanup must still proceed.
        }
        this.emit("runtime_request.updated", {
          threadId: state.threadId,
          turnId: turn.id,
          requestId: id,
          status: "cancelled",
        });
      }
    }
  }

  finish(
    state: ThreadState,
    turn: Turn,
    status: AntigravityTurnStatus,
    error?: unknown,
    disposition: "reusable" | "broken" = "reusable",
    diagnostic?: string,
  ): void {
    if (ended(turn.status)) {
      return;
    }
    turn.status = status;
    this.clearApprovals(state, turn);
    const fields: Record<string, unknown> = {
      threadId: state.threadId,
      turnId: turn.id,
      status,
      threadDisposition: disposition,
    };
    if (turn.usage) {
      fields.usage = turn.usage;
    }
    if (status === "failed" && diagnostic) {
      fields.diagnostic = diagnostic;
    }
    if (status === "failed") {
      fields.failure =
        (error as { failure?: ClassifiedAdapterFailure } | undefined)?.failure ||
        classifyAdapterFailure(error);
      fields.retry = false;
    }
    this.emit("provider_turn.updated", { threadId: state.threadId, turnId: turn.id, status });
    this.emit("turn.terminal", fields);
  }

  async respondToRuntimeRequest({
    requestId,
    optionId,
    cancelled = false,
  }: {
    requestId: number;
    optionId?: string;
    cancelled?: boolean;
  }): Promise<void> {
    const approval = this.approvals.get(requestId);
    if (
      !approval ||
      (!cancelled && (!optionId || !approval.options.some((o) => o.optionId === optionId)))
    ) {
      throw new Error("Invalid or expired ACP approval");
    }
    this.transport.respond(requestId, {
      outcome: cancelled ? { outcome: "cancelled" } : { outcome: "selected", optionId },
    });
    this.approvals.delete(requestId);
    this.emit("runtime_request.updated", {
      threadId: approval.threadId,
      turnId: approval.turnId,
      requestId,
      status: "completed",
    });
  }

  async readThreadSnapshot({ threadId }: { threadId: string }): Promise<AntigravityThreadSnapshot> {
    const s = this.state(threadId);
    const pendingApprovals: AntigravityThreadSnapshot["pendingApprovals"] = [];
    for (const [id, approval] of this.approvals) {
      if (approval.threadId === threadId) {
        pendingApprovals.push({ id, ...approval });
      }
    }
    return {
      threadId,
      providerThreadId: s.sessionId,
      turnStatus: [...s.turns.values()].at(-1)?.status || "idle",
      children: [...s.children.values()],
      pendingApprovals,
    };
  }

  async rollbackThread(): Promise<never> {
    return unsupported("rollback");
  }

  async forkThread(): Promise<never> {
    return unsupported("fork");
  }

  onRequest({ id, method, params = {} }: JsonRpcRequest): void {
    if (method !== "session/request_permission") {
      this.transport.reject(id);
      return;
    }
    const state = this.bySession(params.sessionId);
    const turn = state ? this.active(state) : undefined;
    if (!state || !turn || this.approvals.has(id)) {
      this.transport.respond(id, { outcome: { outcome: "cancelled" } });
      return;
    }
    const options = ((params.options as ApprovalOption[] | undefined) ?? []).map(
      ({ optionId, name, kind }) => ({ optionId, name, kind }),
    );
    const approval: Approval = {
      threadId: state.threadId,
      turnId: turn.id,
      options,
      toolCall: params.toolCall,
    };
    this.approvals.set(id, approval);
    this.emit("runtime_request.updated", { ...approval, requestId: id, status: "pending" });
  }

  onNotification({ method, params = {} }: JsonRpcMessage): void {
    if (method !== "session/update") {
      return;
    }
    const state = this.bySession(params.sessionId);
    if (!state) {
      return;
    }
    const update = (params.update as Record<string, unknown> | undefined) ?? {};
    const threadId = state.threadId;
    const turnId = this.active(state)?.id;
    // K8 §3.3: ACP usage_update reports context usage (used/size), not per-call
    // token counts. Surface the counters without inventing input/output splits.
    if (update.sessionUpdate === "usage_update") {
      const usage: Record<string, number> = {};
      const used = Number(update.used);
      const size = Number(update.size);
      if (Number.isFinite(used) && used >= 0) {
        usage.inputTokens = used;
      }
      if (Number.isFinite(size) && size >= 0) {
        usage.modelContextWindow = size;
      }
      const turn = turnId ? state.turns.get(turnId) : undefined;
      if (turn && Object.keys(usage).length) {
        turn.usage = usage;
      }
      return;
    }
    if (
      update.sessionUpdate === "agent_message_chunk" ||
      update.sessionUpdate === "agent_thought_chunk"
    ) {
      this.emit("message.updated", {
        threadId,
        turnId,
        content: update.content,
        role: update.sessionUpdate === "agent_thought_chunk" ? "reasoning" : "assistant",
      });
    } else if (update.sessionUpdate === "plan") {
      this.emit("plan.updated", { threadId, turnId, plan: update.entries });
    } else if (
      update.sessionUpdate === "tool_call" ||
      update.sessionUpdate === "tool_call_update"
    ) {
      const id = update.toolCallId as string;
      const previous = state.background.get(id);
      const kind = update.kind || previous?.kind;
      const status = update.status || previous?.status || "pending";
      const item: BackgroundItem = {
        ...previous,
        ...update,
        ...("content" in update ? { content: redactToolContent(update.content) } : {}),
        ...("diff" in update ? { diff: redactToolContent(update.diff) } : {}),
        ...("rawInput" in update ? { rawInput: redactToolContent(update.rawInput) } : {}),
        ...("rawOutput" in update ? { rawOutput: redactToolContent(update.rawOutput) } : {}),
        kind,
        status,
      };
      state.background.set(id, item);
      this.emit("turn_item.updated", { threadId, turnId, item });
      this.emit("node.updated", { threadId, turnId, item });
      if (kind === "execute") {
        this.emit("background_work.updated", {
          threadId,
          turnId,
          id,
          status: status === "in_progress" ? "running" : status,
        });
      }
      const { _meta: metadata } = update;
      const childId = (metadata as { subagentId?: string } | undefined)?.subagentId;
      if (kind === "think" && childId) {
        const child: ChildState = {
          id: childId,
          status: (status === "in_progress" ? "running" : status) as string,
        };
        state.children.set(child.id, child);
        this.emit("subagent.updated", { threadId, turnId, ...child });
      }
    }
  }

  onDisconnect(diagnostic = ""): void {
    for (const state of this.threads.values()) {
      for (const turn of state.turns.values()) {
        if (["starting", "running"].includes(turn.status)) {
          this.finish(
            state,
            turn,
            "failed",
            { message: "network disconnected" },
            "broken",
            diagnostic || undefined,
          );
        }
      }
      state.sessionId = null;
    }
  }

  close(): void {
    this.onDisconnect();
    this.closed = true;
    this.transport.close();
    for (const resolve of this.waiters.splice(0)) {
      resolve({ done: true, value: undefined });
    }
  }
}

export function createAntigravityAdapter(
  options?: AntigravityTransportOptions,
): AntigravityAdapter {
  return new AntigravityAdapter(options);
}
