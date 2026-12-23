// Transport for the local Codex app-server. It does not inspect login state or credentials.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { redactSensitiveText } from "../../logging/redact.js";
import {
  classifyAdapterFailure,
  createAdapterEvent,
  normalizeRuntimePolicy,
} from "./provider-adapter.js";
import type {
  AdapterEvent,
  ClassifiedAdapterFailure,
  NormalizedRuntimePolicy,
} from "./provider-adapter.js";
import { captureStderr, type StderrBuffer } from "./stderr-diagnostics.js";

/** A protocol message read from the app-server, or an event we send to it. */
export type CodexMessage = {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: Record<string, unknown>;
};

export type CodexSpawnOptions = {
  env?: NodeJS.ProcessEnv;
  stdio: ["pipe", "pipe", "pipe"];
  windowsHide: true;
  shell: boolean;
};

/** The subset of the spawned child process this transport relies on. */
export type CodexChildProcess = {
  stdin: NodeJS.WritableStream & { destroyed: boolean };
  stdout: NodeJS.ReadableStream;
  stderr?: NodeJS.ReadableStream | null;
  on(event: "error" | "exit", listener: () => void): unknown;
  kill(): unknown;
};

export type CodexSpawn = (
  command: string,
  args: string[],
  options: CodexSpawnOptions,
) => CodexChildProcess;

export type CodexTransportOptions = {
  spawnImpl?: CodexSpawn;
  timeout?: number;
  env?: Record<string, string | undefined>;
  onNotification?: (message: CodexMessage) => void;
  onRequest?: (message: CodexMessage) => void;
  onDisconnect?: (diagnostic?: string) => void;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: NodeJS.Timeout;
};

const defaultSpawn: CodexSpawn = (command, args, options) =>
  spawn(command, args, options) as unknown as CodexChildProcess;

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const asNumber = (value: unknown): number | undefined => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

// Codex v2 exposes a tagged error independently of its localized message. Only
// feed known classifications and numeric status codes to the shared classifier.
function classifyCodexFailure(error: unknown): ClassifiedAdapterFailure {
  const record = asRecord(error);
  const data = asRecord(record.data);
  const resetAt = record.resetAt ?? data.resetAt;
  const info = record.codexErrorInfo ?? data.codexErrorInfo;
  const tag = typeof info === "string" ? info : Object.keys(asRecord(info))[0];
  switch (tag) {
    case "usageLimitExceeded":
      return classifyAdapterFailure({ class: "usage_limit", resetAt });
    case "unauthorized":
      return classifyAdapterFailure({ class: "auth" });
    case "httpConnectionFailed":
    case "responseStreamDisconnected": {
      const status = asRecord(asRecord(info)[tag]).httpStatusCode;
      return classifyAdapterFailure({
        class: "network",
        status: typeof status === "number" ? status : undefined,
        resetAt,
      });
    }
    default:
      return classifyAdapterFailure({ ...record, message: record.message, resetAt });
  }
}

class CodexRequestError extends Error {
  constructor(readonly failure: ClassifiedAdapterFailure) {
    super("Codex request failed");
  }
}

// Copy numeric counters by allowlist, omitting missing or malformed fields.
// Legacy flat counters also accept numeric strings used by older integrations.
function rateCounters(
  raw: Record<string, unknown>,
  fields: Record<string, string>,
  legacy = false,
): Record<string, number> {
  const counters: Record<string, number> = {};
  for (const [source, target] of Object.entries(fields)) {
    const value = raw[source];
    if (
      typeof value !== "number" &&
      !(legacy && typeof value === "string" && value.trim() !== "")
    ) {
      continue;
    }
    const count = asNumber(value);
    if (count !== undefined) {
      counters[target] = count;
    }
  }
  return counters;
}

