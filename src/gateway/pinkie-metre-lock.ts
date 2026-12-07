/**
 * C.le. (apply-metre-lock): release-build Metre password gate at the gateway entry.
 * Requests that target the Metre agent (agent:metre:* session keys, agentId/agent/mode "metre",
 * pinkie.metre.* methods, agents.* with id "metre", pinkie.quiet.set quiet=true) are refused
 * before dispatch until the developer password unlocks Metre. The Super Pinkie mode-architecture
 * plugin publishes the live lock on a global symbol; when that plugin is missing, a release build
 * (build-info.json channel "release" / guard true, or the installed guard-build.json) still fails
 * closed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const METRE_GATE_KEY = Symbol.for("pinkie.metreLock.v1");
const RELEASE_RUNTIME_KEY = Symbol.for("pinkie.metreLock.releaseRuntime.v1");

export const PINKIE_METRE_LOCK_MESSAGE = "正式版中 Metre 需要先输入开发者密码解锁。";

const METRE_KEY_FIELDS = [
  "sessionKey",
  "key",
  "target",
  "session",
  "parentSessionKey",
  "targetSessionKey",
  "childSessionKey",
  "requesterSessionKey",
  "parentKey",
  "sourceKey",
  "fromKey",
  "from",
  "to",
  "sessionId",
  "id",
  "threadId",
  "parentThreadId",
  "childThreadId",
] as const;

// Free-text fields: mentioning "agent:metre" in a message is not a request to Metre.
const SKIPPED_TEXT_FIELDS = new Set([
  "message",
  "content",
  "prompt",
  "text",
  "body",
  "plan",
  "query",
]);

const GUARD_METHODS = new Set([
  "pinkie.guard.status",
  "pinkie.guard.metreStatus",
  "pinkie.guard.metreUnlock",
  "pinkie.guard.metreLock",
]);

type MetreGate = {
  checkGatewayRequest?: (method: string, params: unknown) => unknown;
  isLocked?: () => boolean;
};

const globals = globalThis as unknown as Record<symbol, unknown>;

function lowerTrim(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function isMetreKey(value: unknown): boolean {
  return /^agent:metre(?::|$)/i.test(String(value ?? "").trim());
}

function hasMetre(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 4) {
    return false;
  }
  if (Array.isArray(obj)) {
    return obj.some((item) =>
      typeof item === "string" ? isMetreKey(item) : hasMetre(item, depth + 1),
    );
  }
  const record = obj as Record<string, unknown>;
  if (METRE_KEY_FIELDS.some((field) => isMetreKey(record[field]))) {
    return true;
  }
  if (
    lowerTrim(record.agentId) === "metre" ||
    lowerTrim(record.agent) === "metre" ||
    lowerTrim(record.mode) === "metre"
  ) {
    return true;
  }
  for (const [field, value] of Object.entries(record)) {
    if (SKIPPED_TEXT_FIELDS.has(field)) {
      continue;
    }
    if (value && typeof value === "object" && hasMetre(value, depth + 1)) {
      return true;
    }
  }
  return false;
}

function detectReleaseRuntime(): boolean {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const stateDir = process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), ".openclaw");
    const candidates = [
      path.resolve(here, "../../../build-info.json"),
      path.resolve(here, "../../../../build-info.json"),
      path.join(stateDir, "extensions", "pinkie-mode-architecture", "guard-build.json"),
    ];
    for (const candidate of candidates) {
      try {
        const info = JSON.parse(fs.readFileSync(candidate, "utf8")) as {
          channel?: unknown;
          guard?: unknown;
        } | null;
        if (info && (info.channel === "release" || info.guard === true)) {
          return true;
        }
      } catch {
        // Missing or unreadable candidate: try the next one.
      }
    }
  } catch {
    // Treat an unresolvable runtime location as non-release, like the patch.
  }
  return false;
}

function isReleaseRuntime(): boolean {
  if (globals[RELEASE_RUNTIME_KEY] === undefined) {
    globals[RELEASE_RUNTIME_KEY] = detectReleaseRuntime();
  }
  return globals[RELEASE_RUNTIME_KEY] === true;
}

function releaseFallbackBlock(method: string, params: unknown): string | undefined {
  const m = String(method || "").trim();
  const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
  const allowToday =
    m === "pinkie.metre.today" && !p.sessionKey && !p.folder && !p.scope && !hasMetre(p);
  if (GUARD_METHODS.has(m) || allowToday) {
    return undefined;
  }
  const targetsMetre =
    m.startsWith("pinkie.metre.") ||
    m === "pinkie.metreWeb.set" ||
    m.startsWith("metre.") ||
    (m.startsWith("agents.") && lowerTrim(p.id) === "metre") ||
    (m === "pinkie.quiet.set" && p.quiet === true) ||
    hasMetre(p);
  return targetsMetre ? PINKIE_METRE_LOCK_MESSAGE : undefined;
}

/** Returns the refusal message when a locked Metre must not receive this request. */
export function pinkieMetreLockBlock(method: string, params: unknown): string | undefined {
  const gate = globals[METRE_GATE_KEY] as MetreGate | undefined;
  const block = gate?.checkGatewayRequest?.(method, params);
  if (block) {
    return String(block);
  }
  // Defense in depth: a live gate from an older plugin may not know about the
  // metre.* RPC family, pinkie.metreWeb.set, or the K8 thread/bridge RPCs that target Metre sessions
  // via threadId / parentThreadId / childThreadId / threadIds. Block those here
  // whenever the gate reports itself locked, but never block guard methods or
  // a plain pinkie.metre.today (matching releaseFallbackBlock).
  const m = String(method || "").trim();
  const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
  const allowToday =
    m === "pinkie.metre.today" && !p.sessionKey && !p.folder && !p.scope && !hasMetre(p);
  if (
    gate?.isLocked?.() === true &&
    !GUARD_METHODS.has(m) &&
    !allowToday &&
    (m.startsWith("metre.") || m === "pinkie.metreWeb.set" || hasMetre(p))
  ) {
    return PINKIE_METRE_LOCK_MESSAGE;
  }
  if (gate || !isReleaseRuntime()) {
    return undefined;
  }
  return releaseFallbackBlock(method, params);
}
