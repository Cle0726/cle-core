/**
 * K6 biqi-notices boot: native replacement for super-pinkie
 * `ui/injections/laolao-biqi-notices.js`.
 *
 * Error / warning callouts, the chat pane's red banner and the gateway's
 * "⚠️ …" system bubbles are shown in Pinkie's own words; the original English
 * goes into a "原文" toggle at the end of the notice. Display only: message
 * data is never touched. The pure rules live in `biqi-notices.ts` and the
 * per-notice decision in `biqi-notices-controller.ts` (K6-15, #78); this file
 * supplies the DOM side: which nodes count as notices, rewriting their text
 * nodes, the toggle, and hiding a model-failure banner that only repeats the
 * failure card already in the chat. Styles are `styles/chat/biqi-notices.css`.
 *
 * Watching uses the shared `window.Pinkie.domWatch` observer (no private
 * MutationObserver). Bridges kept for legacy callers, same as the injection:
 * `window.__pinkieBiqiNotices` (the injection's own run-once guard, so a later
 * legacy copy stays inert) and `window.__pinkieBiqiTranslateNotice(raw,
 * {fallback})`. Inert when a legacy injection already owns the guard.
 */
import { createBiqiNoticesController } from "./biqi-notices-controller.ts";
import {
  isBiqiAgentFailedBubble,
  isBiqiFailureCardText,
  isBiqiModelFailure,
  isBiqiToolFailureNotice,
  isBiqiWarningBubble,
  translateBiqiNotice,
} from "./biqi-notices.ts";

export const BIQI_NOTICE_SELECTOR = [
  ".callout.danger",
  ".callout.warn",
  ".callout.warning",
  ".callout.error",
  ".update-banner",
  ".sw-action-toast",
  ".connection-banner__state",
  '[role="alert"]:not(.chat-bubble)',
].join(",");

/** Only real error boxes get the generic fallback line; other notices only matched rules. */
export const BIQI_ERROR_BOX =
  '.callout.danger:not(.update-banner), .callout.error, [role="alert"]:not(.update-banner, .callout.info)';

const BUBBLE = ".chat-group.assistant .chat-bubble[data-message-text]";
const CHAT_BANNER = "openclaw-chat-pane .callout.danger.callout--dismissible";
const RAW_PARTS = ".pinkie-biqi-notice-raw, .pinkie-biqi-notice-raw-toggle";
const TEXT_SKIP = `${RAW_PARTS}, button, a, code, pre, input, textarea`;
const FLUSH_DELAY_MS = 16;

const LEGACY_KEY = "__pinkieBiqiNotices";
const TRANSLATE_KEY = "__pinkieBiqiTranslateNotice";

type DomWatchLike = {
  createObserver?: (callback: MutationCallback) => {
    watch: (t: Node, o?: MutationObserverInit) => void;
    disconnect?: () => void;
  };
};

type BiqiTarget = Record<string, unknown> & {
  document?: Document;
  Pinkie?: { domWatch?: DomWatchLike };
  setTimeout?: (handler: () => void, ms: number) => unknown;
};

export type BiqiTranslateBridge = (raw: unknown, options?: { fallback?: boolean }) => string | null;

export type BiqiNoticesBoot = {
  /** Re-scan a subtree now (tests and late mounts). */
  scan: (root: Node | null | undefined) => void;
  translate: BiqiTranslateBridge;
  dispose: () => void;
};

