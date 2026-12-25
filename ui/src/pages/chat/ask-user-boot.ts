/**
 * K6 ask-user compat bridge: native replacement for the `window.__laolaoAskUser`
 * global that super-pinkie `ui/injections/laolao-ask-user.js` publishes.
 *
 * The question card itself is already native (#93: `ask-user-controller.ts` +
 * `components/ask-user-card.ts`, owned by chat-pane). What was left behind is
 * the global: `laolao-native.js` still calls
 * `window.__laolaoAskUser.parseRecord(text)` to put the pending question into
 * its run notification. This boot publishes the same shape
 * (`{show, close, parseRecord, current}`) so the legacy file can be deleted.
 *
 * - `parseRecord` is the native `parseAskRecord` (same marker / JSON / ≥2 options rule).
 * - `show` / `close` / `current` forward to the chat-pane controller that is
 *   currently attached (`attachAskUserController`); with none attached they are
 *   no-ops / `null`, like the injection before its first card.
 * - Inert while the legacy injection owns `window.__laolaoAskUser` (it runs in
 *   `<head>`, before this boot), so the two never both answer the global.
 * - No DOM, no observers, no timers.
 */
import type { AskUserControllerApi } from "./ask-user-controller.ts";
import { parseAskRecord, type AskUserRecord } from "./ask-user-helpers.ts";

export const ASK_USER_GLOBAL = "__laolaoAskUser";

export type AskUserCloseReason = "answered" | "dismiss" | "switch";

export type AskUserCurrent = AskUserRecord & { sessionKey: string };

export type AskUserBridge = {
  show: (record: AskUserRecord) => void;
  close: (reason?: AskUserCloseReason) => void;
  parseRecord: (text: unknown) => AskUserRecord | null;
  readonly current: AskUserCurrent | null;
};

type AttachedController = {
  api: Pick<AskUserControllerApi, "show" | "close" | "getSnapshot">;
  getSessionKey: () => string;
};

let attached: AttachedController | null = null;

/**
 * Called by chat-pane when it creates its ask-user controller. Returns the
 * detach function for its cleanup; detaching a controller that has since been
 * replaced is a no-op.
 */
export function attachAskUserController(
  api: AttachedController["api"],
  getSessionKey: () => string = () => "",
): () => void {
  const entry: AttachedController = { api, getSessionKey };
  attached = entry;
  return () => {
    if (attached === entry) {
      attached = null;
    }
  };
}

export function createAskUserBridge(): AskUserBridge {
  return {
    show: (record) => {
      const valid = parseAskRecordLike(record);
      if (valid) {
        attached?.api.show(valid);
      }
    },
    close: (reason = "dismiss") => {
      attached?.api.close(reason);
    },
    parseRecord: (text) => parseAskRecord(text),
    get current() {
      const entry = attached;
      const card = entry?.api.getSnapshot().card;
      if (!entry || !card || (entry.getSessionKey() && card.sessionKey !== entry.getSessionKey())) {
        return null;
      }
      return { ...card.record, sessionKey: card.sessionKey };
    },
  };
}

/** Same acceptance rule as `parseAskRecord`, for records handed in as objects. */
function parseAskRecordLike(record: unknown): AskUserRecord | null {
  if (
    record &&
    typeof record === "object" &&
    typeof (record as { question?: unknown }).question === "string" &&
    Array.isArray((record as { options?: unknown }).options) &&
    (record as { options: unknown[] }).options.length >= 2
  ) {
    return record as AskUserRecord;
  }
  return null;
}

type BridgeTarget = Record<string, unknown>;

/**
 * Publish `window.__laolaoAskUser`. Returns the bridge, or `null` when the
 * global is already owned (legacy injection, or a second boot).
 */
export function installAskUserBridge(
  target: BridgeTarget = globalThis as unknown as BridgeTarget,
): AskUserBridge | null {
  if (target[ASK_USER_GLOBAL]) {
    return null;
  }
  const bridge = createAskUserBridge();
  target[ASK_USER_GLOBAL] = bridge;
  return bridge;
}

/** Test hook: forget the attached controller. */
export function resetAskUserBridgeForTest(): void {
  attached = null;
}
