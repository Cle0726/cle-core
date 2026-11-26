// Session-scoped runtime tool allow-lists set through sessions.create /
// sessions.patch. Every run in the session is filtered to these tools.
import { isToolAllowedByPolicyName } from "../agents/tool-policy-match.js";
import { normalizeToolName } from "../agents/tool-policy-shared.js";
import { expandToolGroups } from "../agents/tool-policy.js";

// Mirrors packages/gateway-protocol/src/schema/sessions.ts; keep both limits in sync.
export const SESSION_TOOLS_ALLOW_MAX_ITEMS = 64;
export const SESSION_TOOLS_ALLOW_ENTRY_MAX_LENGTH = 128;

type ParsedSessionToolsAllow = { ok: true; toolsAllow: string[] } | { ok: false; error: string };

/**
 * Validates and normalizes a session toolsAllow value: an array of non-empty
 * tool-name strings, at most SESSION_TOOLS_ALLOW_MAX_ITEMS entries of at most
 * SESSION_TOOLS_ALLOW_ENTRY_MAX_LENGTH characters. Entries are normalized like
 * tool policy names and de-duplicated in first-seen order. An empty array is
 * valid and means "no tools".
 */
export function parseSessionToolsAllow(raw: unknown): ParsedSessionToolsAllow {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "invalid toolsAllow (use an array of tool names)" };
  }
  if (raw.length > SESSION_TOOLS_ALLOW_MAX_ITEMS) {
    return {
      ok: false,
      error: `invalid toolsAllow: too many entries (max ${SESSION_TOOLS_ALLOW_MAX_ITEMS})`,
    };
  }
  const seen = new Set<string>();
  const toolsAllow: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      return { ok: false, error: "invalid toolsAllow: entries must be strings" };
    }
    const trimmed = entry.trim();
    if (!trimmed) {
      return { ok: false, error: "invalid toolsAllow: entries must be non-empty" };
    }
    if (trimmed.length > SESSION_TOOLS_ALLOW_ENTRY_MAX_LENGTH) {
      return {
        ok: false,
        error: `invalid toolsAllow: entry too long (max ${SESSION_TOOLS_ALLOW_ENTRY_MAX_LENGTH})`,
      };
    }
    const normalized = normalizeToolName(trimmed);
    if (!normalized) {
      return { ok: false, error: "invalid toolsAllow: entries must be non-empty" };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      toolsAllow.push(normalized);
    }
  }
  return { ok: true, toolsAllow };
}

/** Reads a stored session toolsAllow, treating malformed persisted values as unset. */
export function readSessionToolsAllow(
  entry: { toolsAllow?: unknown } | undefined,
): string[] | undefined {
  if (!entry || entry.toolsAllow === undefined) {
    return undefined;
  }
  const parsed = parseSessionToolsAllow(entry.toolsAllow);
  // A corrupt stored list must fail closed rather than silently opening every tool.
  return parsed.ok ? parsed.toolsAllow : [];
}

function hasWildcard(list: readonly string[]): boolean {
  return list.some((entry) => normalizeToolName(entry) === "*");
}

/**
 * Combines a per-dispatch runtime toolsAllow with the session's stored
 * toolsAllow. Without a session list the runtime list is returned unchanged;
 * with both, the result is their intersection so the session can only narrow.
 */
export function mergeSessionToolsAllow(
  runtimeToolsAllow: string[] | undefined,
  sessionToolsAllow: string[] | undefined,
): string[] | undefined {
  if (sessionToolsAllow === undefined) {
    return runtimeToolsAllow;
  }
  if (runtimeToolsAllow === undefined || hasWildcard(runtimeToolsAllow)) {
    return sessionToolsAllow;
  }
  if (hasWildcard(sessionToolsAllow)) {
    return runtimeToolsAllow;
  }
  const runtimePolicy = { allow: runtimeToolsAllow };
  // Runtime allow [] means no tools; isToolAllowedByPolicyName treats an empty
  // allow as unrestricted, so handle it explicitly.
  if (runtimeToolsAllow.length === 0) {
    return [];
  }
  return [...new Set(expandToolGroups(sessionToolsAllow).map(normalizeToolName))].filter(
    (toolName) => isToolAllowedByPolicyName(toolName, runtimePolicy),
  );
}
