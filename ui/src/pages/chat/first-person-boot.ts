/**
 * K6-15 first-person boot: native replacement for super-pinkie
 * `ui/injections/laolao-first-person.js`.
 *
 * Shows Pinkie's first-person "我" as "碧琪" in the app's own chat window by
 * rewriting only text-node values (the transcript, copied raw text and the next
 * model turn are untouched). The pure rules live in `first-person.ts` /
 * `first-person-controller.ts`; this file supplies the DOM side: the ancestry
 * facts for a text node (speech region, skipped elements, tool groups, draft
 * between rules, path-like links), and the watcher. The rules see one message
 * block at a time, not one text node, so a quote around bold text or a letter
 * spread over paragraphs is still recognised. The watcher uses the shared `window.Pinkie.domWatch` observer
 * (no private MutationObserver); until `openclaw-app` exists it polls.
 *
 * Bridge kept for legacy callers: `window.__pinkieFirstPerson = {render,
 * renderTree}` (+ `Pinkie.firstPerson`). Inert when a legacy injection owns it.
 */
import {
  isFirstPersonSpeech,
  isPathLikeLinkText,
  type FirstPersonScope,
} from "./first-person-controller.ts";
import { applyFirstPerson, planFirstPerson, renderFirstPerson } from "./first-person.ts";

