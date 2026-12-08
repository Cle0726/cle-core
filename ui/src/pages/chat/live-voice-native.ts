/**
 * K6: native wiring of super-pinkie `ui/injections/laolao-live-voice.js`.
 *
 * Only a turn whose draft came from the native microphone is read aloud
 * (typed turns stay silent and cost nothing). The legacy injection listened on
 * `document` and ran a page-wide MutationObserver; natively the chat pane owns
 * it instead:
 *
 * - the send / Enter / typing capture listeners are scoped to the pane;
 * - the pane calls `notifyRendered()` after each render (no observer) — a
 *   no-op unless a voiced reply is pending;
 * - speech and "stop dictation" go to the same macOS bridges the injection
 *   used (`webkit.messageHandlers.laolaoLiveVoice` / `laolaoNativeDictation`).
 *
 * The legacy injection exposes no global, so it is detected by its own
 * `<script src="/laolao-live-voice.js">` tag; while it is on the page this
 * layer arms and speaks nothing, so a reply is never read twice. No globals.
 */

import {
  createLiveVoiceController,
  type LiveVoiceController,
  type LiveVoiceDeps,
} from "../../lib/composer-extensions/live-voice.ts";

type MessageHandler = { postMessage?: (message: unknown) => void };
type WebkitScope = { webkit?: { messageHandlers?: Record<string, MessageHandler | undefined> } };

const LEGACY_SCRIPT_SELECTOR = 'script[src*="laolao-live-voice.js"]';

/** True while the legacy `laolao-live-voice.js` injection is on the page. */
export function isLegacyLiveVoiceInstalled(doc: Pick<Document, "querySelector"> = document) {
  return Boolean(doc.querySelector(LEGACY_SCRIPT_SELECTOR));
}

function post(scope: object, handler: string, message: unknown): void {
  (scope as WebkitScope).webkit?.messageHandlers?.[handler]?.postMessage?.(message);
}

/** The injection's speech + dictation bridges, resolved at call time. */
export function webkitLiveVoiceBridges(
  scope: object = globalThis,
): Pick<LiveVoiceDeps, "realtimeTalk" | "nativeDictation"> {
  return {
    realtimeTalk: {
      speak: (text) => post(scope, "laolaoLiveVoice", { text }),
      stop: () => post(scope, "laolaoLiveVoice", { action: "stop" }),
    },
    nativeDictation: {
      stop: () => post(scope, "laolaoNativeDictation", { action: "stop" }),
    },
  };
}

export function createNativeLiveVoice(
  pane: HTMLElement,
  options: { scope?: object; doc?: Pick<Document, "querySelector"> } = {},
): LiveVoiceController {
  const scope = options.scope ?? globalThis;
  const doc = options.doc ?? document;
  return createLiveVoiceController({
    ...webkitLiveVoiceBridges(scope),
    eventRoot: pane,
    isEnabled: () => !isLegacyLiveVoiceInstalled(doc),
  });
}
