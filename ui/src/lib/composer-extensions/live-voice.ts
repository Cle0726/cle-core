/**
 * Live voice bridge for the chat composer.
 *
 * Speaks a freshly completed assistant reply, but only for a turn that was
 * sent via native dictation — a normally typed turn must stay silent. The
 * actual DOM watching (previously a page-global `MutationObserver`) now
 * lives with the host/gateway: it owns the observer and calls
 * `notifyMutations()` with the records it collected. This module only
 * decides, from those records, which assistant reply groups changed and
 * whether any of them are due to be read aloud.
 */

export interface RealtimeTalkBridge {
  speak(text: string): void;
  stop(): void;
}

export interface NativeDictationHost {
  stop(): void;
}

export interface LiveVoiceDeps {
  realtimeTalk: RealtimeTalkBridge;
  nativeDictation: NativeDictationHost;
  /**
   * Where the send / Enter / typing capture listeners and the composer, stop
   * button and reply lookups are scoped. Defaults to `document` (legacy
   * page-wide behaviour); a chat pane passes itself.
   */
  eventRoot?: Document | HTMLElement;
  /** When it returns false the controller arms nothing and speaks nothing. */
  isEnabled?: () => boolean;
}

/** Minimal shape of a DOM mutation record, supplied by the host's observer. */
export interface DomMutationLike {
  readonly target: Node;
  readonly addedNodes: ArrayLike<Node>;
}

export interface LiveVoiceController {
  /** Feed mutation records from a host/gateway-owned observer. */
  notifyMutations(records: readonly DomMutationLike[]): void;
  /**
   * Render-driven alternative to `notifyMutations`: call after the host
   * re-rendered. Free (returns immediately) unless a voiced turn is pending.
   */
  notifyRendered(root?: ParentNode): void;
  dispose(): void;
}

const ASSISTANT_GROUP_SELECTOR = ".chat-group.assistant";
const TEXTAREA_SELECTOR = ".agent-chat__composer-combobox textarea";
const SEND_BUTTON_SELECTOR =
  ".chat-send-btn:not(.chat-send-btn--stop):not(.chat-send-btn--voice):not(.chat-send-btn--laolao-dictation)";
const STOP_BUTTON_SELECTOR = ".agent-chat__composer-actions .chat-send-btn--stop";
const DICTATION_BUTTON_ID = "laolao-native-dictation";
const VOICE_DRAFT_EVENT = "laolao:dictation-draft";
const VOICE_DRAFT_DATASET_KEY = "laolaoVoiceDraft";

interface SpeechTrack {
  baseline: string;
  timer: number;
  spoken: boolean;
}

