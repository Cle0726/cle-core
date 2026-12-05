// Control UI module resolves which Pinkie UI mode a gateway session key
// belongs to, migrated from the legacy laolao-mode-switcher.js injection's
// modeIdForSession / agentIdForMode / metreRoleChild pure helpers.
import type { SkinMode } from "../skin/skin-catalog.ts";

export type ModeId = SkinMode;

const METRE_ROLE_CHILD_RE = /^agent:roles:pinkie-child:[^:\s]+$/;

/**
 * True when `key` is a Metre "role child" subagent session key
 * (`agent:roles:pinkie-child:<id>`). Those sessions count as Metre mode even
 * though they do not use the `agent:metre:` prefix.
 */
export function isMetreRoleChildSessionKey(key: string | null | undefined): boolean {
  return METRE_ROLE_CHILD_RE.test(String(key ?? ""));
}

/**
 * Resolves the {@link ModeId} implied by a gateway session key, or `null`
 * when the key does not belong to any known mode (e.g. an unrelated or
 * project-local session).
 *
 * Order matters: every prefix below is mutually exclusive by construction
 * (`agent:<mode>:...`), so the first match wins.
 */
export function modeIdForSessionKey(key: string | null | undefined): ModeId | null {
  const raw = String(key ?? "");
  if (raw.startsWith("agent:project:")) {
    return "project";
  }
  if (raw.startsWith("agent:thinking:")) {
    return "thinking";
  }
  if (raw.startsWith("agent:learning:")) {
    return "learning";
  }
  if (raw.startsWith("agent:unrestricted:")) {
    return "unrestricted";
  }
  if (raw.startsWith("agent:metre:") || isMetreRoleChildSessionKey(raw)) {
    return "metre";
  }
  if (raw.startsWith("agent:main:")) {
    return "chat";
  }
  return null;
}

/**
 * Maps a {@link ModeId} to its underlying gateway agent id. Every mode's
 * agent id matches its mode id except `chat`, whose sessions live under the
 * `main` agent.
 */
export function agentIdForMode(modeId: ModeId): string {
  return modeId === "chat" ? "main" : modeId;
}
