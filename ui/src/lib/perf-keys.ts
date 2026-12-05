/**
 * K6-17 perf: pure message-key normalization migrated from super-pinkie
 * `ui/injections/laolao-perf.js` (354 lines).
 *
 * The injection captures scroll anchors by message key so it can restore the
 * reader's position when Lit prepends/removes rows. Legacy bubble IDs end in a
 * position suffix that changes as tool rows enter the page; the message
 * timestamp does not. Only this stable-key derivation is pure, so it lives
 * here. The DOM scroll controller and the rest of laolao-perf.js stay with the
 * injection; cle-core's native virtualizer owns rows under its control.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

/** The injection's offscreen paint buffer in pixels. */
export const OFFSCREEN_BUFFER_PX = 1200;

const POSITION_SUFFIX = /^(msg:(?:user|assistant|system|tool):\d+):\d+$/;

export type MessageKeyInput = {
  /** The element's own data-message-id / data-pinkie-process / id. */
  own?: string | null;
  /** The nested message bubble's id (legacy bubble id may carry a position suffix). */
  nested?: string | null;
};

/**
 * Exact `keyFor()` semantics: prefer the element's own key; otherwise use the
 * nested message key, stripping only the legacy `:position` suffix on a
 * `msg:<role>:<timestamp>:<position>` id.
 */
export function normalizeMessageKey(input: MessageKeyInput): string {
  const own = input.own ?? "";
  if (own) {
    return own;
  }
  return (input.nested ?? "").replace(POSITION_SUFFIX, "$1");
}