export const FIRST_PERSON_SPEECH = ".chat-group.assistant, .chat-timeline-text-row";
const TOOL_GROUP = ".chat-group.tool";
const TEXT_ROW = ".chat-timeline-text-row";
/** The nearest of these holds one message block; the rules read it as a whole. */
const MESSAGE_BLOCK = ".chat-text, .chat-thinking, .chat-timeline-text-row, .chat-bubble";
/** Every step of a job sits in this one card, so the card itself is never read as one message. */
const PROCESS_CARD = ".chat-group--process";
const CODE_LIKE = "pre, code, kbd, samp, .katex, math, svg, .cm-editor, .cm-preview";
const PARAGRAPH = "p, h1, h2, h3, h4, h5, h6, ul, ol, table, blockquote, div, section, details";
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
function betweenRules(start: Element, ranges?: Map<Element, Set<Element>>): boolean {
  let el: Element | null = start;
  for (let depth = 0; el && depth < 6 && !el.matches(FIRST_PERSON_SPEECH); depth += 1) {
    // A long reply can have hundreds of siblings. Index large sibling lists
    // once per read, never across mutations. Only the first and last HR count.
    const parent: Element | null = el.parentElement;
    if (ranges && parent && parent.childElementCount >= 16) {
      let between = ranges.get(parent);
      if (!between) {
        between = new Set<Element>();
        const rules = parent.querySelectorAll(":scope > hr");
        if (rules.length >= 2) {
          let sibling = rules[0]!.nextElementSibling;
          while (sibling && sibling !== rules[rules.length - 1]) {
            between.add(sibling);
            sibling = sibling.nextElementSibling;
          }
        }
        ranges.set(parent, between);
      }
      if (between.has(el)) {
        return true;
      }
      el = parent;
      continue;
    }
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
export function firstPersonScopeOf(
  node: Node,
  mode: string | undefined,
  ranges?: Map<Element, Set<Element>>,
): FirstPersonScope {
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
    betweenRules: betweenRules(parent, ranges),
    pathLikeLink: link !== null && isPathLikeLinkText(link.textContent || ""),
  };
}

type BlockPart = { node: Text; start: number; value: string };

/**
 * Rebuilds a message block as markdown-like text, so the rules see the same
 * shape the model wrote (code, quote lines, rules, paragraphs). `sourceOf`
 * returns a node's text before any earlier rewrite.
 */
function readMessageBlock(
  block: Element,
  mode: string | undefined,
  sourceOf: (node: Text) => string,
): { source: string; parts: BlockPart[] } {
  const parts: BlockPart[] = [];
  const ranges = new Map<Element, Set<Element>>();
  let source = "";
  const newlines = (count: number): void => {
    if (!source) {
      return;
    }
    let have = 0;
    while (have < count && source[source.length - 1 - have] === "\n") {
      have += 1;
    }
    source += "\n".repeat(count - have);
  };
  const walk = (parent: Element): void => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const value = sourceOf(child as Text);
        // Only 我 can carry an edit. Keep the other text as context (quotes,
        // salutations and words may straddle nodes), without walking ancestors
        // and siblings for every cell of an already rendered table.
        if (!value.includes("我")) {
          source += value;
        } else if (isFirstPersonSpeech(firstPersonScopeOf(child, mode, ranges))) {
          parts.push({ node: child as Text, start: source.length, value });
          source += value;
        } else {
          source += value.replaceAll("我", "□");
        }
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) {
        continue;
      }
      const element = child as Element;
      if (element.tagName === "HR") {
        newlines(2);
        source += "---";
        newlines(2);
      } else if (element.tagName === "BR") {
        source += "\n";
      } else if (element.matches(CODE_LIKE)) {
        source += "`x`";
      } else if (element.tagName === "BLOCKQUOTE") {
        newlines(2);
        source += "> x";
        newlines(2);
      } else if (element.tagName === "A" && isPathLikeLinkText(element.textContent || "")) {
        source += "`x`";
      } else if (element.tagName === "LI" || element.tagName === "TR") {
        newlines(1);
        walk(element);
        newlines(1);
      } else if (element.matches(PARAGRAPH)) {
        newlines(2);
        walk(element);
        newlines(2);
      } else {
        walk(element);
      }
    }
  };
  walk(block);
  return { source, parts };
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
  // WeakMap prevents long streaming chats from retaining every detached Text
  // node forever in memory. Mode switches restore live nodes via tree walk.
  const renderedNodes = new WeakMap<Node, { from: string; to: string }>();
  // A displayed "碧琪" may stand for a raw "我". Never use visible text as
  // a negative test again for a block we have edited, even across mode changes.
  const rewrittenBlocks = new WeakSet<Element>();
  const mode = (): string | undefined =>
    doc.documentElement.getAttribute("data-laolao-mode") ?? undefined;
  const isMetre = (): boolean => mode() === "metre";

  /** The text a node had before our rewrite; forgets the record if the app replaced it. */
  const sourceOf = (node: Text): string => {
    const value = node.nodeValue ?? "";
    const previous = renderedNodes.get(node);
    if (previous) {
      if (value === previous.to) {
        return previous.from;
      }
      renderedNodes.delete(node);
    }
    return value;
  };

  const blockOf = (node: Node): Element | null => {
    const parent = node.parentElement;
    const speech = parent?.closest(FIRST_PERSON_SPEECH);
    if (!parent || !speech) {
      return null;
    }
    const block = parent.closest(MESSAGE_BLOCK);
    if (block && speech.contains(block)) {
      return block;
    }
    // A thought or a label in the process card stands alone. Reading the whole
    // card for each streamed letter made a long job slower with every step.
    return speech.matches(PROCESS_CARD) ? parent : speech;
  };

  const renderBlock = (block: Element): void => {
    // Streaming updates a small plain-text tail via characterData. A native
    // text check avoids reconstructing all stable Markdown paragraphs when
    // neither they nor the new tail have a possible edit.
    if (!rewrittenBlocks.has(block) && !block.textContent?.includes("我")) {
      return;
    }
    const { source, parts } = readMessageBlock(block, mode(), sourceOf);
    const edits = planFirstPerson(source);
    let next = 0;
    for (const { node, start, value } of parts) {
      while (next < edits.length && edits[next]!.at < start) {
        next += 1;
      }
      const own = [];
      for (let i = next; i < edits.length && edits[i]!.at < start + value.length; i += 1) {
        own.push({ at: edits[i]!.at - start, to: edits[i]!.to });
      }
      const shown = applyFirstPerson(value, own);
      if (shown === value) {
        renderedNodes.delete(node);
      } else {
        rewrittenBlocks.add(block);
        renderedNodes.set(node, { from: value, to: shown });
      }
      if (node.nodeValue !== shown) {
        node.nodeValue = shown;
      }
    }
  };

  const collectBlocks = (node: Node, blocks: Set<Element>, wholeView: boolean): void => {
    const add = (text: Node): void => {
      // On a whole-view refresh one candidate is enough to schedule its
      // complete block. Never apply this filter to deltas: a new "们" can
      // change an earlier "我" even though the new text contains no "我".
      if (wholeView && !text.nodeValue?.includes("我")) {
        return;
      }
      // Our own write: nothing new to read.
      if (renderedNodes.get(text)?.to === text.nodeValue) {
        return;
      }
      const block = blockOf(text);
      if (block) {
        blocks.add(block);
      }
    };
    if (node.nodeType === Node.TEXT_NODE) {
      add(node);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }
    // Most added subtrees (tool output, sidebar, settings) hold no "我"; test
    // textContent first so we skip walking their text nodes.
    if (!(node.textContent || "").includes("我")) {
      return;
    }
    const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();
    while (text) {
      add(text);
      text = walker.nextNode();
    }
  };

  const renderNodes = (nodes: Iterable<Node | null | undefined>, wholeView = false): void => {
    if (isMetre()) {
      for (const node of nodes) {
        if (node) {
          restoreTree(node);
        }
      }
      return;
    }
    const blocks = new Set<Element>();
    for (const node of nodes) {
      if (node) {
        collectBlocks(node, blocks, wholeView);
      }
    }
    for (const block of blocks) {
      renderBlock(block);
    }
  };

  const renderTree = (root: Node | null | undefined): void => renderNodes([root]);

  const threadRoot = (): HTMLElement | null =>
    doc.querySelector<HTMLElement>("openclaw-app") ??
    doc.querySelector<HTMLElement>("#openclaw-mount-fallback");
  const deskChat = (): HTMLElement | null => doc.getElementById("pinkie-desk-chat");

  const watch = (root: HTMLElement | null): boolean => {
    if (!root || root.dataset.pinkieFirstPersonWatch === "1") {
      return false;
    }
    root.dataset.pinkieFirstPersonWatch = "1";
    renderNodes([root], true);
    target.Pinkie?.domWatch
      ?.createObserver?.((records) => {
        const changed: Node[] = [];
        for (const record of records) {
          if (record.type === "characterData") {
            changed.push(record.target);
          } else {
            changed.push(...record.addedNodes);
          }
        }
        renderNodes(changed);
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

  const restoreTree = (root: Node | null | undefined): void => {
    if (!root) {
      return;
    }
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();
    while (text) {
      const change = renderedNodes.get(text);
      if (change) {
        if (text.nodeValue === change.to) {
          text.nodeValue = change.from;
        }
        renderedNodes.delete(text);
      }
      text = walker.nextNode();
    }
  };

  target.addEventListener?.("laolao:modechange", () => {
    if (isMetre()) {
      restoreTree(doc.body);
      return;
    }
    renderNodes([threadRoot(), deskChat()], true);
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