function normalizeRateLimits(raw: unknown): Record<string, unknown> {
  const limits = asRecord(raw);
  const normalized: Record<string, unknown> = rateCounters(
    limits,
    {
      limit: "limit",
      used: "used",
      windowMinutes: "windowMinutes",
    },
    true,
  );
  for (const window of ["primary", "secondary"]) {
    const counters = rateCounters(asRecord(limits[window]), {
      usedPercent: "usedPercent",
      windowDurationMins: "windowMinutes",
      resetsAt: "resetsAt",
    });
    if (Object.keys(counters).length) {
      normalized[window] = counters;
    }
  }
  const credits = asRecord(limits.credits);
  const flags: Record<string, boolean> = {};
  for (const key of ["hasCredits", "unlimited"]) {
    if (typeof credits[key] === "boolean") {
      flags[key] = credits[key];
    }
  }
  if (Object.keys(flags).length) {
    normalized.credits = flags;
  }
  const reached = limits.rateLimitReachedType;
  if (typeof reached === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(reached)) {
    normalized.reachedType = reached;
  }
  return normalized;
}

// K8 §3.2: normalize Codex v2 TokenUsageBreakdown into the adapter's camelCase usage
// counters. Cached input is reported separately; total stays as the provider gave it.
// Only counters are retained — never the provider's message or account data.
const normalizeTurnUsage = (raw: Record<string, unknown>): Record<string, number> | null => {
  const inputTokens = asNumber(raw.inputTokens);
  const outputTokens = asNumber(raw.outputTokens);
  const totalTokens = asNumber(raw.totalTokens);
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) {
    return null;
  }
  const usage: Record<string, number> = {
    inputTokens: inputTokens ?? 0,
    outputTokens: outputTokens ?? 0,
  };
  const cacheRead = asNumber(raw.cachedInputTokens);
  if (cacheRead !== undefined) {
    usage.cacheReadTokens = cacheRead;
  }
  if (totalTokens !== undefined) {
    usage.totalTokens = totalTokens;
  }
  return usage;
};

// K8 §3.2: Codex asks for approval through four distinct request methods, each with
// its own response schema. Tag the pending request so the UI and the bridge agree on
// which one it is, and answer with the matching shape.
const APPROVAL_ROUTES = {
  "item/commandExecution/requestApproval": { tool: "exec", source: "exec_approval" },
  "item/fileChange/requestApproval": { tool: "apply_patch", source: "session_action_approval" },
  "item/permissions/requestApproval": {
    tool: "codex_permission_approval",
    source: "session_action_approval",
  },
  requestUserInput: { tool: "user_input", source: "session_action_approval" },
  "item/tool/requestUserInput": { tool: "user_input", source: "session_action_approval" },
} as const;

type ApprovalRoute = (typeof APPROVAL_ROUTES)[keyof typeof APPROVAL_ROUTES] & {
  options: Array<{ optionId: string; name: string; kind: string }>;
};

const APPROVE_OPTIONS = [
  { optionId: "accept", name: "允许", kind: "allow" },
  { optionId: "decline", name: "拒绝", kind: "reject" },
];

const routeApproval = (
  method: string | undefined,
  params: Record<string, unknown>,
): ApprovalRoute => {
  const route =
    APPROVAL_ROUTES[method as keyof typeof APPROVAL_ROUTES] ??
    APPROVAL_ROUTES["item/commandExecution/requestApproval"];
  if (route.tool === "user_input") {
    const requested = Array.isArray(params.questions) ? params.questions : [];
    return {
      ...route,
      options: requested.map((question, index) => {
        const record = asRecord(question);
        return {
          optionId: String(record.id ?? `q${index + 1}`),
          name: String(record.question ?? record.header ?? `问题 ${index + 1}`),
          kind: "input",
        };
      }),
    };
  }
  return { ...route, options: APPROVE_OPTIONS };
};

