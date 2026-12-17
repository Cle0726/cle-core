// K8-1 P5-0: the adapter boundary, independent of provider SDKs and Effect.
// Event payloads beyond the documented terminal fields remain provider/consumer-defined.
export const ADAPTER_EVENT_KINDS = Object.freeze([
  "app_thread.created",
  "provider_session.updated",
  "provider_thread.updated",
  "provider_turn.updated",
  "node.updated",
  "subagent.updated",
  "message.updated",
  "turn_item.updated",
  "steer.updated",
  "background_work.updated",
  "command_output.delta",
  "prompt_suggestion.updated",
  "runtime_request.updated",
  "plan.updated",
  "turn.terminal",
] as const);

export const REQUIRED_METHODS = Object.freeze([
  "ensureThread",
  "resumeThread",
  "startTurn",
  "steerTurn",
  "interruptTurn",
  "respondToRuntimeRequest",
  "readThreadSnapshot",
  "rollbackThread",
  "forkThread",
  "events",
] as const);

export const OPTIONAL_METHODS = Object.freeze([
  "subscribeEvents",
  "hasPendingBackgroundWork",
  "hasPendingBackgroundWorkForThread",
  "injectHistory",
  "resumeTurn",
  "compactThread",
  "applyModelSelection",
  "applyThreadTitle",
  "stopTask",
  "awaitBackgroundTasks",
  "stopSubagent",
  "unloadThread",
  "uploadFeedback",
  "mcpApps",
  "getModelContextWindow",
] as const);

export type AdapterEventKind = (typeof ADAPTER_EVENT_KINDS)[number];

/**
 * A shallow-frozen adapter event. Fields beyond the documented terminal fields
 * are provider/consumer-defined, so unknown keys stay accessible.
 */
export type AdapterEvent = Readonly<
  { kind: AdapterEventKind } & {
    status?: string;
    threadDisposition?: string;
    threadId?: string;
    failure?: ClassifiedAdapterFailure;
    retry?: unknown;
  } & Record<string, unknown>
>;

export type RuntimeMode = (typeof RUNTIME_MODES)[number];
export type RuntimeInteractionMode = "default" | "plan";

export type RuntimePolicy = {
  runtimeMode?: RuntimeMode;
  maxRuntimeMode?: RuntimeMode;
  interactionMode?: RuntimeInteractionMode;
  cwd?: string;
  approvalPolicy?: unknown;
  sandboxPolicy?: unknown;
};

export type NormalizedRuntimePolicy = {
  runtimeMode: RuntimeMode;
  interactionMode: RuntimeInteractionMode;
  cwd?: string;
  approvalPolicy?: unknown;
  sandboxPolicy?: unknown;
  maxRuntimeMode: RuntimeMode;
};

export type AdapterFailureClass = "usage_limit" | "auth" | "network" | "interrupted" | "unknown";

/** Provider failure summary; never retains messages or credentials. */
export type ClassifiedAdapterFailure = {
  class: AdapterFailureClass;
  resetAt?: string | number;
};

export type AdapterEventStream = Iterable<AdapterEvent> | AsyncIterable<AdapterEvent>;
export type AdapterMethod = (...args: unknown[]) => unknown;

type RequiredMethodName = (typeof REQUIRED_METHODS)[number];
type OptionalMethodName = (typeof OPTIONAL_METHODS)[number];

/**
 * The SessionRuntime contract. `events` is a stream (sync/async iterable) or a
 * method returning a stream; every other required entry is a callable method.
 * `mcpApps` is the one optional entry allowed to be a non-function handle.
 */
export type SessionRuntime = {
  [K in RequiredMethodName]: K extends "events"
    ? AdapterEventStream | (() => AdapterEventStream)
    : AdapterMethod;
} & Partial<Record<Exclude<OptionalMethodName, "mcpApps">, AdapterMethod>> & {
    mcpApps?: unknown;
  };

const TERMINAL_STATUSES = ["completed", "interrupted", "cancelled", "failed"] as const;
const THREAD_DISPOSITIONS = ["reusable", "broken"] as const;

const plainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Construct a shallow-frozen event; `kind` cannot be overridden by fields. */
export function createAdapterEvent(kind: string, fields: unknown = {}): AdapterEvent {
  if (!(ADAPTER_EVENT_KINDS as readonly string[]).includes(kind)) {
    throw new TypeError(`unknown adapter event kind: ${String(kind)}`);
  }
  if (!plainObject(fields)) {
    throw new TypeError("event fields must be an object");
  }
  if (Object.hasOwn(fields, "kind")) {
    throw new TypeError("event fields must not contain kind");
  }
  if (kind === "turn.terminal") {
    if (!(TERMINAL_STATUSES as readonly unknown[]).includes(fields.status)) {
      throw new TypeError("turn.terminal requires a valid status");
    }
    if (!(THREAD_DISPOSITIONS as readonly unknown[]).includes(fields.threadDisposition)) {
      throw new TypeError("turn.terminal requires a valid threadDisposition");
    }
    if (fields.status === "failed" && (!plainObject(fields.failure) || fields.retry == null)) {
      throw new TypeError("failed turn.terminal requires failure and retry");
    }
  }
  return Object.freeze({ ...fields, kind }) as AdapterEvent;
}

