/**
 * K6-15 first-person boot: native replacement for super-pinkie
 * `ui/injections/laolao-first-person.js`.
 *
 * Shows Pinkie's first-person "我" as "碧琪" in the app's own chat window by
 * rewriting only text-node values (the transcript, copied raw text and the next
 * model turn are untouched). The pure rules live in `first-person.ts` /
 * `first-person-controller.ts`; this file supplies the DOM side: the ancestry
 * facts for a text node (speech region, skipped elements, tool groups, draft
 * between rules, path-like links), a TreeWalker pass over added subtrees, and
 * the watcher. The watcher uses the shared `window.Pinkie.domWatch` observer
 * (no private MutationObserver); until `openclaw-app` exists it polls.
 *
 * Bridge kept for legacy callers: `window.__pinkieFirstPerson = {render,
 * renderTree}` (+ `Pinkie.firstPerson`). Inert when a legacy injection owns it.
 */
import {
  createFirstPersonController,
  isPathLikeLinkText,
  type FirstPersonScope,
} from "./first-person-controller.ts";
import { renderFirstPerson } from "./first-person.ts";

export const FIRST_PERSON_SPEECH = ".chat-group.assistant, .chat-timeline-text-row";
const TOOL_GROUP = ".chat-group.tool";
const TEXT_ROW = ".chat-timeline-text-row";
export const FIRST_PERSON_SKIP = [
  "pre",
  "code",
  "kbd",
  "samp",
  "textarea",
  "input",
  "select",
  "option",
  "script",
  "style",
  "blockquote",
  "button",
  '[role="button"]',
  '[contenteditable="true"]',
  '[contenteditable=""]',
  ".katex",
  "math",
  "svg",
  ".cm-editor",
  ".cm-preview",
  ".chat-tool-card",
  ".chat-tool-msg-summary",
  ".chat-timeline-tool-row",
  ".chat-assistant-attachment-card",
  ".chat-sender-name",
  ".cle-status",
  ".cle-args",
  ".cle-run",
  '[data-pinkie-first-person="off"]',
].join(", ");

export type FirstPersonBridge = {
  render: (value: unknown) => unknown;
  renderTree: (root: Node | null | undefined) => void;
};

type DomWatchLike = {
  createObserver?: (callback: MutationCallback) => {
    watch: (t: Node, o?: MutationObserverInit) => void;
  };
};

