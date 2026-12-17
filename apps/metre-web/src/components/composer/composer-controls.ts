// Pure state for the K8-3 composer control bar's Baton/Virtuoso hands-off
// switch and the send/stop/skip/queue key semantics (#839 slice 2, K8-3
// composer). No DOM, no Lit -- the component layer is a thin render shim
// over this module, same split as composer-tempo.ts.

/** Hands-off degree for the engine's turn-taking: full manual vs full autonomy. */
export type HandsOffMode = "baton" | "virtuoso";

/** Chinese label per hands-off mode, for the engine chip. */
export const HANDS_OFF_LABEL: Readonly<Record<HandsOffMode, string>> = Object.freeze({
  baton: "指挥棒",
  virtuoso: "独奏家",
});

/** Default hands-off modes supported when an engine has no narrower entry below. */
const DEFAULT_HANDS_OFF_SUPPORT: readonly HandsOffMode[] = Object.freeze(["baton", "virtuoso"]);

/**
 * Per-engine hands-off support. Antigravity does not support an unsupervised
 * policy tier and must never expose "virtuoso" in its engine chip -- not
 * even disabled, per the K8-3 design doc §4 PR-3 red line.
 */
export const ENGINE_HANDS_OFF_SUPPORT: Readonly<Record<string, readonly HandsOffMode[]>> =
  Object.freeze({
    antigravity: Object.freeze<HandsOffMode[]>(["baton"]),
  });

/** The hands-off modes a given engine's chip is allowed to render. */
export function supportedHandsOffModes(engineId: string): readonly HandsOffMode[] {
  return ENGINE_HANDS_OFF_SUPPORT[engineId] ?? DEFAULT_HANDS_OFF_SUPPORT;
}

/** Clamp a requested mode down to one the engine actually supports. */
export function clampHandsOffMode(engineId: string, mode: HandsOffMode): HandsOffMode {
  const supported = supportedHandsOffModes(engineId);
  return supported.includes(mode) ? mode : supported[0]!;
}

import type { SendKeyPreference } from "../settings/settings-store.ts";

/** The two fields a keydown handler needs to tell real input from IME composition. */
export interface SendKeyEvent {
  readonly isComposing: boolean;
  readonly keyCode: number;
}

/** Keydown fields needed to evaluate the user's `sendKey` preference cleanly. */
export interface ComposerKeydownLike extends SendKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey?: boolean;
}

/**
 * True only for a genuine Enter submit, never mid-IME-composition. Some
 * IMEs fire isComposing=false on the committing keydown but still report
 * keyCode 229 for it, so both checks are required (matches the documented
 * `!event.isComposing && event.keyCode !== 229` contract).
 */
export function isSendableKeydown(event: SendKeyEvent): boolean {
  return !event.isComposing && event.keyCode !== 229;
}

/**
 * Resolves whether a keydown should trigger composer submission under the
 * active `sendKey` preference (`"enter"` vs `"modifier-enter"`), always
 * guarding against IME composition.
 */
export function isComposerSubmitKeydown(
  event: ComposerKeydownLike,
  sendKey: SendKeyPreference = "enter",
): boolean {
  if (event.key !== "Enter" || event.altKey === true || !isSendableKeydown(event)) {
    return false;
  }
  if (sendKey === "modifier-enter") {
    return (event.ctrlKey || event.metaKey) && !event.shiftKey;
  }
  return !event.shiftKey;
}

/** Whether the composer is mid-turn (engine running) or free to send immediately. */
export type ComposerRunState = "idle" | "running";

export type SubmitAction = { readonly kind: "send" } | { readonly kind: "enqueue" };

/** While running, a validated submit enqueues instead of sending immediately. */
export function composerSubmitAction(runState: ComposerRunState): SubmitAction {
  return runState === "running" ? { kind: "enqueue" } : { kind: "send" };
}

/** Double-Esc-to-clear window, per the documented idle-state contract. */
export const DOUBLE_ESC_CLEAR_WINDOW_MS = 500;

export type EscAction =
  | { readonly kind: "stop" }
  | { readonly kind: "arm"; readonly armedAt: number }
  | { readonly kind: "clear" };

export interface EscState {
  readonly runState: ComposerRunState;
  /** Timestamp (ms) of the first idle-state Esc, or null if none is armed. */
  readonly armedAt: number | null;
}

/**
 * Esc behaviour per the documented state machine:
 * - running: a single Esc stops the current turn -- no double-tap, so the
 *   user can always kill a runaway turn with one keystroke.
 * - idle: the first Esc arms a 500ms window; a second Esc inside that
 *   window clears the input. An Esc after the window (or with nothing
 *   armed yet) re-arms rather than clearing, so a stray earlier tap can't
 *   make a much-later Esc wipe the draft.
 */
export function composerEscAction(state: EscState, now: number): EscAction {
  if (state.runState === "running") {
    return { kind: "stop" };
  }
  if (state.armedAt !== null && now >= state.armedAt && now - state.armedAt <= DOUBLE_ESC_CLEAR_WINDOW_MS) {
    return { kind: "clear" };
  }
  return { kind: "arm", armedAt: now };
}

/** The armedAt a component should store after applying an EscAction. */
export function nextEscArmedAt(action: EscAction): number | null {
  return action.kind === "arm" ? action.armedAt : null;
}
