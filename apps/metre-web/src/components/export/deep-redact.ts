// Pure recursive redaction over arbitrary JSON-like payload values. No DOM,
// no I/O. Walks objects and arrays, rewriting every string leaf through
// `redactSensitiveText`, while leaving a caller-specified set of object
// keys completely untouched (not even descended into).
//
// That preserve-set exists for exactly one reason: thread-event payloads
// carry `tokenUsage` / `turnTokenUsage` telemetry (input/output/cache
// token counts) which are numeric cost-accounting fields, not secrets.
// Treating them like ordinary text and running them through the secret
// scanner would be a correctness bug (and in the worst case corrupt the
// numbers on a false-positive pattern match) -- so they must be routed
// around redaction entirely, verbatim. This directly carries forward the
// #847 / #170 / #173 lesson: usage accounting must never be mistaken for
// sensitive content.

import { redactSensitiveText } from "./redact.js";

/** Keys whose values pass through untouched -- never redacted, never recursed into differently. */
export const USAGE_FIELD_NAMES: ReadonlySet<string> = new Set(["tokenUsage", "turnTokenUsage"]);

// An opaque string can lose its credential context when scanned as a leaf.
// Match complete names only, so e.g. tokenCount and passwordHint stay intact.
const CREDENTIAL_FIELD =
  /^(?:api[-_]?key|(?:(?:access|refresh|auth|id)[-_]?)?token|(?:client[-_]?)?secret|password|passwd|authorization)$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Multi-value headers keep the same credential field name for each value.
function redactCredential(value: unknown, preserveKeys: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactCredential(item, preserveKeys));
  }
  return typeof value === "string" && value.length > 0 ? "***" : deepRedactValue(value, preserveKeys);
}

/**
 * Recursively redacts string leaves in `value`. Arrays and plain objects
 * are walked; any object key present in `preserveKeys` is copied through
 * as-is (its value, and everything nested inside it, is left completely
 * unmodified). Primitives other than strings (numbers, booleans, null,
 * undefined) are returned unchanged.
 */
export function deepRedactValue(
  value: unknown,
  preserveKeys: ReadonlySet<string> = USAGE_FIELD_NAMES,
): unknown {
  if (typeof value === "string") {
    return redactSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepRedactValue(item, preserveKeys));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (preserveKeys.has(key)) {
        out[key] = inner;
      } else if (CREDENTIAL_FIELD.test(key)) {
        out[key] = redactCredential(inner, preserveKeys);
      } else {
        out[key] = deepRedactValue(inner, preserveKeys);
      }
    }
    return out;
  }
  return value;
}