type FpTarget = Record<string, unknown> & {
  document?: Document;
  Pinkie?: { domWatch?: DomWatchLike };
  addEventListener?: (type: string, listener: () => void) => void;
  setInterval?: (handler: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
};

/** Mirrors the injection's `betweenRules(el)`: drafted text between two HRs. */
function betweenRules(start: Element): boolean {
  let el: Element | null = start;
  for (let depth = 0; el && depth < 6 && !el.matches(FIRST_PERSON_SPEECH); depth += 1) {
    let before = el.previousElementSibling;
    while (before && before.tagName !== "HR") {
      before = before.previousElementSibling;
    }
    if (before) {
      let after = el.nextElementSibling;
      while (after && after.tagName !== "HR") {
        after = after.nextElementSibling;
      }
      if (after) {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

/** Ancestry facts for a text node, in the controller's vocabulary. */
export function firstPersonScopeOf(node: Node, mode: string | undefined): FirstPersonScope {
  const parent = node.parentElement;
  if (!parent) {
    return {
      mode,
      inSpeech: false,
      inSkippedElement: false,
      inToolGroupWithoutTextRow: false,
      betweenRules: false,
      pathLikeLink: false,
    };
  }
  const link = parent.closest("a");
  return {
    mode,
    inSpeech: parent.closest(FIRST_PERSON_SPEECH) !== null,
    inSkippedElement: parent.closest(FIRST_PERSON_SKIP) !== null,
    inToolGroupWithoutTextRow:
      parent.closest(TOOL_GROUP) !== null && parent.closest(TEXT_ROW) === null,
    betweenRules: betweenRules(parent),
    pathLikeLink: link !== null && isPathLikeLinkText(link.textContent || ""),
  };
}

export type FirstPersonBoot = {
  bridge: FirstPersonBridge;
  /** Test hook: run the "wait for openclaw-app" check once. */
  tryWatch: () => boolean;
  dispose: () => void;
};

/** Installs the renderer. Returns null without a document or when legacy owns it. */
export function installFirstPerson(
  target: FpTarget = globalThis as unknown as FpTarget,
): FirstPersonBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, "__pinkieFirstPerson")) {
    return null;
  }
  const controller = createFirstPersonController();
  const renderedNodes = new Map<Node, { from: string; to: string }>();
  const mode = (): string | undefined =>
    doc.documentElement.getAttribute("data-laolao-mode") ?? undefined;
  const isMetre = (): boolean => mode() === "metre";

  const renderText = (node: Node): void => {
    if (isMetre()) {
      return;
    }
    const value = node.nodeValue;
    const previous = renderedNodes.get(node);
    if (previous) {
      // Ignore our own mutation. Any other value replaces the source, even plain text.
      if (value === previous.to) {
        return;
      }
      renderedNodes.delete(node);
    }
    if (!value || !value.includes("我")) {
      return;
    }
    const decision = controller.plan(value, firstPersonScopeOf(node, mode()));
    if (decision.apply) {
      renderedNodes.set(node, { from: value, to: decision.text });
      node.nodeValue = decision.text;
    }
  };

  const renderTree = (root: Node | null | undefined): void => {
    if (!root || isMetre()) {
      return;
    }
    if (root.nodeType === Node.TEXT_NODE) {
      renderText(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }
    // Most added subtrees (tool output, sidebar, settings) hold no "我"; test
    // textContent first so we skip walking their text nodes.
    if (!(root.textContent || "").includes("我")) {
      return;
    }
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      renderText(node);
      node = walker.nextNode();
    }
  };

  const threadRoot = (): HTMLElement | null =>
    doc.querySelector<HTMLElement>("openclaw-app") ??
    doc.querySelector<HTMLElement>("#openclaw-mount-fallback");
  const deskChat = (): HTMLElement | null => doc.getElementById("pinkie-desk-chat");

  const watch = (root: HTMLElement | null): boolean => {
    if (!root || root.dataset.pinkieFirstPersonWatch === "1") {
      return false;
    }
    root.dataset.pinkieFirstPersonWatch = "1";
    renderTree(root);
    target.Pinkie?.domWatch
      ?.createObserver?.((records) => {
        for (const record of records) {
          if (record.type === "characterData") {
            renderText(record.target);
          } else {
            for (const node of record.addedNodes) {
              renderTree(node);
            }
          }
        }
      })
      .watch(root, { childList: true, characterData: true });
    return true;
  };

  let waiter: unknown = null;
  const tryWatch = (): boolean => {
    const watched = watch(threadRoot());
    if (watched && waiter !== null) {
      target.clearInterval?.(waiter);
      waiter = null;
    }
    return watched;
  };

  const start = (): void => {
    // openclaw-app may not be mounted yet: poll lightly until it appears.
    if (!tryWatch() && !threadRoot()?.dataset.pinkieFirstPersonWatch) {
      waiter = target.setInterval?.(tryWatch, 250) ?? null;
    }
    // The study desk's own chat sits on <body>, outside openclaw-app; it emits
    // this event after every full re-render.
    target.addEventListener?.("pinkie:desk-conversation-rendered", () => renderTree(deskChat()));
    renderTree(deskChat());
  };

  target.addEventListener?.("laolao:modechange", () => {
    if (isMetre()) {
      for (const [node, change] of renderedNodes) {
        if (node.isConnected && node.nodeValue === change.to) {
          node.nodeValue = change.from;
        }
      }
      renderedNodes.clear();
      return;
    }
    renderTree(threadRoot());
    renderTree(deskChat());
  });

  const bridge: FirstPersonBridge = { render: renderFirstPerson, renderTree };
  Object.defineProperty(target, "__pinkieFirstPerson", {
    value: bridge,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing === null || existing === undefined || typeof existing === "object") {
    const pinkie = existing ?? {};
    if (pinkie !== existing) {
      target.Pinkie = pinkie as never;
    }
    if (!Object.hasOwn(pinkie, "firstPerson")) {
      Object.defineProperty(pinkie, "firstPerson", {
        value: bridge,
        enumerable: true,
        configurable: true,
      });
    }
  }

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
  return {
    bridge,
    tryWatch,
    dispose: () => {
      if (waiter !== null) {
        target.clearInterval?.(waiter);
        waiter = null;
      }
    },
  };
}
