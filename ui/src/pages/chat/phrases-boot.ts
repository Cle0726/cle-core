// K6-14 phrases boot: DOM bootstrap for the pure localization engine in
// `./phrases.ts`, ported from super-pinkie `ui/injections/laolao-phrases.js`.
// This module owns the text-node walker, the Metre revert ledger, the
// incremental subtree observer (via `Pinkie.domWatch`) and the mode-change
// listener. Chat-specific projections live in `./phrases-chat-projection.ts`.

import { i18n } from "../../i18n/index.ts";
import { createPhrasesProjection, SIDEBAR_THEME_CONTROL } from "./phrases-chat-projection.ts";
import {
  FAILURE_SENTINEL,
  TOOL_LABELS,
  localizeLitLabel,
  localizedChromeValue,
  translateTextNode,
} from "./phrases.ts";

export interface InstallPhrasesOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface PinkiePhrasesApi {
  localizeWholePage: () => void;
  localizeAddedSubtree: (node: Node) => void;
  syncFailureCards: () => void;
}

export interface PhrasesBootHandle {
  publicApi: Readonly<PinkiePhrasesApi>;
  dispose: () => void;
}

type PhrasesProjection = ReturnType<typeof createPhrasesProjection>;
type ChatScope = NonNullable<ReturnType<PhrasesProjection["chatScopeFor"]>>;

interface DomWatchOptions {
  childList?: boolean;
  subtree?: boolean;
  characterData?: boolean;
  attributes?: boolean;
  attributeFilter?: string[];
}

interface DomWatchObserver {
  watch(target: Node, options: DomWatchOptions): unknown;
  disconnect?(): void;
}

interface DomWatch {
  createObserver(
    callback: (records: MutationRecord[]) => void,
  ): DomWatchObserver | null | undefined;
}

/** One ledger entry: the original value and the localized value we wrote. */
interface TranslatedValue {
  from: string | null;
  to: string;
}

const SHOW_TEXT = 0x4;
const LEDGER_PRUNE_THRESHOLD = 4000;
const CHAT_PROJECTION_DELAY_MS = 350;
const MODE_CHANGE_EVENT = "laolao:modechange";
const WATCH_MARKER = "data-pinkie-localized-watch";
// The legacy super-pinkie injection; when it is on the page it owns phrases.
const LEGACY_PHRASES_SCRIPT =
  'script[src*="/laolao-phrases.js"]:not([type="application/x-pinkie-legacy"])';
const WATCHED_ATTRIBUTES: readonly string[] = ["title", "aria-label", "alt", "placeholder"];

const PINKIE_WORDING = /碧琪|Pinkie/i;
const FALLBACK_NAME = /^(?:Assistant|助手|main|project|thinking|learning|unrestricted)$/i;
// Metre is not Pinkie: its bare agent id becomes its own name, never 碧琪.
const METRE_NAME = /^metre$/i;
const MODEL_STARTUP = /^正在启动模型(?:…|\.\.\.)?\s*(?:[·•]\s*)?(\d+)\s*秒$/;
const SENDER_NAME_SELECTOR =
  ".chat-group.assistant .chat-sender-name, .agent-chat__welcome h2, .dashboard-header__breadcrumb-context";
const PROTECTED_SELECTOR =
  "pre, code, textarea, input, select, [contenteditable='true'], .cm-preview, .chat-text, .chat-tool-card__detail, .chat-tool-msg-summary__names";
const FAILURE_QUOTE_SELECTOR = 'pre, code, blockquote, textarea, input, [contenteditable="true"]';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  (typeof value === "object" && value !== null) || typeof value === "function";

const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

const isTextNode = (node: Node): boolean => node.nodeType === node.TEXT_NODE;

function resolveDomWatch(ns: Record<string, unknown>): DomWatch | null {
  const candidate = ns.domWatch;
  if (!isRecord(candidate) || typeof candidate.createObserver !== "function") {
    return null;
  }
  return candidate as unknown as DomWatch;
}

