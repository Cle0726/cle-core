// Pure-function slice of ui/injections/laolao-metre-engine-upstream.js: the
// "whose model is this" row appended to the bottom of the Metre engine
// menu's model submenu (escaping its HTML fragments, beautifying a raw
// model-config slug into a display label, and deciding which menu row to
// build for a given engine-list row).
//
// No DOM, no document.createElement, no event listener -- building the
// actual <button> menu-item element, the `pk-eng-upstream` CustomEvent
// listener that receives the row/rows/go() callback from the main
// laolao-metre-engine.js file and appends the result to the menu, and the
// window.Pinkie.metreEngineUpstream global all stay in the injection.
//
// joinVersionDigits is reused verbatim from the existing K6-5 migration
// (ui/src/pages/chat/model-display.ts, itself migrated from the shared
// ui/injections/laolao-model-name-util.js global) rather than duplicated --
// same rule, same source.

import { joinVersionDigits } from "../../pages/chat/model-display.ts";

/** Acronyms kept upper-case in a beautified model label; everything else is Title Case. */
const ACRONYM: Readonly<Record<string, string>> = Object.freeze({
  gpt: "GPT",
  glm: "GLM",
  oss: "OSS",
  ai: "AI",
});

/** HTML entities escaped by esc(); order doesn't matter, each is independent. */
const ESCAPE_MAP: Readonly<Record<string, string>> = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});

/** Escape text for interpolation into the menu item's innerHTML. */
export function esc(text: unknown): string {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

/**
 * Beautify a raw model-config slug for display only (the id sent to the
 * backend is never touched): drop a `provider/` route prefix, drop an
 * 8-digit date tail, join version-number segments with joinVersionDigits
 * (same rule as the model picker), and title-case each segment except
 * known acronyms and segments that start with a digit.
 * `mm/aws-quick/claude-opus-4-6-20260514` -> `Claude Opus 4.6`.
 */
export function modelLabel(slug: string | null | undefined): string {
  const base = String(slug || "")
    .trim()
    .split("/")
    .at(-1);
  if (!base) {
    return "";
  }
  const parts = base
    .replace(/-\d{8}$/, "")
    .split("-")
    .filter(Boolean);
  const merged = joinVersionDigits(parts);
  return merged
    .map((part) =>
      /^\d/.test(part)
        ? part
        : ACRONYM[part.toLowerCase()] || part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join(" ")
    .trim();
}

/** An engine row's switch target, as surfaced in the `pk-eng-upstream` event detail. */
export interface UpstreamRow {
  id: string;
  driver?: string | null;
  upstream?: string | null;
  switchable?: { to?: string | null; why?: string | null } | null;
}

export type UpstreamMenuAction =
  | { kind: "back-to-own"; targetId: string }
  | { kind: "switch"; targetId: string; targetReady: boolean }
  | { kind: "disabled"; why: string }
  | { kind: "none" };

/**
 * Decide what (if anything) the upstream menu row should do for `row`,
 * mirroring the `pk-eng-upstream` listener's branching:
 * 1. The gateway-served row itself (`upstream === "pinkie"`) gets a
 *    "switch back to my own account" row pointing at its own driver row,
 *    if that row is present in `rows`.
 * 2. A row with a configured switch target (`switchable.to`) gets a
 *    "switch to the gateway model" row; `targetReady` says whether that
 *    target row currently exists in `rows` (the injection shows a
 *    "not ready yet" note when it doesn't, but still lets the user go).
 * 3. A row that can't switch, but has a reason (`switchable.why`), is shown
 *    disabled with that reason.
 * 4. Otherwise (no switch target and no reason -- an older engine list with
 *    no `switchable` at all) there is nothing to show: never guess.
 */
export function decideUpstreamAction(
  row: UpstreamRow,
  rows: readonly UpstreamRow[],
): UpstreamMenuAction {
  if (row.upstream === "pinkie") {
    const own = rows.find((other) => other.id === row.driver);
    return own ? { kind: "back-to-own", targetId: own.id } : { kind: "none" };
  }
  const { to, why } = row.switchable || {};
  if (to) {
    const target = rows.find((other) => other.id === to);
    return { kind: "switch", targetId: to, targetReady: Boolean(target) };
  }
  if (why) {
    return { kind: "disabled", why };
  }
  return { kind: "none" };
}
