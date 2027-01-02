/**
 * K6-15b: runtime planner for 必奇提示.
 *
 * The injection rewrote notices with a MutationObserver on `document.body`.
 * No observer, no DOM mutation, no window global is created here: instead this
 * controller turns host-provided data (notice text, bubble text, banner class
 * names, failure-card text) into a plain list of decisions. The host applies
 * them to its own Lit- or imperative-managed nodes.
 */
import {
  cleanNoticeText,
  isBiqiAgentFailedBubble,
  isBiqiFailureCardText,
  isBiqiModelFailure,
  isBiqiToolFailureNotice,
  isBiqiWarningBubble,
  translateBiqiNotice,
  type BiqiTranslateOptions,
} from "./biqi-notices.ts";

export interface BiqiNoticeInput {
  /** Identity of the host element (the host maps this back to its own node). */
  key: string;
  /** Raw text of the notice element or the bubble's `data-message-text`. */
  rawText: string;
  /** Context: a generic notice, an error box (fallback allowed), or a warning bubble. */
  kind: "notice" | "error" | "bubble";
  /** Optional title attribute; used as the raw text source when present. */
  title?: string;
  /** True when this is the chat pane's dismissible danger banner. */
  isChatErrorBanner?: boolean;
}

export interface BiqiNoticeDecision {
  key: string;
  /** The replacement sentence, or null when nothing should change. */
  text: string | null;
  /** Cleaned original text for the "原文" toggle. */
  raw: string;
  /** Whether a redundant model-failure banner should be hidden. */
  hideDuplicate: boolean;
  /** Whether this bubble is an `Agent failed before reply` case. */
  agentFailed: boolean;
}

export interface BiqiNoticesControllerOptions {
  /** "metre" selects the plain voice; anything else the Pinkie voice. */
  getMode?: () => string | undefined;
}

export interface BiqiNoticesController {
  plan(input: BiqiNoticeInput): BiqiNoticeDecision;
  planAll(inputs: readonly BiqiNoticeInput[]): BiqiNoticeDecision[];
}

export function createBiqiNoticesController(
  options: BiqiNoticesControllerOptions = {},
): BiqiNoticesController {
  const plan = (input: BiqiNoticeInput): BiqiNoticeDecision => {
    const rawSource = input.title || input.rawText;
    const raw = cleanNoticeText(rawSource);
    const mode = options.getMode?.();
    // The injection only ever rewrites warning bubbles (⚠️ prefix).
    if (input.kind === "bubble" && !isBiqiWarningBubble(rawSource)) {
      return {
        key: input.key,
        text: null,
        raw,
        hideDuplicate: false,
        agentFailed: false,
      };
    }
    const translateOptions: BiqiTranslateOptions = {
      mode,
      fallback:
        input.kind === "error" || (input.kind === "bubble" && isBiqiAgentFailedBubble(rawSource)),
    };
    const text = translateBiqiNotice(rawSource, translateOptions);
    const hideDuplicate =
      Boolean(input.isChatErrorBanner) &&
      (isBiqiToolFailureNotice(raw) ||
        (isBiqiModelFailure(raw) && isBiqiFailureCardText(input.rawText)));
    return {
      key: input.key,
      text,
      raw,
      hideDuplicate,
      agentFailed: input.kind === "bubble" && isBiqiAgentFailedBubble(rawSource),
    };
  };

  return {
    plan,
    planAll: (inputs) => inputs.map(plan),
  };
}