function isEventStream(value: unknown): value is AdapterEventStream {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const stream = value as Record<PropertyKey, unknown>;
  return (
    typeof stream[Symbol.asyncIterator] === "function" ||
    typeof stream[Symbol.iterator] === "function"
  );
}

/** events is a stream (sync/async iterable), or a method returning a stream. */
export function assertSessionRuntime(runtime: unknown): SessionRuntime {
  const source = runtime as Record<string, unknown> | null | undefined;
  const missing = REQUIRED_METHODS.filter((name) => {
    const value = source?.[name];
    return name === "events"
      ? !(typeof value === "function" || isEventStream(value))
      : typeof value !== "function";
  });
  if (missing.length) {
    throw new TypeError(`missing required SessionRuntime methods/stream: ${missing.join(", ")}`);
  }
  const target = runtime as Record<string, unknown>;
  for (const name of OPTIONAL_METHODS) {
    if (target[name] != null && name !== "mcpApps" && typeof target[name] !== "function") {
      throw new TypeError(`optional SessionRuntime method ${name} must be a function`);
    }
  }
  return runtime as SessionRuntime;
}

// Ordered from most to least permissive, matching engines-bridge LEVELS. Do not import the
// bridge: it loads process/IO dependencies and this module must remain an isolated contract.
export const RUNTIME_MODES = Object.freeze([
  "full-access",
  "auto",
  "auto-accept-edits",
  "approval-required",
] as const);

export function normalizeRuntimePolicy(policy: unknown = {}): NormalizedRuntimePolicy {
  if (!plainObject(policy)) {
    throw new TypeError("runtime policy must be an object");
  }
  const {
    runtimeMode = "full-access",
    maxRuntimeMode = "full-access",
    interactionMode = "default",
    cwd,
    approvalPolicy,
    sandboxPolicy,
  } = policy;
  const requested = RUNTIME_MODES.indexOf(runtimeMode as RuntimeMode);
  const ceiling = RUNTIME_MODES.indexOf(maxRuntimeMode as RuntimeMode);
  if (requested < 0) {
    throw new TypeError("invalid runtimeMode");
  }
  if (ceiling < 0) {
    throw new TypeError("invalid maxRuntimeMode");
  }
  if (!["default", "plan"].includes(interactionMode as string)) {
    throw new TypeError("invalid interactionMode");
  }
  if (cwd !== undefined && (typeof cwd !== "string" || !cwd.trim())) {
    throw new TypeError("cwd must be a non-empty string");
  }
  return {
    runtimeMode: RUNTIME_MODES[Math.max(requested, ceiling)],
    interactionMode: interactionMode as RuntimeInteractionMode,
    cwd: cwd as string | undefined,
    approvalPolicy,
    sandboxPolicy,
    maxRuntimeMode: maxRuntimeMode as RuntimeMode,
  };
}

const USAGE_LIMIT_PATTERN =
  /usage[_ -]?limit|rate[_ -]?limit|quota|resource[_ -]?exhausted|额度(?:已)?(?:用完|耗尽|不足)|配额(?:已)?(?:用完|耗尽|不足)|\b429\b/i;
const AUTH_PATTERN = /\b401\b|\b403\b|auth|unauthori[sz]ed|forbidden|login|credential|登录|认证/i;
const NETWORK_PATTERN =
  /network|fetch failed|econn|enotfound|eai_again|etimedout|socket|网络|连接超时/i;
const INTERRUPTED_PATTERN = /interrupt|abort|cancel|停止|中断|取消/i;
// The provider controls resetAt; never copy arbitrary error text into an event.
const RESET_AT_ISO_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/** Normalize provider failures without retaining messages or credentials in the result. */
export function classifyAdapterFailure(error: unknown): ClassifiedAdapterFailure {
  const obj: Record<string, unknown> =
    error != null && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const parts =
    typeof error === "string" || typeof error === "number"
      ? [String(error)]
      : [obj.class, obj.name, obj.code, obj.status, obj.statusCode, obj.message]
          .filter(
            (value): value is string | number =>
              typeof value === "string" || typeof value === "number",
          )
          .map(String);
  const text = parts.join(" ");
  let kind: AdapterFailureClass = "unknown";
  if (USAGE_LIMIT_PATTERN.test(text)) {
    kind = "usage_limit";
  } else if (AUTH_PATTERN.test(text)) {
    kind = "auth";
  } else if (NETWORK_PATTERN.test(text)) {
    kind = "network";
  } else if (INTERRUPTED_PATTERN.test(text)) {
    kind = "interrupted";
  }
  const result: ClassifiedAdapterFailure = { class: kind };
  if (
    kind === "usage_limit" &&
    ((typeof obj.resetAt === "string" &&
      RESET_AT_ISO_PATTERN.test(obj.resetAt) &&
      Number.isFinite(Date.parse(obj.resetAt))) ||
      (typeof obj.resetAt === "number" && Number.isFinite(obj.resetAt)))
  ) {
    result.resetAt = obj.resetAt as string | number;
  }
  return result;
}