// Do not clone a reply just to remove code/tool output before speaking it. A
// normal typed turn never walks a reply at all (see processGroup below), and
// a voice turn only walks the one reply that is about to be read aloud.
export function cleanText(group: Element): string {
  const parts: string[] = [];
  group.querySelectorAll(".chat-text").forEach((container) => {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (node.parentElement?.closest("pre, code, .chat-tool-card, .chat-activity-group")) {
        continue;
      }
      parts.push(node.nodeValue || "");
    }
  });
  return parts
    .join("\n")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*`_~#[\]{}|]/g, "")
    .replace(/[,，]+/g, "，")
    .replace(/[;；]+/g, "；")
    .replace(/\r/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function sentenceHighlights(text: string): string {
  const sentences = text.match(/[^。！？!?]+[。！？!?]?/g) || [text];
  const picked: string[] = [];
  let length = 0;
  for (const sentence of sentences) {
    const next = sentence.trim();
    if (!next) {
      continue;
    }
    if (picked.length && length + next.length > 175) {
      break;
    }
    picked.push(next);
    length += next.length;
    if (picked.length >= 3 || length >= 125) {
      break;
    }
  }
  return picked.join("");
}

export function speechVersion(rawText: string): string {
  const normalized = rawText.replace(/\s+/g, " ").trim();
  if (normalized.length <= 230) {
    return normalized;
  }

  // Prefer a real list of points or an explicit conclusion. When neither is
  // present, taking the first complete thoughts is the least misleading
  // local fallback; the full answer remains available on screen.
  const bullets = rawText
    .split(/\n+/)
    .map((line) => line.trim().replace(/^(?:[-•*]|\d+[.、)）])\s*/, ""))
    .filter((line) => line.length >= 8)
    .filter((line) => !/^(?:备注|说明|补充|例子)[:：]?$/u.test(line));
  let highlights: string;
  if (bullets.length >= 2) {
    highlights = bullets.slice(0, 3).join("；");
  } else {
    const conclusion = normalized.match(
      /(?:先说结论|结论|总结|重点|建议|简而言之)\s*[:：]\s*([\s\S]+)/u,
    );
    highlights = sentenceHighlights(conclusion?.[1] || normalized);
  }
  highlights = highlights.slice(0, 190).replace(/[，；、\s]+$/u, "");
  return `这段有点长，碧琪只念重点：${highlights || "重点都在屏幕上啦，慢慢看！"}`;
}

// Only closest/matches (an allocation-free ancestor walk), never
// querySelectorAll: a subtree added in one mutation is covered by the
// record's own ancestor chain, and a whole group added at once is matched
// directly via `matches`.
function collectGroups(node: Node, groups: Set<Element>): void {
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!element) {
    return;
  }
  const own = element.closest(ASSISTANT_GROUP_SELECTOR);
  if (own) {
    groups.add(own);
  }
  if (element.matches?.(ASSISTANT_GROUP_SELECTOR)) {
    groups.add(element);
  }
}

export function createLiveVoiceController(deps: LiveVoiceDeps): LiveVoiceController {
  // Voice is intentionally opt-in per turn: a typed message stays silent;
  // only a draft filled by native dictation can arm spoken feedback.
  const tracks = new Map<Element, SpeechTrack>();
  const replyBaselines = new WeakMap<Element, string>();
  let waitingForVoiceReply = false;
  let dictationDraftReady = false;
  const root: Document | HTMLElement = deps.eventRoot ?? document;
  const enabled = (): boolean => deps.isEnabled?.() !== false;

  const say = (text: string): void => {
    const spoken = text.replace(/\s+/g, " ").trim();
    if (!spoken) {
      return;
    }
    deps.realtimeTalk.speak(spoken);
  };

  const stopSpeaking = (): void => {
    deps.realtimeTalk.stop();
  };

  const stopDictationBeforeSend = (): void => {
    const button = document.getElementById(DICTATION_BUTTON_ID);
    if (!button?.classList.contains("is-recording")) {
      return;
    }
    deps.nativeDictation.stop();
  };

  const cancelTracks = (): void => {
    tracks.forEach((track) => window.clearTimeout(track.timer));
    tracks.clear();
    stopSpeaking();
  };

  const replyHasFinished = (): boolean => !root.querySelector(STOP_BUTTON_SELECTOR);

  const scheduleSpeech = (group: Element, track: SpeechTrack): void => {
    window.clearTimeout(track.timer);
    track.timer = window.setTimeout(() => {
      // A session switch can remove a tracked DOM group while its timer is
      // pending. Never speak from a detached or different pane's reply.
      if (!enabled() || !group.isConnected || !root.contains(group)) {
        tracks.delete(group);
        return;
      }
      // The UI keeps a Stop button for the complete duration of a run. Wait
      // for that to disappear so a long response can be summarized before any
      // audio has started, rather than reading its first paragraph aloud.
      if (!replyHasFinished()) {
        scheduleSpeech(group, track);
        return;
      }
      if (track.spoken || !enabled()) {
        return;
      }
      const finalText = cleanText(group);
      const freshText = finalText.startsWith(track.baseline)
        ? finalText.slice(track.baseline.length).trim()
        : finalText;
      if (!freshText) {
        return;
      }
      track.spoken = true;
      say(speechVersion(freshText));
    }, 650);
  };

  const processGroup = (group: Element): void => {
    if (!root.contains(group) || !group.matches(ASSISTANT_GROUP_SELECTOR)) {
      return;
    }
    let track = tracks.get(group);
    // Normal typed chat must be completely silent and cheap: no DOM clone or
    // text walk for every streamed chunk unless this was an explicitly voiced
    // turn (or the one voiced reply is still waiting to be spoken).
    if (!track && !waitingForVoiceReply) {
      return;
    }
    const nextText = cleanText(group);
    if (!nextText) {
      return;
    }
    if (!track) {
      const baseline = replyBaselines.get(group) || "";
      if (baseline && nextText === baseline) {
        return;
      }
      track = { baseline: nextText.startsWith(baseline) ? baseline : "", timer: 0, spoken: false };
      tracks.set(group, track);
      waitingForVoiceReply = false;
    }
    scheduleSpeech(group, track);
  };

  const dirtyGroups = new Set<Element>();
  let processTimer = 0;
  const scheduleProcess = (): void => {
    if (processTimer) {
      return;
    }
    processTimer = window.setTimeout(() => {
      processTimer = 0;
      dirtyGroups.forEach((group) => {
        if (group.isConnected) {
          processGroup(group);
        }
      });
      dirtyGroups.clear();
    }, 300);
  };

  const armForReply = (fromVoice: boolean): void => {
    cancelTracks();
    waitingForVoiceReply = false;
    // A regular send must not snapshot every mounted assistant reply. Besides
    // being wasted work, a clone-per-group path would make long chats stutter
    // even though the user never asked for spoken feedback.
    if (!fromVoice) {
      return;
    }
    root.querySelectorAll(ASSISTANT_GROUP_SELECTOR).forEach((group) => {
      replyBaselines.set(group, cleanText(group));
    });
    waitingForVoiceReply = true;
  };

  const takeVoiceDraftFlag = (): boolean => {
    const input = root.querySelector<HTMLTextAreaElement>(TEXTAREA_SELECTOR);
    const fromVoice = dictationDraftReady || input?.dataset[VOICE_DRAFT_DATASET_KEY] === "1";
    dictationDraftReady = false;
    if (input) {
      delete input.dataset[VOICE_DRAFT_DATASET_KEY];
    }
    return fromVoice;
  };

  const onDictationDraft = (): void => {
    if (!enabled()) {
      return;
    }
    // The Mac bridge marks its textarea before broadcasting this window-wide
    // event. In split chat, only that pane may consume the voice draft. Keep
    // the old event-only fallback for a page with a single composer.
    const input = root.querySelector<HTMLTextAreaElement>(TEXTAREA_SELECTOR);
    dictationDraftReady =
      input?.dataset[VOICE_DRAFT_DATASET_KEY] === "1" ||
      Boolean(input && document.querySelectorAll(TEXTAREA_SELECTOR).length === 1);
  };

  const onComposerInput = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (event.isTrusted && target?.matches?.(TEXTAREA_SELECTOR)) {
      dictationDraftReady = false;
      delete target.dataset[VOICE_DRAFT_DATASET_KEY];
    }
  };

  const onPointerDown = (event: Event): void => {
    const target = event.target as Element | null;
    const button = target?.closest?.(SEND_BUTTON_SELECTOR) as HTMLButtonElement | null;
    if (!button || button.disabled || !enabled()) {
      return;
    }
    stopDictationBeforeSend();
    armForReply(takeVoiceDraftFlag());
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as Element | null;
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      !target?.matches?.(TEXTAREA_SELECTOR) ||
      !enabled()
    ) {
      return;
    }
    stopDictationBeforeSend();
    armForReply(takeVoiceDraftFlag());
  };

  window.addEventListener(VOICE_DRAFT_EVENT, onDictationDraft);
  root.addEventListener("input", onComposerInput as EventListener, true);
  root.addEventListener("pointerdown", onPointerDown as EventListener, true);
  root.addEventListener("keydown", onKeyDown as EventListener, true);

  const notifyMutations = (records: readonly DomMutationLike[]): void => {
    // Keep handling installed for the next native dictation send, but do
    // virtually no work while voice is unused — this is the common path.
    if (!waitingForVoiceReply && tracks.size === 0) {
      return;
    }
    for (const record of records) {
      collectGroups(record.target, dirtyGroups);
      Array.from(record.addedNodes).forEach((node) => collectGroups(node, dirtyGroups));
    }
    if (dirtyGroups.size) {
      scheduleProcess();
    }
  };

  const notifyRendered = (scope: ParentNode = root): void => {
    // Same cheap common path as notifyMutations: a typed turn does nothing.
    if (!waitingForVoiceReply && tracks.size === 0) {
      return;
    }
    // The voiced reply is the newest assistant group; groups already being
    // tracked keep streaming until spoken. No walk over the whole history.
    tracks.forEach((_track, group) => dirtyGroups.add(group));
    if (waitingForVoiceReply) {
      const groups = scope.querySelectorAll(ASSISTANT_GROUP_SELECTOR);
      const last = groups[groups.length - 1];
      if (last) {
        dirtyGroups.add(last);
      }
    }
    if (dirtyGroups.size) {
      scheduleProcess();
    }
  };

  const dispose = (): void => {
    window.removeEventListener(VOICE_DRAFT_EVENT, onDictationDraft);
    root.removeEventListener("input", onComposerInput as EventListener, true);
    root.removeEventListener("pointerdown", onPointerDown as EventListener, true);
    root.removeEventListener("keydown", onKeyDown as EventListener, true);
    if (processTimer) {
      window.clearTimeout(processTimer);
    }
    processTimer = 0;
    dirtyGroups.clear();
    cancelTracks();
  };

  return { notifyMutations, notifyRendered, dispose };
}