// Build the method-specific response body. `decision` is markdown-free user intent.
const approvalResponse = (
  method: string | undefined,
  params: Record<string, unknown>,
  decision: unknown,
  result: unknown,
): unknown => {
  if (result !== undefined) {
    return result;
  }
  if (method === "requestUserInput" || method === "item/tool/requestUserInput") {
    const answers = asRecord(decision);
    const provided = Object.hasOwn(asRecord(decision), "answers") ? answers.answers : decision;
    return { answers: asRecord(provided) };
  }
  if (method === "item/permissions/requestApproval") {
    const approved = isApproved(decision);
    if (!approved) {
      return { permissions: [], scope: "turn" };
    }
    const requested = Array.isArray(params.permissions) ? params.permissions : [];
    return {
      permissions: requested,
      scope: decision === "accept-session" ? "session" : "turn",
    };
  }
  return { decision: isApproved(decision) ? "accept" : "decline" };
};

const isApproved = (decision: unknown): boolean => {
  if (decision === true) {
    return true;
  }
  return ["accept", "accept-session", "allow", "approve", "approved", "yes"].includes(
    String(decision ?? "").toLowerCase(),
  );
};

// Per-turn usage is additive across notifications; keep the maximum of every counter.
const mergeUsage = (
  prev: Record<string, number> | undefined,
  next: Record<string, number>,
): Record<string, number> => {
  if (!prev) {
    return next;
  }
  const merged: Record<string, number> = {};
  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    merged[key] = Math.max(prev[key] ?? 0, next[key] ?? 0);
  }
  return merged;
};

export class CodexTransport {
  readonly spawnImpl: CodexSpawn;
  readonly timeout: number;
  readonly env: Record<string, string | undefined>;
  onNotification: (message: CodexMessage) => void;
  onRequest: (message: CodexMessage) => void;
  onDisconnect: (diagnostic?: string) => void;
  pending = new Map<number, PendingRequest>();
  nextId = 1;
  process: CodexChildProcess | null = null;
  ready: Promise<void> | null = null;
  lines: ReturnType<typeof createInterface> | null = null;
  stderr: StderrBuffer | null = null;

  constructor({
    spawnImpl = defaultSpawn,
    timeout = 60000,
    env = {},
    onNotification = () => {},
    onRequest = () => {},
    onDisconnect = () => {},
  }: CodexTransportOptions = {}) {
    this.spawnImpl = spawnImpl;
    this.timeout = timeout;
    this.onNotification = onNotification;
    this.onRequest = onRequest;
    this.onDisconnect = onDisconnect;
    this.env = { ...env };
  }

  open(): Promise<void> {
    if (this.ready) {
      return this.ready;
    }
    const ready = this.initialize().catch((error: unknown) => {
      // An older failed initialization must not close a replacement process.
      if (this.ready === ready) {
        this.close();
      }
      throw error;
    });
    this.ready = ready;
    return ready;
  }

  async initialize(): Promise<void> {
    // A fixed command/argument pair avoids interpolating user input into the Windows shell.
    const child = this.spawnImpl("codex", ["app-server"], {
      ...(Object.keys(this.env).length ? { env: { ...process.env, ...this.env } } : {}),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: process.platform === "win32",
    });
    this.process = child;
    this.stderr = captureStderr(child.stderr);
    const disconnected = () => {
      if (this.process !== child) {
        return;
      }
      const diagnostic = this.stderr?.text() ?? "";
      this.close();
      this.onDisconnect(diagnostic || undefined);
    };
    child.on("error", disconnected);
    child.on("exit", disconnected);
    this.lines = createInterface({ input: child.stdout });
    this.lines.on("line", (line) => this.receive(line));
    child.stdin.on("error", disconnected);
    child.stdout.on("error", disconnected);
    await this.request("initialize", {
      clientInfo: { name: "super_pinkie", title: "Super Pinkie", version: "1" },
      // K8 §3.2: opt into app-server notifications the adapter now consumes.
      capabilities: { experimentalApi: true },
    });
    this.send({ method: "initialized" });
  }