/** Code, inputs and message bodies keep their text; MCP/debug chrome code is still chrome. */
function isProtectedContent(node: Node): boolean {
  const parent = node.parentElement;
  if (!parent?.closest(PROTECTED_SELECTOR)) {
    return false;
  }
  const inChatText = Boolean(parent.closest(".chat-text"));
  if (parent.tagName === "CODE" && parent.closest("openclaw-mcp-page, .mcp-page") && !inChatText) {
    return false;
  }
  if (parent.tagName === "PRE" && parent.closest("openclaw-debug-page") && !inChatText) {
    return false;
  }
  return true;
}

/**
 * Install the DOM localization layer once per window. Returns `null` when no
 * DOM is available or another copy (e.g. the legacy injection) already
 * published `Pinkie.phrases`, so the two never fight over the same nodes.
 */
export function installPhrases(options: InstallPhrasesOptions = {}): PhrasesBootHandle | null {
  const win =
    options.win ??
    (typeof window === "undefined"
      ? undefined
      : (window as unknown as Window & Record<string, unknown>));
  if (!win) {
    return null;
  }
  const doc = options.doc ?? win.document;
  if (!doc) {
    return null;
  }

  const existing = win.Pinkie;
  if (existing !== undefined && existing !== null && !isRecord(existing)) {
    return null;
  }
  const ns: Record<string, unknown> = isRecord(existing) ? existing : {};
  if (!isRecord(existing)) {
    win.Pinkie = ns;
  }
  if (ns.phrases) {
    return null;
  }
  const hasLegacyScript = (): boolean => Boolean(doc.querySelector(LEGACY_PHRASES_SCRIPT));
  if (doc.readyState === "complete" && hasLegacyScript()) {
    return null;
  }

  // Every localized text node / attribute remembers its original value so
  // entering Metre can put it back; detached nodes are pruned so a long
  // streaming chat cannot grow these maps without bound.
  const translatedNodes = new Map<Node, TranslatedValue>();
  const translatedAttributes = new Map<Element, Map<string, TranslatedValue>>();

  const isMetreMode = (): boolean =>
    doc.documentElement?.getAttribute("data-laolao-mode") === "metre";
  const blockedInMetre = (value: unknown): boolean =>
    isMetreMode() && PINKIE_WORDING.test(String(value ?? ""));

  const pruneTranslated = () => {
    for (const node of translatedNodes.keys()) {
      if (!node.isConnected) {
        translatedNodes.delete(node);
      }
    }
    for (const element of translatedAttributes.keys()) {
      if (!element.isConnected) {
        translatedAttributes.delete(element);
      }
    }
  };

  const setLocalizedText = (node: Node, value: string): void => {
    if (blockedInMetre(value) || node.nodeValue === value) {
      return;
    }
    if (translatedNodes.size > LEDGER_PRUNE_THRESHOLD) {
      pruneTranslated();
    }
    translatedNodes.set(node, {
      from: translatedNodes.get(node)?.from ?? node.nodeValue,
      to: value,
    });
    node.nodeValue = value;
  };

  const setLocalizedAttribute = (element: Element, name: string, value: string): void => {
    if (blockedInMetre(value)) {
      return;
    }
    const current = element.getAttribute(name);
    if (current === value) {
      return;
    }
    if (translatedAttributes.size > LEDGER_PRUNE_THRESHOLD) {
      pruneTranslated();
    }
    let values = translatedAttributes.get(element);
    if (!values) {
      values = new Map<string, TranslatedValue>();
      translatedAttributes.set(element, values);
    }
    values.set(name, { from: values.get(name)?.from ?? current, to: value });
    element.setAttribute(name, value);
  };

  const projection = createPhrasesProjection({
    win,
    doc,
    isMetreMode,
    blockedInMetre,
    setLocalizedText,
    setLocalizedAttribute,
  });

  const localizeText = (node: Node): void => {
    if (!isTextNode(node)) {
      return;
    }
    // Most text nodes are Lit template whitespace; none of them can match a
    // phrase, so skip them before every lookup.
    const value = node.nodeValue ?? "";
    const core = value.trim();
    if (!core) {
      return;
    }
    const parent = node.parentElement;

    const startup = core.match(MODEL_STARTUP);
    if (startup && parent && !isProtectedContent(node)) {
      const leading = value.match(/^\s*/)?.[0] ?? "";
      const trailing = value.match(/\s*$/)?.[0] ?? "";
      setLocalizedText(node, `${leading}碧琪正在把新模型请进派对… ${startup[1]}秒${trailing}`);
      parent.setAttribute("data-pinkie-model-startup", "true");
      setLocalizedAttribute(parent, "aria-label", `碧琪正在启动模型，已等待 ${startup[1]} 秒`);
      return;
    }

    // Only the exact, unquoted gateway failure in an assistant bubble. Never
    // translate a user's text, a code sample, or normal assistant prose.
    if (
      core === FAILURE_SENTINEL &&
      parent?.closest(".chat-group.assistant") &&
      !parent.closest(FAILURE_QUOTE_SELECTOR)
    ) {
      const text = parent.closest(".chat-text");
      const bubble = parent.closest(".chat-bubble");
      if (
        bubble &&
        (text?.textContent ?? "").trim() === FAILURE_SENTINEL &&
        bubble.getAttribute("data-message-text") === FAILURE_SENTINEL
      ) {
        // The exact-phrase table maps the sentinel to the Pinkie failure notice.
        const notice = localizedChromeValue(FAILURE_SENTINEL, bubble);
        setLocalizedText(node, value.replace(FAILURE_SENTINEL, notice));
        bubble.setAttribute("data-pinkie-runtime-error", "true");
        setLocalizedAttribute(bubble, "title", `系统运行提示；原始信息：${FAILURE_SENTINEL}`);
        return;
      }
    }

    const option = parent?.closest("select option");
    if (option) {
      const next = translateTextNode(value, option);
      if (next !== value) {
        setLocalizedText(node, next);
      }
      return;
    }

    if (isProtectedContent(node)) {
      return;
    }

    const litLabel = parent ? localizeLitLabel(core, parent) : null;
    if (litLabel !== null) {
      setLocalizedText(node, litLabel);
      return;
    }

    if (METRE_NAME.test(core) && core !== "Metre" && parent?.closest(SENDER_NAME_SELECTOR)) {
      setLocalizedText(node, value.replace(core, "Metre"));
      if (parent.hasAttribute("title")) {
        setLocalizedAttribute(parent, "title", "Metre");
      }
      return;
    }
    if (FALLBACK_NAME.test(core) && parent?.closest(SENDER_NAME_SELECTOR)) {
      setLocalizedText(node, value.replace(core, "碧琪"));
      if (parent.hasAttribute("title")) {
        setLocalizedAttribute(parent, "title", "碧琪");
      }
      return;
    }

    const localized = translateTextNode(value, parent);
    if (localized !== value) {
      setLocalizedText(node, localized);
    }
  };

  const localizeTree = (root: Node): void => {
    const walker = doc.createTreeWalker(root, SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      localizeText(node);
    }
  };

  // Keep every follow-up pass local to the newly changed subtree: one streamed
  // token must never make us revisit every mounted message and sidebar item.
  const localizeAddedSubtree = (node: Node): void => {
    if (isTextNode(node)) {
      localizeText(node);
      return;
    }
    if (!isElement(node)) {
      return;
    }
    localizeTree(node);
    projection.syncBrandChrome(node);
    projection.localizeToolActivity(node);
  };

  // The one full-body pass: at startup, and again only on a mode change.
  const localizeWholePage = (): void => {
    if (doc.body) {
      localizeTree(doc.body);
    }
    projection.syncBrandChrome(doc);
    projection.localizeToolActivity(doc);
  };

  const runChatProjection = (scope: ChatScope): void => {
    projection.syncFailureCards(scope);
    projection.hideInternalRecoveryTurns(scope);
    projection.syncFailureProjectionState(scope);
    projection.hideLegacyThinkPrefixes(scope);
  };

  let disposed = false;
  let activated = false;
  let publishedToolLabels: Record<string, string> | undefined;
  let ownsTitleWatch = false;
  let chatProjectionTimer = 0;
  let pendingChatScope: ChatScope | null = null;
  let watchedRoot: Element | null = null;
  let unsubscribeLocale: (() => void) | undefined;
  const observers: DomWatchObserver[] = [];

  // Failure/recovery state depends on message order, so it needs one small
  // chat-local pass. Only a chat mutation schedules it, coalesced while streaming.
  const scheduleChatProjection = (scope: ChatScope): void => {
    pendingChatScope = scope;
    if (chatProjectionTimer) {
      return;
    }
    chatProjectionTimer = win.setTimeout(() => {
      chatProjectionTimer = 0;
      const current = pendingChatScope?.isConnected ? pendingChatScope : projection.chatScopeFor();
      pendingChatScope = null;
      if (current && !disposed) {
        runChatProjection(current);
      }
    }, CHAT_PROJECTION_DELAY_MS);
  };

  const onMutations = (records: MutationRecord[]): void => {
    if (disposed) {
      return;
    }
    // Look the chat scope up at most once per batch.
    let chatScope: ChatScope | null | undefined;
    let chatChanged = false;
    const inChat = (node: Node): boolean => {
      if (chatScope === undefined) {
        chatScope = projection.chatScopeFor() ?? null;
      }
      return chatScope !== null && chatScope.contains(node);
    };
    for (const record of records) {
      if (record.type === "characterData") {
        localizeText(record.target);
      }
      if (
        record.type === "attributes" &&
        record.attributeName !== null &&
        WATCHED_ATTRIBUTES.includes(record.attributeName) &&
        isElement(record.target)
      ) {
        projection.syncBrandChrome(record.target);
      }
      if (!chatChanged && inChat(record.target)) {
        chatChanged = true;
      }
      for (const node of record.addedNodes) {
        localizeAddedSubtree(node);
        if (!chatChanged && inChat(node)) {
          chatChanged = true;
        }
      }
    }
    if (chatChanged && chatScope) {
      scheduleChatProjection(chatScope);
    }
  };

  const watchBrandTitle = (domWatch: DomWatch | null): void => {
    projection.syncBrandTitle();
    if (!doc.head || doc.head.dataset.pinkieBrandTitleWatch === "1") {
      return;
    }
    // Upstream replaces the entire title node after gateway readiness.
    // Keep the observer on the stable head, not the soon-detached title.
    const target = doc.head;
    if (!domWatch) {
      return;
    }
    const observer = domWatch.createObserver(() => {
      if (!disposed) {
        projection.syncBrandTitle();
      }
    });
    if (!observer || typeof observer.watch !== "function") {
      return;
    }
    doc.head.dataset.pinkieBrandTitleWatch = "1";
    ownsTitleWatch = true;
    observer.watch(target, { childList: true, characterData: true, subtree: true });
    observers.push(observer);
  };

  const start = (): void => {
    if (disposed) {
      return;
    }
    // One initial pass for already-mounted chrome; from here on only newly
    // added subtrees are touched. In Metre the setters drop 碧琪 wording.
    localizeWholePage();
    const initialChat = projection.chatScopeFor();
    if (initialChat) {
      runChatProjection(initialChat);
    }

    const domWatch = resolveDomWatch(ns);
    watchBrandTitle(domWatch);
    if (!domWatch) {
      return;
    }

    // openclaw-app is the stable application mount. Observing it keeps
    // portal/splash/background churn out of localization work.
    const appRoot =
      doc.querySelector("openclaw-app") ??
      doc.querySelector("#openclaw-mount-fallback") ??
      doc.body;
    if (!appRoot || appRoot.getAttribute(WATCH_MARKER) === "1") {
      return;
    }
    const observer = domWatch.createObserver(onMutations);
    if (!observer || typeof observer.watch !== "function") {
      return;
    }
    appRoot.setAttribute(WATCH_MARKER, "1");
    watchedRoot = appRoot;
    observer.watch(appRoot, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...WATCHED_ATTRIBUTES],
    });
    observers.push(observer);
  };

  // Entering Metre puts back every 碧琪/Pinkie value we wrote (unless the
  // app already replaced it), then re-runs the one full pass.
  const revertPinkieWording = (): void => {
    for (const [node, change] of translatedNodes) {
      if (!node.isConnected) {
        translatedNodes.delete(node);
        continue;
      }
      if (PINKIE_WORDING.test(change.to) && node.nodeValue === change.to) {
        node.nodeValue = change.from;
        translatedNodes.delete(node);
      }
    }
    for (const [element, attributes] of translatedAttributes) {
      if (!element.isConnected) {
        translatedAttributes.delete(element);
        continue;
      }
      for (const [name, change] of attributes) {
        if (!PINKIE_WORDING.test(change.to) || element.getAttribute(name) !== change.to) {
          continue;
        }
        if (change.from === null) {
          element.removeAttribute(name);
        } else {
          element.setAttribute(name, change.from);
        }
      }
    }
  };

  const onModeChange = (): void => {
    if (disposed) {
      return;
    }
    if (isMetreMode()) {
      revertPinkieWording();
    }
    localizeWholePage();
  };

  const publicApi: Readonly<PinkiePhrasesApi> = Object.freeze({
    localizeWholePage,
    localizeAddedSubtree,
    syncFailureCards: () => projection.syncFailureCards(),
  });
  // No side effects until the document is ready: the legacy injection may
  // still be on its way in, and if it shows up it keeps ownership.
  const activate = (): void => {
    if (disposed || activated || ns.phrases || hasLegacyScript()) {
      return;
    }
    activated = true;
    ns.phrases = publicApi;
    // The old CLE stage also reads this exact global. Leave an existing
    // owner alone, and permit the legacy script to take over later.
    if (win["__pinkieToolLabels"] === undefined) {
      publishedToolLabels = { ...TOOL_LABELS };
      win["__pinkieToolLabels"] = publishedToolLabels;
    }
    win.addEventListener(MODE_CHANGE_EVENT, onModeChange);
    // A resolved locale does not necessarily re-render the nested native
    // theme toggle, so refresh only its chrome (including the tooltip host).
    unsubscribeLocale = i18n.subscribe((locale) => {
      if (
        !disposed &&
        win.Pinkie === ns &&
        ns.phrases === publicApi &&
        (locale === "zh-CN" || locale === "zh-TW")
      ) {
        for (const control of doc.querySelectorAll(SIDEBAR_THEME_CONTROL)) {
          projection.syncBrandChrome(control);
        }
      }
    });
    start();
  };

  const onReady = (): void => {
    doc.removeEventListener("DOMContentLoaded", onReady);
    win.removeEventListener("load", onReady);
    activate();
  };

  if (doc.readyState === "complete") {
    activate();
  } else {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
    win.addEventListener("load", onReady, { once: true });
  }

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    doc.removeEventListener("DOMContentLoaded", onReady);
    win.removeEventListener("load", onReady);
    win.removeEventListener(MODE_CHANGE_EVENT, onModeChange);
    unsubscribeLocale?.();
    unsubscribeLocale = undefined;
    if (chatProjectionTimer) {
      win.clearTimeout(chatProjectionTimer);
    }
    chatProjectionTimer = 0;
    pendingChatScope = null;
    for (const observer of observers.splice(0)) {
      observer.disconnect?.();
    }
    watchedRoot?.removeAttribute(WATCH_MARKER);
    watchedRoot = null;
    if (ownsTitleWatch) {
      ownsTitleWatch = false;
      if (doc.head) {
        delete doc.head.dataset.pinkieBrandTitleWatch;
      }
    }
    translatedNodes.clear();
    translatedAttributes.clear();
    if (ns.phrases === publicApi) {
      delete ns.phrases;
    }
    if (publishedToolLabels && win["__pinkieToolLabels"] === publishedToolLabels) {
      delete win["__pinkieToolLabels"];
    }
  };

  return { publicApi, dispose };
}
