// K6-15 native run-notify pure engine. No DOM, no window globals, no timers.
// Migrated behavior contract from super-pinkie `ui/injections/laolao-run-notify.js`.

import { sliceUtf16Safe } from "@openclaw/normalization-core/utf16-slice";

export const RUN_NOTIFY_LONG_RUN_MS = 60_000;

export type RunNotifyOutcome = "done" | "error" | "ask";

export type RunNotifyPrefs = {
  list: boolean;
  title: boolean;
  system?: boolean;
};

export type NotifyPrefs = {
  done: boolean;
  waiting: boolean;
};

export type RunNotifyDecision = {
  list: "running" | "unread" | "attention" | null;
  title: string | null;
  attention: boolean;
  system: boolean;
};

export type DecideRunNotifyOptions = {
  outcome: RunNotifyOutcome;
  isVisible: boolean;
  isCurrent: boolean;
  durationMs: number;
  prefs?: Partial<RunNotifyPrefs>;
  notify?: Partial<NotifyPrefs>;
  already?: boolean;
};

const PREFIX: Record<RunNotifyOutcome, string> = {
  done: "✓ ",
  error: "! ",
  ask: "? ",
};

const MARK: Record<RunNotifyOutcome, "unread" | "attention"> = {
  done: "unread",
  error: "attention",
  ask: "attention",
};

const DEFAULT_PREFS: RunNotifyPrefs = { list: true, title: true, system: true };
const DEFAULT_NOTIFY: NotifyPrefs = { done: true, waiting: true };

export function readRunNotifyPrefs(raw: string | null): RunNotifyPrefs {
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    const value = parsed !== null && typeof parsed === "object" ? parsed : {};
    return {
      list: typeof value.list === "boolean" ? value.list : DEFAULT_PREFS.list,
      title: typeof value.title === "boolean" ? value.title : DEFAULT_PREFS.title,
      system: typeof value.system === "boolean" ? value.system : DEFAULT_PREFS.system,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function takeNotifyPrefs(
  value: unknown,
  previous: NotifyPrefs = DEFAULT_NOTIFY,
): NotifyPrefs {
  const notify =
    value !== null && typeof value === "object" ? (value as { notify?: unknown }).notify : null;
  if (notify === null || typeof notify !== "object") {
    return previous;
  }
  const n = notify as Record<string, unknown>;
  return { done: n.done !== false, waiting: n.waiting !== false };
}

/** The system-notification switch lives in pinkie.prefs.notify, not localStorage. */
export function systemNotifyWanted(
  outcome: RunNotifyOutcome,
  notify: Partial<NotifyPrefs> = DEFAULT_NOTIFY,
): boolean {
  return outcome === "ask" ? notify.waiting !== false : notify.done !== false;
}

/**
 * Which reminders one finished (or waiting) run gets.
 * Visible and looking at that session: nothing at all. Visible but another
 * session: only the list mark. Hidden: list + title + attention, and the
 * system notification only for asks or runs >= 60 seconds.
 */
export function decideRunNotify({
  outcome,
  isVisible,
  isCurrent,
  durationMs,
  prefs = DEFAULT_PREFS,
  notify = DEFAULT_NOTIFY,
  already = false,
}: DecideRunNotifyOptions): RunNotifyDecision {
  const none: RunNotifyDecision = { list: null, title: null, attention: false, system: false };
  if (already) {
    return none;
  }
  if (isVisible && isCurrent) {
    return none;
  }
  const list = prefs.list !== false ? MARK[outcome] || "unread" : null;
  if (isVisible) {
    return { ...none, list };
  }
  return {
    list,
    title: prefs.title !== false ? PREFIX[outcome] || PREFIX.done : null,
    attention: prefs.title !== false,
    system:
      systemNotifyWanted(outcome, notify) &&
      (outcome === "ask" || durationMs >= RUN_NOTIFY_LONG_RUN_MS),
  };
}

export function isRunNotifySessionKey(key: string): boolean {
  return (
    /^agent:(?:main|project|thinking|learning|unrestricted):/.test(key) && !/:subagent:/.test(key)
  );
}

export function stripTitlePrefix(title: string): string {
  return title.replace(/^[✓!?] /, "");
}

export function composeTitle(prefix: string, base: string): string {
  return prefix + base;
}

/** Body of the system notification: first sentence, no Markdown, at most 60 UTF-16 units. */
export function firstNotifySentence(text: string | null | undefined): string {
  const clean = String(text || "")
    .replace(/[`*_#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const match = /^(.+?[。！？!?](?=\s|[^。！？!?]|$))/.exec(clean);
  const sentence = (match ? match[1] : clean).trim();
  return sentence.length > 60 ? sliceUtf16Safe(sentence, 0, 59) + "…" : sentence;
}

export function notifyTextOf(message: unknown): string {
  if (!message || typeof message !== "object") {
    return "";
  }
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
  }
  return "";
}

export const RUN_NOTIFY_BODY = {
  done: (text: string | null | undefined) => firstNotifySentence(text) || "碧琪这一轮做完了",
  error: () => "碧琪这一轮没做完，回来看看吧",
  ask: (text: string | null | undefined) => firstNotifySentence(text) || "碧琪在等你点头",
} as const;

export type RunNotifyBodyKind = keyof typeof RUN_NOTIFY_BODY;