  send(message: Record<string, unknown>): void {
    if (!this.process || this.process.stdin.destroyed) {
      throw new Error("Codex process unavailable");
    }
    this.process.stdin.write(JSON.stringify(message) + "\n");
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Codex request timed out"));
      }, this.timeout);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  receive(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") {
      return;
    }
    const message = parsed as CodexMessage;
    if (typeof message.method === "string") {
      try {
        if (Object.hasOwn(message, "id")) {
          this.onRequest(message);
        } else {
          this.onNotification(message);
        }
      } catch {
        /* consumer errors must not break the protocol reader */
      }
      return;
    }
    const id = message.id as number;
    const entry = this.pending.get(id);
    if (!entry) {
      return;
    }
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (message.error) {
      // Only retain the contract's sanitized classification, never the provider message.
      entry.reject(new CodexRequestError(classifyCodexFailure(message.error)));
    } else {
      entry.resolve(message.result);
    }
  }

  respond(id: number | string, result: unknown): void {
    this.send({ id, result });
  }

  failAll(error: unknown): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  close(): void {
    const proc = this.process;
    const lines = this.lines;
    // Clear state first: kill() can synchronously fire an exit/error event, and a
    // re-entrant close must neither re-kill nor tear down a replacement process.
    this.process = null;
    this.ready = null;
    this.lines = null;
    this.stderr = null;
    this.failAll(new Error("Codex process closed"));
    try {
      lines?.close();
    } catch {
      /* already closed/exited */
    }
    try {
      proc?.kill();
    } catch {
      /* already closed/exited */
    }
  }
}

const TERMINAL_STATUSES = ["completed", "failed", "interrupted", "cancelled"] as const;

type TurnState = {
  id: string;
  status: string;
  providerTurnId: string | null;
  usage?: Record<string, number>;
};
type ChildState = { id: string; status: string };
type ThreadState = {
  threadId: string;
  providerThreadId: string | null;
  turns: Map<string, TurnState>;
  children: Map<string, ChildState>;
  background: Map<string, string>;
};
type ApprovalRecord = {
  threadId: string;
  turnId: string;
  method: string | undefined;
  params: Record<string, unknown>;
};

// Standalone runtime: caller IDs are kept separate from IDs assigned by app-server.
export class CodexAdapter {
  threads = new Map<string, ThreadState>();
  approvals = new Map<number | string, ApprovalRecord>();
  queue: AdapterEvent[] = [];
  waiters: Array<(result: IteratorResult<AdapterEvent>) => void> = [];
  closed = false;
  transport: CodexTransport;

  constructor(options: CodexTransportOptions = {}) {
    this.transport = new CodexTransport({
      ...options,
      onNotification: (message) => this.onNotification(message),
      onRequest: (message) => this.onRequest(message),
      onDisconnect: (diagnostic) => this.onDisconnect(diagnostic),
    });
  }