/** Installs the notice rewriter. Returns null without a document or when legacy owns it. */
export function installBiqiNotices(
  target: BiqiTarget = globalThis as unknown as BiqiTarget,
): BiqiNoticesBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, LEGACY_KEY)) {
    return null;
  }
  const mode = (): string | undefined =>
    doc.documentElement.getAttribute("data-laolao-mode") ?? undefined;
  const controller = createBiqiNoticesController({ getMode: mode });

  const ownedRawParts = new WeakSet<Element>();
  const watchedTones = new WeakSet<Element>();
  const alertRewrites = new WeakMap<
    HTMLElement,
    {
      priorTitle: string | null;
      raw: string;
      edits: Map<Text, { original: string; written: string }>;
      undo: () => void;
    }
  >();

  // 「原文」按钮 + 折叠的原始报错，挂在提示框末尾（不插在 Lit 管理的文字中间）。
  const attachRaw = (host: Element, raw: string): void => {
    const toggle = host.querySelector(":scope > .pinkie-biqi-notice-raw-toggle");
    let box = host.querySelector<HTMLElement>(":scope > .pinkie-biqi-notice-raw");
    if (!toggle || !box) {
      const newToggle = doc.createElement("button");
      newToggle.type = "button";
      newToggle.className = "pinkie-biqi-notice-raw-toggle";
      newToggle.textContent = "原文";
      newToggle.setAttribute("aria-label", "显示原始报错");
      const newBox = doc.createElement("span");
      newBox.className = "pinkie-biqi-notice-raw";
      newBox.hidden = true;
      newToggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        newBox.hidden = !newBox.hidden;
        newToggle.textContent = newBox.hidden ? "原文" : "收起";
      });
      ownedRawParts.add(newToggle);
      ownedRawParts.add(newBox);
      host.append(newToggle, newBox);
      box = newBox;
    }
    if (box.textContent !== raw) {
      box.textContent = raw;
    }
  };

  const textNodesOf = (el: Element): Text[] => {
    const out: Text[] = [];
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest(TEXT_SKIP)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    let node = walker.nextNode();
    while (node) {
      if ((node.nodeValue ?? "").trim()) {
        out.push(node as Text);
      }
      node = walker.nextNode();
    }
    return out;
  };

  // 第一个文字节点放译文，其余清空；Lit 之后改写这些节点时，characterData 记录会再换一次。
  const rewrite = (el: HTMLElement, fallback: boolean, trackTone = false): void => {
    const nodes = textNodesOf(el);
    if (!nodes.length) {
      return;
    }
    const current = nodes
      .map((node) => node.nodeValue ?? "")
      .join("")
      .trim();
    if (el.dataset.pinkieBiqiSaid && current === el.dataset.pinkieBiqiSaid) {
      return;
    }
    const decision = controller.plan({
      key: "",
      rawText: current,
      kind: fallback ? "error" : "notice",
    });
    if (!decision.text) {
      delete el.dataset.pinkieBiqiSaid;
      return;
    }
    if (trackTone) {
      // Lit can reuse both the alert and its text nodes when only its tone changes.
      const previous = alertRewrites.get(el);
      const title = el.getAttribute("title");
      const priorTitle = previous && title === previous.raw ? previous.priorTitle : title;
      const edits = previous?.edits ?? new Map<Text, { original: string; written: string }>();
      // A later danger render may touch only some spans. Keep the other
      // edits until their host restores or removes them.
      for (const node of edits.keys()) {
        if (!el.contains(node)) {
          edits.delete(node);
        }
      }
      const translation = decision.text;
      nodes.forEach((node, i) => {
        const prior = edits.get(node);
        edits.set(node, {
          original: prior && node.data === prior.written ? prior.original : node.data,
          written: i === 0 ? translation : "",
        });
      });
      alertRewrites.set(el, {
        priorTitle,
        raw: decision.raw,
        edits,
        undo: () => {
          for (const [node, edit] of edits) {
            if (node.isConnected && el.contains(node) && node.data === edit.written) {
              node.data = edit.original;
            }
          }
          if (el.getAttribute("title") === decision.raw) {
            if (priorTitle === null) {
              el.removeAttribute("title");
            } else {
              el.setAttribute("title", priorTitle);
            }
          }
          for (const child of Array.from(el.children)) {
            if (ownedRawParts.has(child)) {
              child.remove();
            }
          }
          delete el.dataset.pinkieBiqiSaid;
          alertRewrites.delete(el);
        },
      });
    }
    nodes[0].nodeValue = decision.text;
    for (const node of nodes.slice(1)) {
      node.nodeValue = "";
    }
    el.dataset.pinkieBiqiSaid = decision.text;
    el.setAttribute("title", decision.raw);
    attachRaw(el, decision.raw);
  };

  // 模型调用失败时聊天里已有一张失败卡；顶部红横幅再报一遍就藏起来。断线等全局问题照常显示。
  const chatShowsFailure = (box: Element): boolean => {
    const pane = box.closest("openclaw-chat-pane") ?? doc;
    const groups = [...pane.querySelectorAll(".chat-thread-inner > .chat-group")];
    const last = groups.at(-1);
    return Boolean(
      last?.classList.contains("assistant") &&
      isBiqiFailureCardText(last.querySelector(".chat-bubble .chat-text")?.textContent ?? ""),
    );
  };
  const isChatErrorBanner = (box: Element): boolean =>
    box.matches(".callout.danger.callout--dismissible") &&
    box.closest("openclaw-chat-pane") !== null;

  const handleNotice = (box: Element): void => {
    if (box.closest('.chat-text, .chat-bubble, pre, code, [contenteditable="true"]')) {
      return;
    }
    const content = (box.querySelector(":scope > .callout__content") ?? box) as HTMLElement;
    const typedAlert = box.matches('.callout[role="alert"]');
    if (typedAlert && !watchedTones.has(box)) {
      // Observe tone changes only on these reusable callouts, not app-wide.
      watchedTones.add(box);
      observer?.watch(box, { attributes: true, attributeFilter: ["class"] });
    }
    const raw =
      box.getAttribute("title") || content.getAttribute("title") || content.textContent || "";
    const duplicate =
      isChatErrorBanner(box) &&
      (isBiqiToolFailureNotice(raw) || (isBiqiModelFailure(raw) && chatShowsFailure(box)));
    if (box.hasAttribute("data-pinkie-dup") !== duplicate) {
      box.toggleAttribute("data-pinkie-dup", duplicate);
    }
    if (typedAlert && box.matches(".info:not(.danger, .error)")) {
      alertRewrites.get(content)?.undo();
      return;
    }
    rewrite(content, box.matches(BIQI_ERROR_BOX), typedAlert);
  };

  // 网关代发的系统消息：只认「⚠️」开头的，不碰碧琪的正常回复。
  const handleBubble = (bubble: Element): void => {
    const raw = bubble.getAttribute("data-message-text") ?? "";
    if (!isBiqiWarningBubble(raw)) {
      return;
    }
    const text = bubble.querySelector<HTMLElement>(".chat-text");
    if (text) {
      rewrite(text, isBiqiAgentFailedBubble(raw));
    }
  };

  const scan = (root: Node | null | undefined): void => {
    if (!root || root.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    const el = root as Element;
    if (el.matches(BIQI_NOTICE_SELECTOR)) {
      handleNotice(el);
    }
    el.querySelectorAll(BIQI_NOTICE_SELECTOR).forEach(handleNotice);
    const bubbles = el.matches(BUBBLE) ? [el] : [];
    el.querySelectorAll(BUBBLE).forEach((bubble) => bubbles.push(bubble));
    bubbles.forEach(handleBubble);
    // 失败卡比横幅晚到（历史重载后才出现）：聊天里有新消息时，把聊天的错误横幅再看一遍。
    if (
      bubbles.length ||
      el.matches(".chat-group, .chat-thread-inner") ||
      el.querySelector(".chat-group")
    ) {
      doc.querySelectorAll(CHAT_BANNER).forEach(handleNotice);
    }
  };

  const ownerOf = (node: Node): Element | null => {
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    if (!el || el.closest(RAW_PARTS)) {
      return null;
    }
    return el.closest(BIQI_NOTICE_SELECTOR) ?? el.closest(BUBBLE);
  };

  let queued = new Set<Element>();
  let scheduled = false;
  const flush = (): void => {
    scheduled = false;
    const items = queued;
    queued = new Set();
    for (const el of items) {
      if (el.isConnected) {
        scan(el);
      }
    }
  };
  const queue = (el: Element | null): void => {
    if (!el) {
      return;
    }
    queued.add(el);
    if (!scheduled) {
      scheduled = true;
      (target.setTimeout ?? globalThis.setTimeout)(flush, FLUSH_DELAY_MS);
    }
  };

  const isRawPart = (node: Node): boolean =>
    node.nodeType === Node.ELEMENT_NODE &&
    ((node as Element).classList.contains("pinkie-biqi-notice-raw") ||
      (node as Element).classList.contains("pinkie-biqi-notice-raw-toggle"));

  let observer = target.Pinkie?.domWatch?.createObserver?.((records) => {
    for (const record of records) {
      if (record.type !== "childList") {
        queue(ownerOf(record.target));
        continue;
      }
      queue(ownerOf(record.target));
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && !isRawPart(node)) {
          queue(node as Element);
        } else if (node.nodeType === Node.TEXT_NODE) {
          queue(ownerOf(node));
        }
      }
    }
  });

  const start = (): void => {
    scan(doc.body);
    if (doc.body) {
      observer?.watch(doc.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["data-message-text"],
      });
    }
  };

  const translate: BiqiTranslateBridge = (raw, options = {}) =>
    translateBiqiNotice(raw, { mode: mode(), fallback: options.fallback ?? true });

  Object.defineProperty(target, LEGACY_KEY, {
    value: true,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  if (!Object.hasOwn(target, TRANSLATE_KEY)) {
    Object.defineProperty(target, TRANSLATE_KEY, {
      value: translate,
      writable: false,
      enumerable: true,
      configurable: true,
    });
  }

  if (doc.body) {
    start();
  } else {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  }
  return {
    scan,
    translate,
    dispose: () => {
      observer?.disconnect?.();
      observer = undefined;
    },
  };
}
