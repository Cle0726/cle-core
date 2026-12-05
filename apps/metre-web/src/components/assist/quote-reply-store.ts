// Quote-reply pill state (K8-3-FRONTEND-DESIGN.md §3.4 row 6 「引用回复
// pill」). At most one message can be quoted at a time -- quoting a second
// message replaces the pill rather than stacking, matching how a composer's
// reply-context affordance works in practice. Pure: no DOM, no timers.

export interface QuotedMessage {
  readonly messageId: string;
  /** Short excerpt shown inside the pill; callers truncate before storing. */
  readonly excerpt: string;
  readonly authorLabel?: string;
}

export type QuoteReplyState = QuotedMessage | null;

export const NO_QUOTED_REPLY: QuoteReplyState = null;

/** Attaches (or replaces) the quoted message shown as a pill above the composer. */
export function setQuotedReply(message: QuotedMessage): QuoteReplyState {
  return message;
}

/** Clears the pill -- used on explicit dismiss, Escape, or after the reply is sent. */
export function clearQuotedReply(): QuoteReplyState {
  return NO_QUOTED_REPLY;
}

export function hasQuotedReply(state: QuoteReplyState): boolean {
  return state !== null;
}

/**
 * Consumes the pending quote for a submitted reply: returns the quote that
 * was attached (or null if none was) together with the cleared next state,
 * so callers can send `{ quotedMessageId, text }` and reset the composer in
 * one step without reading stale state afterward.
 */
export function consumeQuotedReplyForSubmit(state: QuoteReplyState): {
  readonly quoted: QuotedMessage | null;
  readonly next: QuoteReplyState;
} {
  return { quoted: state, next: NO_QUOTED_REPLY };
}