  emit(kind: string, fields: Record<string, unknown>): void {
    const event = createAdapterEvent(kind, fields);
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: event, done: false });
    } else {
      this.queue.push(event);
    }
  }

  async *events(): AsyncGenerator<AdapterEvent> {
    while (true) {
      if (this.queue.length) {
        yield this.queue.shift()!;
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
    let state = this.threads.get(threadId);
    if (!state) {
      state = {
        threadId,
        providerThreadId: null,
        turns: new Map(),
        children: new Map(),
        background: new Map(),
      };
      this.threads.set(threadId, state);
    }
    return state;
  }

  providerState(id: unknown): ThreadState | undefined {
    return [...this.threads.values()].find((state) => state.providerThreadId === id);
  }

  turn(state: ThreadState, turnId: string): TurnState {
    let turn = state.turns.get(turnId);
    if (!turn) {
      turn = { id: turnId, status: "idle", providerTurnId: null };
      state.turns.set(turnId, turn);
    }
    return turn;
  }

  currentTurn(state: ThreadState, providerTurnId: unknown): TurnState | undefined {
    return (
      [...state.turns.values()].find((turn) => turn.providerTurnId === providerTurnId) ||
      [...state.turns.values()].find((turn) => ["starting", "running"].includes(turn.status))
    );
  }

  async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
    await this.transport.open();
    return this.transport.request(method, params);
  }

  async ensureThread({
    threadId,
    policy = {},
    ...params
  }: {
    threadId: string;
    policy?: unknown;
    [key: string]: unknown;
  }): Promise<{
    threadId: string;
    providerThreadId: string | null;
  }> {
    const state = this.state(threadId);
    if (state.providerThreadId) {
      return { threadId, providerThreadId: state.providerThreadId };
    }
    const runtime = normalizeRuntimePolicy(policy);
    const result = (await this.call("thread/start", {
      ...params,
      ...this.policyParams(runtime),
    })) as { thread: { id: string } };
    state.providerThreadId = result.thread.id;
    this.emit("provider_thread.updated", { threadId, providerThreadId: state.providerThreadId });
    return { threadId, providerThreadId: state.providerThreadId };
  }

  policyParams(policy: NormalizedRuntimePolicy): {
    cwd: string | undefined;
    approvalPolicy: unknown;
    sandbox: unknown;
  } {
    const mode = policy.runtimeMode;
    return {
      cwd: policy.cwd,
      approvalPolicy:
        policy.approvalPolicy ??
        (mode === "approval-required"
          ? "on-request"
          : mode === "auto-accept-edits"
            ? "on-request"
            : "never"),
      sandbox:
        policy.sandboxPolicy ?? (mode === "full-access" ? "danger-full-access" : "workspace-write"),
    };
  }

  async resumeThread({
    threadId,
    providerThreadId,
    policy = {},
    ...params
  }: {
    threadId: string;
    providerThreadId: string;
    policy?: unknown;
    [key: string]: unknown;
  }): Promise<unknown> {
    const result = (await this.call("thread/resume", {
      ...params,
      ...this.policyParams(normalizeRuntimePolicy(policy)),
      threadId: providerThreadId,
    })) as { thread: { id: string } };
    this.state(threadId).providerThreadId = result.thread.id;
    this.emit("provider_session.updated", { threadId, providerThreadId: result.thread.id });
    return result;
  }

  async startTurn({
    threadId,
    turnId,
    input = [],
    policy = {},
    ...params
  }: {
    threadId: string;
    turnId: string;
    input?: unknown;
    policy?: unknown;
    [key: string]: unknown;
  }): Promise<unknown> {
    const state = this.state(threadId),
      turn = this.turn(state, turnId);
    if (turn.status !== "idle") {
      return { status: turn.status };
    }
    turn.status = "starting";
    try {
      if (!state.providerThreadId) {
        await this.ensureThread({ threadId, policy });
      }
      if (turn.status !== "starting") {
        return { status: turn.status };
      }
      const runtime = normalizeRuntimePolicy(policy);
      const result = (await this.call("turn/start", {
        ...params,
        threadId: state.providerThreadId,
        input:
          typeof input === "string" ? [{ type: "text", text: input, text_elements: [] }] : input,
        cwd: runtime.cwd,
        approvalPolicy: this.policyParams(runtime).approvalPolicy,
        sandboxPolicy:
          runtime.sandboxPolicy ??
          (runtime.runtimeMode === "full-access"
            ? { type: "dangerFullAccess" }
            : { type: "workspaceWrite" }),
      })) as { turn: { id: string } };
      turn.providerTurnId = result.turn.id;
      // The status may have changed to interrupted while turn/start was awaited.
      const settledStatus: string = turn.status;
      if (settledStatus === "interrupted") {
        await this.call("turn/interrupt", {
          threadId: state.providerThreadId,
          turnId: turn.providerTurnId,
        });
        return { status: settledStatus };
      }
      if (turn.status === "starting") {
        turn.status = "running";
        this.emit("provider_turn.updated", {
          threadId,
          turnId,
          status: "running",
          providerTurnId: turn.providerTurnId,
        });
      }
      return result;
    } catch (error) {
      if (turn.status !== "interrupted") {
        this.finish(state, turn, "failed", error);
      }
      throw error;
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
  }): Promise<unknown> {
    const state = this.state(threadId),
      turn = this.turn(state, turnId);
    const result = await this.call("turn/steer", {
      threadId: state.providerThreadId,
      expectedTurnId: turn.providerTurnId,
      input: typeof input === "string" ? [{ type: "text", text: input, text_elements: [] }] : input,
    });
    this.emit("steer.updated", { threadId, turnId, status: "completed" });
    return result;
  }

  async interruptTurn({ threadId, turnId }: { threadId: string; turnId: string }): Promise<void> {
    const state = this.state(threadId),
      turn = this.turn(state, turnId);
    if ((TERMINAL_STATUSES as readonly string[]).includes(turn.status)) {
      return;
    }
    const providerTurnId = turn.providerTurnId;
    this.finish(state, turn, "interrupted");
    if (providerTurnId) {
      await this.call("turn/interrupt", {
        threadId: state.providerThreadId,
        turnId: providerTurnId,
      });
    }
  }

  clearApprovals(threadId: string, turnId: string): void {
    for (const [id, approval] of this.approvals) {
      if (approval.threadId !== threadId || approval.turnId !== turnId) {
        continue;
      }
      this.approvals.delete(id);
      this.emit("runtime_request.updated", {
        threadId,
        turnId,
        requestId: id,
        status: "cancelled",
      });
    }
  }

  finish(
    state: ThreadState,
    turn: TurnState,
    status: string,
    error?: unknown,
    threadDisposition = "reusable",
    diagnostic?: string,
  ): void {
    if ((TERMINAL_STATUSES as readonly string[]).includes(turn.status)) {
      return;
    }
    turn.status = status;
    this.clearApprovals(state.threadId, turn.id);
    const fields: Record<string, unknown> = {
      threadId: state.threadId,
      turnId: turn.id,
      status,
      threadDisposition,
    };
    if (turn.usage) {
      fields.usage = turn.usage;
    }
    if (status === "failed" && diagnostic) {
      fields.diagnostic = diagnostic;
    }
    if (status === "failed") {
      fields.failure =
        error instanceof CodexRequestError ? error.failure : classifyCodexFailure(error);
      fields.retry = false;
    }
    this.emit("provider_turn.updated", { threadId: state.threadId, turnId: turn.id, status });
    this.emit("turn.terminal", fields);
  }

  async respondToRuntimeRequest({
    requestId,
    decision,
    result,
  }: {
    requestId: number | string;
    decision?: unknown;
    result?: unknown;
  }): Promise<void> {
    const approval = this.approvals.get(requestId);
    if (!approval) {
      throw new Error("Codex approval no longer pending");
    }
    this.transport.respond(
      requestId,
      approvalResponse(approval.method, approval.params, decision, result),
    );
    this.approvals.delete(requestId);
    this.emit("runtime_request.updated", { ...approval, requestId, status: "completed" });
  }

  async readThreadSnapshot({ threadId }: { threadId: string }): Promise<{
    threadId: string;
    providerThreadId: string | null;
    thread: unknown;
    turnStatus: string;
    children: ChildState[];
    pendingApprovals: Array<{ id: number | string } & ApprovalRecord>;
  }> {
    const state = this.state(threadId);
    const result = state.providerThreadId
      ? ((await this.call("thread/read", {
          threadId: state.providerThreadId,
          includeTurns: true,
        })) as { thread?: unknown } | null)
      : null;
    return {
      threadId,
      providerThreadId: state.providerThreadId,
      thread: result?.thread,
      turnStatus: [...state.turns.values()].at(-1)?.status ?? "idle",
      children: [...state.children.values()],
      pendingApprovals: [...this.approvals.entries()]
        .filter(([, approval]) => approval.threadId === threadId)
        .map(([id, approval]) => Object.assign({ id }, approval)),
    };
  }

  async rollbackThread({
    threadId,
    numTurns,
  }: {
    threadId: string;
    numTurns: number;
  }): Promise<unknown> {
    const state = this.state(threadId);
    return this.call("thread/rollback", { threadId: state.providerThreadId, numTurns });
  }

  async forkThread({
    threadId,
    newThreadId,
    ...params
  }: {
    threadId: string;
    newThreadId: string;
    [key: string]: unknown;
  }): Promise<unknown> {
    const state = this.state(threadId);
    const result = (await this.call("thread/fork", {
      ...params,
      threadId: state.providerThreadId,
    })) as { thread: { id: string } };
    this.state(newThreadId).providerThreadId = result.thread.id;
    this.emit("app_thread.created", {
      threadId: newThreadId,
      parentThreadId: threadId,
      providerThreadId: result.thread.id,
    });
    return result;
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
      state.providerThreadId = null;
    }
  }

  onRequest({ id, method, params = {} }: CodexMessage): void {
    const state = this.providerState(params.threadId);
    const respondDecline = () => {
      try {
        this.transport.respond(
          id as number | string,
          approvalResponse(method, params, "decline", undefined),
        );
      } catch {
        /* transport already closed */
      }
    };
    if (!state) {
      respondDecline();
      return;
    }
    const turn = this.currentTurn(state, params.turnId);
    if (!turn || !["starting", "running"].includes(turn.status)) {
      respondDecline();
      return;
    }
    const approval: ApprovalRecord = { threadId: state.threadId, turnId: turn.id, method, params };
    this.approvals.set(id as number | string, approval);
    const route = routeApproval(method, params);
    this.emit("runtime_request.updated", {
      ...approval,
      requestId: id,
      status: "pending",
      ...route,
    });
  }

  onNotification({ method, params = {} }: CodexMessage): void {
    // Account-scoped notifications carry no thread id: surface the counter to every
    // known thread, but never forward the raw params (which may carry credentials).
    if (method === "account/rateLimits/updated") {
      const rateLimits = normalizeRateLimits(params.rateLimits);
      if (!Object.keys(rateLimits).length) {
        return;
      }
      for (const target of this.threads.values()) {
        this.emit("provider_thread.updated", { threadId: target.threadId, rateLimits });
      }
      return;
    }
    const state = this.providerState(params.threadId || asRecord(params.thread).id);
    if (!state) {
      return;
    }
    const threadId = state.threadId,
      turn = this.currentTurn(state, params.turnId || asRecord(params.turn).id);
    const turnId = turn?.id;
    if (method === "turn/completed" && turn) {
      // K8 §3.2: a turn may report usage only in its final snapshot.
      const snapshotUsage = normalizeTurnUsage(
        asRecord(asRecord(asRecord(params.turn).usage).last ?? asRecord(params.turn).usage),
      );
      if (snapshotUsage) {
        turn.usage = mergeUsage(turn.usage, snapshotUsage);
      }
      const status = asRecord(params.turn).status;
      this.finish(
        state,
        turn,
        status === "completed" ? "completed" : status === "interrupted" ? "interrupted" : "failed",
        asRecord(params.turn).error,
      );
    } else if (method === "error" && turn && !params.willRetry) {
      this.finish(state, turn, "failed", params.error);
    } else if (method === "item/started" || method === "item/completed") {
      const item = asRecord(params.item),
        status = method === "item/started" ? "running" : "completed";
      // Conversation items have their own message/reasoning stream; projecting
      // their lifecycle as a node would create a spurious tool card.
      if (
        item.type === "userMessage" ||
        item.type === "agentMessage" ||
        item.type === "reasoning"
      ) {
        return;
      }
      this.emit("turn_item.updated", { threadId, turnId, item, status });
      this.emit("node.updated", { threadId, turnId, item, status });
      if (item.type === "collabAgentToolCall") {
        for (const id of Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : []) {
          const child: ChildState = {
            id: id as string,
            status:
              status === "running"
                ? "running"
                : (asRecord(asRecord(item.agentsStates)[id as string]).status as string) ||
                  "running",
          };
          state.children.set(id as string, child);
          this.emit("subagent.updated", { threadId, turnId, ...child });
        }
      }
      if (item.type === "commandExecution" && item.id) {
        state.background.set(item.id as string, status);
        this.emit("background_work.updated", {
          threadId,
          turnId,
          id: item.id,
          status,
        });
      }
    } else if (
      method === "item/reasoning/summaryTextDelta" ||
      method === "item/reasoning/textDelta"
    ) {
      // K8 §3.2: reasoning must never fold into the reply body. It rides the same
      // message stream with `thinking`, exactly like the Claude adapter.
      this.emit("message.updated", {
        threadId,
        turnId,
        itemId: params.itemId,
        thinking: typeof params.delta === "string" ? params.delta : "",
      });
    } else if (method === "item/plan/delta") {
      this.emit("plan.updated", { threadId, turnId, delta: params.delta });
    } else if (method === "thread/tokenUsage/updated") {
      const usage = normalizeTurnUsage(asRecord(asRecord(params.tokenUsage).last));
      if (usage && turn) {
        turn.usage = mergeUsage(turn.usage, usage);
      }
    } else if (
      method === "item/autoApprovalReview/started" ||
      method === "item/autoApprovalReview/completed"
    ) {
      const review = asRecord(params.review);
      const action = asRecord(params.action);
      const item = {
        id: params.reviewId,
        type: "autoApprovalReview",
        reviewId: params.reviewId,
        targetItemId: params.targetItemId,
        decisionSource: params.decisionSource,
        status: review.status,
        riskLevel: review.riskLevel,
        userAuthorization: review.userAuthorization,
        actionType: action.type,
      };
      const status = method.endsWith("/started") ? "running" : "completed";
      this.emit("turn_item.updated", { threadId, turnId, item, status });
    } else if (method === "hook/started" || method === "hook/completed") {
      const run = asRecord(params.run);
      if (!Object.keys(run).length) {
        return;
      }
      const item = {
        id: run.id,
        type: "hook",
        eventName: run.eventName,
        handlerType: run.handlerType,
        scope: run.scope,
        status: run.status,
        ...(asNumber(run.durationMs) !== undefined ? { durationMs: asNumber(run.durationMs) } : {}),
      };
      const status = method === "hook/started" ? "running" : "completed";
      this.emit("turn_item.updated", { threadId, turnId, item, status });
    } else if (method === "turn/diff/updated") {
      // The patch body can be large and sensitive; expose only whether one arrived.
      this.emit("turn_item.updated", {
        threadId,
        turnId,
        item: { type: "diff", hasDiff: typeof params.diff === "string" && params.diff.length > 0 },
        status: "completed",
      });
    } else if (method === "item/agentMessage/delta") {
      this.emit("message.updated", {
        threadId,
        turnId,
        itemId: params.itemId,
        delta: params.delta,
      });
    } else if (method === "item/commandExecution/outputDelta") {
      this.emit("command_output.delta", {
        threadId,
        turnId,
        itemId: params.itemId,
        delta:
          typeof params.delta === "string"
            ? redactSensitiveText(params.delta, { mode: "tools" })
            : undefined,
      });
    } else if (method === "thread/status/changed") {
      this.emit("provider_thread.updated", { threadId, status: params.status });
    } else if (method === "turn/plan/updated") {
      this.emit("plan.updated", { threadId, turnId, plan: params.plan });
    }
  }

  close(): void {
    this.closed = true;
    this.transport.close();
    for (const resolve of this.waiters.splice(0)) {
      resolve({ done: true, value: undefined });
    }
  }
}

export function createCodexAdapter(options?: CodexTransportOptions): CodexAdapter {
  return new CodexAdapter(options);
}
