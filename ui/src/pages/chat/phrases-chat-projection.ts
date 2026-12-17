// K6 phrases: chat-projection helpers ported from super-pinkie
// `ui/injections/laolao-phrases.js`. Unlike `./phrases.ts` this module touches
// the DOM, so every host object (window, document, the Metre gate and the
// restore-aware text/attribute setters) is injected by the caller. It never
// creates observers: callers decide when a scope needs to be re-projected.

import {
  FAILURE_SENTINEL,
  isInternalRecoveryTurn,
  localizedChromeLabel,
  resolveToolLabel,
  scrubBrand,
} from "./phrases.ts";

const FAILURE_NOTICE = "这次模型调用失败，碧琪暂时没能完成回复。";
const WATCHDOG_SENTINEL = "⁣";
// chat.history replaces a single message over 128 KB with this placeholder.
// In practice that is the internal "background task completed" turn that
// carries a generated image for the model; it is never the user's words.
const OVERSIZED_HISTORY_PLACEHOLDER = "[chat.history omitted: message too large]";
const RESTART_RECOVERY_NOTICE =
  "[System] Your previous turn was interrupted by a gateway restart while OpenClaw was waiting on tool/model work. Continue from the existing transcript and finish the interrupted response.";
const SESSION_FENCE_RECOVERY =
  /^(?:⚠️\s*)?Agent failed before reply:\s*(?:EmbeddedAttemptSessionTakeoverError:\s*)?session file changed while embedded prompt lock was released:/i;

const FAILURE_TITLE = `系统运行提示；原始信息：${FAILURE_SENTINEL}`;
const ASK_PINKIE_LABEL = "问问碧琪";
const TOOL_ACTIVITY_LABEL = "碧琪的工具小帮手行动记录";
const GATEWAY_TOKEN_LABEL = "C.le. 访问令牌（可选）";

const askAssistantLabel = /(?:Ask|询问|问问).*(?:OpenClaw|CLE\s*Kk|C\.le\.)/i;
// The compact toolbar gives the Home shortcut and the Ask shortcut a shared
// OpenClaw-flavoured title. The Home aria-label is the reliable difference,
// so explicitly keep it out of the branded Ask treatment.
const homeAssistantLabel = /(?:Home\s*智能体|与你的\s*Home|主页|首页|home\s+agent)/i;
const gatewayTokenPlaceholder = /OPENCLAW_GATEWAY_TOKEN(?:\s*[（(]可选[）)])?/g;
const legacyThinkPrefix = /^\[deep-think:(?:base|boost|full|marathon)\]\s*/i;

const CHAT_SCOPE_SELECTOR = ".chat-thread-inner, .chat-thread, .agent-chat";
const ASSISTANT_GROUP = ".chat-group.assistant";
const USER_GROUP = ".chat-group.user";
const RUNTIME_ERROR_BUBBLE = ".chat-bubble[data-pinkie-runtime-error]";
const GROUP_BUBBLES = ".chat-group-messages > .chat-bubble";
const ACTIVITY_LABEL = ".chat-activity-group__label";
const TOOL_SUMMARY_LABEL = ".chat-tool-msg-summary__label";

const INTERNAL_RECOVERY_MARKER = "data-pinkie-internal-recovery";
const INTERNAL_ONLY_MARKER = "data-pinkie-internal-only";
const RECOVERED_ERROR_MARKER = "data-pinkie-recovered-error";
const RECOVERY_NOTIFIED_MARKER = "data-pinkie-recovery-notified";

const BRANDED_ATTRIBUTES = ["title", "aria-label", "alt"] as const;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

/** Internal sentinels and notices the projection recognizes, kept verbatim. */
export const PROJECTION_TEXT = {
  failureNotice: FAILURE_NOTICE,
  watchdogSentinel: WATCHDOG_SENTINEL,
  oversizedHistoryPlaceholder: OVERSIZED_HISTORY_PLACEHOLDER,
  restartRecoveryNotice: RESTART_RECOVERY_NOTICE,
  sessionFenceRecovery: SESSION_FENCE_RECOVERY,
} as const;

export interface PhrasesProjectionDeps {
  win: Window & Record<string, unknown>;
  doc: Document;
  isMetreMode: () => boolean;
  blockedInMetre: (value: unknown) => boolean;
  setLocalizedText: (node: Text, value: string) => void;
  setLocalizedAttribute: (element: Element, name: string, value: string) => void;
}

export interface PhrasesProjectionHandle {
  chatScopeFor: (node?: Node | null) => ParentNode;
  syncBrandTitle: () => void;
  syncBrandChrome: (scope?: ParentNode) => void;
  syncFailureProjectionState: (scope?: ParentNode) => void;
  syncFailureCards: (scope?: ParentNode) => void;
  hideInternalRecoveryTurns: (scope?: ParentNode) => void;
  hideLegacyThinkPrefixes: (scope?: ParentNode) => void;
  localizeToolActivity: (root: Node) => void;
}

type HostCallback = (...args: readonly unknown[]) => unknown;
type TooltipHost = HTMLElement & { content?: string | null };
type FailureProjectionState = "unknown" | "unrecovered" | "clear";

const isCallback = (value: unknown): value is HostCallback => typeof value === "function";

const isElement = (node: Node | null | undefined): node is Element =>
  node?.nodeType === ELEMENT_NODE;

const isParentNode = (node: Node): node is ParentNode =>
  typeof (node as Partial<ParentNode>).querySelectorAll === "function";

function ownOrDescendants<E extends Element = HTMLElement>(
  scope: ParentNode | null | undefined,
  selector: string,
): E[] {
  if (!scope) {
    return [];
  }
  const own: E[] = isElement(scope) && scope.matches(selector) ? [scope as E] : [];
  return own.concat(Array.from(scope.querySelectorAll<E>(selector)));
}

// Assistant-side control text: everything isInternalRecoveryTurn knows except
// the two payloads that only ever arrive as user turns.
const isAssistantControlText = (raw: string): boolean =>
  raw !== RESTART_RECOVERY_NOTICE &&
  raw !== OVERSIZED_HISTORY_PLACEHOLDER &&
  isInternalRecoveryTurn(raw);

// User-side internal turns: the session-fence failure is an assistant reply.
const isUserInternalTurn = (raw: string): boolean =>
  !SESSION_FENCE_RECOVERY.test(raw) && isInternalRecoveryTurn(raw);

const conceal = (element: HTMLElement, marker: string): void => {
  element.hidden = true;
  element.setAttribute(marker, "true");
  element.style.setProperty("display", "none");
};

const reveal = (element: HTMLElement, marker: string): void => {
  element.hidden = false;
  element.style.removeProperty("display");
  element.removeAttribute(marker);
};

const hasTerminalReplyAfter = (
  group: HTMLElement | null,
  assistantGroups: readonly HTMLElement[],
): boolean => {
  const index = group ? assistantGroups.indexOf(group) : -1;
  return (
    index >= 0 &&
    assistantGroups.slice(index + 1).some((candidate) =>
      Array.from(candidate.querySelectorAll(".chat-bubble")).some((item) => {
        const raw = item.getAttribute("data-message-text");
        const text = item.querySelector(".chat-text")?.textContent?.trim();
        return Boolean(text) && raw !== FAILURE_SENTINEL && !isAssistantControlText(raw ?? "");
      }),
    )
  );
};

// Activity labels are Lit template parts: "Activity: " ${count} " tool" ${plural}.
// Each part is its own text node, so the live count survives every rewrite.
const activityLabelText = (core: string): string | null => {
  if (/^Activity:$/.test(core)) {
    return "工具进度 · ";
  }
  if (/^tools?$/.test(core)) {
    return " 项";
  }
  return core === "s" ? "" : null;
};

const toolSummaryText = (core: string): string | null => {
  if (/^ask[_ ]user$/i.test(core)) {
    return "向你提问";
  }
  // Already-Chinese labels (a re-render pass) resolve to null and stay put.
  return resolveToolLabel(core);
};

export function createPhrasesProjection(deps: PhrasesProjectionDeps): PhrasesProjectionHandle {
  const { win, doc, isMetreMode, blockedInMetre, setLocalizedText, setLocalizedAttribute } = deps;

  // Metre never shows Pinkie wording; the injected setters also enforce this,
  // but the projection must not depend on that to stay correct.
  const setChromeAttribute = (element: Element, name: string, value: string): void => {
    if (blockedInMetre(value)) {
      return;
    }
    setLocalizedAttribute(element, name, value);
  };

  const setChromeText = (node: Text, value: string): void => {
    if (blockedInMetre(value)) {
      return;
    }
    setLocalizedText(node, value);
  };

  const chatScopeFromNode = (node: Node | null | undefined): Element | null => {
    const element = isElement(node) ? node : (node?.parentElement ?? null);
    return element?.closest(CHAT_SCOPE_SELECTOR) ?? null;
  };

  const chatScopeFor = (node?: Node | null): ParentNode =>
    chatScopeFromNode(node) ?? doc.querySelector(CHAT_SCOPE_SELECTOR) ?? doc;

  const syncBrandTitle = (): void => {
    if (isMetreMode()) {
      return;
    }
    if (/OpenClaw/.test(doc.title)) {
      doc.title = doc.title.replace(/OpenClaw/g, "C.le.");
    }
  };

  // The colour-mode tooltip portal is built from tip.content outside the app
  // shell, so mirror the localized aria-label onto its host explicitly.
  const syncThemeTooltip = (element: Element): void => {
    const tip = element.closest<TooltipHost>("openclaw-tooltip");
    const label = element.getAttribute("aria-label");
    if (tip && tip.content !== label) {
      tip.content = label;
    }
  };

  const syncBrandChrome = (scope: ParentNode = doc): void => {
    syncBrandTitle();
    // Sender labels ("You", "Tool", "Activity") are localized per text node,
    // so a real message containing those words is never touched here.
    for (const control of ownOrDescendants<Element>(
      scope,
      "input[placeholder], textarea[placeholder]",
    )) {
      const value = control.getAttribute("placeholder") ?? "";
      const next = scrubBrand(
        localizedChromeLabel(value, control).replace(gatewayTokenPlaceholder, GATEWAY_TOKEN_LABEL),
      ).replace(/OpenClaw/g, "C.le.");
      if (next !== value) {
        setChromeAttribute(control, "placeholder", next);
      }
    }
    for (const element of ownOrDescendants<Element>(scope, "[title], [aria-label], img[alt]")) {
      for (const name of BRANDED_ATTRIBUTES) {
        const value = element.getAttribute(name);
        if (value === null) {
          continue;
        }
        const next = scrubBrand(localizedChromeLabel(value, element)).replace(/OpenClaw/g, "C.le.");
        if (next !== value) {
          setChromeAttribute(element, name, next);
        }
        if (name === "aria-label" && element.matches(".theme-mode-toggle")) {
          syncThemeTooltip(element);
        }
      }
    }
    for (const element of ownOrDescendants(scope, 'button, [role="button"]')) {
      const label = [element.getAttribute("title"), element.getAttribute("aria-label")]
        .filter(Boolean)
        .join(" ");
      const isToolbarHome = element.classList.contains("shell-chrome-controls__home");
      const isToolbarCustodian = element.classList.contains("shell-chrome-controls__custodian");
      if (isToolbarHome || homeAssistantLabel.test(label)) {
        delete element.dataset.pinkieAskClekk;
        continue;
      }
      if (!isToolbarCustodian && !askAssistantLabel.test(label)) {
        continue;
      }
      element.dataset.pinkieAskClekk = "true";
      setChromeAttribute(element, "title", ASK_PINKIE_LABEL);
      setChromeAttribute(element, "aria-label", ASK_PINKIE_LABEL);
    }
  };

  const notifyUnrecoveredFailure = (bubble: HTMLElement): void => {
    if (bubble.hasAttribute(RECOVERY_NOTIFIED_MARKER)) {
      return;
    }
    bubble.setAttribute(RECOVERY_NOTIFIED_MARKER, "true");
    win.dispatchEvent(new CustomEvent("pinkie:run-failed"));
    const runNotify = win["__pinkieRunNotify"];
    if (isCallback(runNotify)) {
      runNotify("failed");
    }
    const notice = win["__pinkieNotice"];
    if (isCallback(notice) && !blockedInMetre(FAILURE_NOTICE)) {
      notice(FAILURE_NOTICE);
    }
  };

  const notifyRecovered = (): void => {
    win.dispatchEvent(new CustomEvent("pinkie:run-recovered"));
    const runNotify = win["__pinkieRunNotify"];
    if (isCallback(runNotify)) {
      runNotify("recovered");
    }
  };

  // Large histories mount in chunks. An old failure can appear one render
  // before its later successful terminal reply, briefly arming the retry
  // ribbon. Publish the reverse transition as soon as the full DOM proves
  // every visible failure has already been superseded.
  let lastFailureProjectionState: FailureProjectionState = "unknown";
  const syncFailureProjectionState = (scope: ParentNode = chatScopeFor()): void => {
    const assistantGroups = ownOrDescendants(scope, ASSISTANT_GROUP);
    const unresolvedRuntime = ownOrDescendants(scope, RUNTIME_ERROR_BUBBLE).some(
      (bubble) =>
        !hasTerminalReplyAfter(bubble.closest<HTMLElement>(ASSISTANT_GROUP), assistantGroups),
    );
    const unresolvedFence = assistantGroups.some((group) =>
      Array.from(group.querySelectorAll(".chat-bubble[data-message-text]")).some(
        (bubble) =>
          SESSION_FENCE_RECOVERY.test(bubble.getAttribute("data-message-text") ?? "") &&
          !hasTerminalReplyAfter(group, assistantGroups),
      ),
    );
    const next: FailureProjectionState =
      unresolvedRuntime || unresolvedFence ? "unrecovered" : "clear";
    if (next === lastFailureProjectionState) {
      return;
    }
    const previous = lastFailureProjectionState;
    lastFailureProjectionState = next;
    if (next === "clear" && previous === "unrecovered") {
      notifyRecovered();
    }
  };

  const syncFailureCards = (scope: ParentNode = chatScopeFor()): void => {
    const assistantGroups = ownOrDescendants(scope, ASSISTANT_GROUP);
    for (const bubble of ownOrDescendants(scope, RUNTIME_ERROR_BUBBLE)) {
      const content = bubble.querySelector(".chat-text")?.textContent?.trim();
      if (
        bubble.getAttribute("data-message-text") !== FAILURE_SENTINEL ||
        (content !== FAILURE_SENTINEL && content !== FAILURE_NOTICE)
      ) {
        bubble.removeAttribute("data-pinkie-runtime-error");
        if (bubble.getAttribute("title") === FAILURE_TITLE) {
          bubble.removeAttribute("title");
        }
        reveal(bubble, RECOVERED_ERROR_MARKER);
        continue;
      }
      const group = bubble.closest<HTMLElement>(ASSISTANT_GROUP);
      if (hasTerminalReplyAfter(group, assistantGroups)) {
        conceal(bubble, RECOVERED_ERROR_MARKER);
        continue;
      }
      if (bubble.hasAttribute(RECOVERED_ERROR_MARKER)) {
        reveal(bubble, RECOVERED_ERROR_MARKER);
      }
      notifyUnrecoveredFailure(bubble);
    }
  };

  const projectInternalGroup = (
    group: HTMLElement,
    isInternal: (raw: string) => boolean,
    onHidden?: (bubble: HTMLElement) => void,
  ): void => {
    const bubbles = Array.from(group.querySelectorAll<HTMLElement>(GROUP_BUBBLES));
    let hiddenCount = 0;
    for (const bubble of bubbles) {
      if (isInternal(bubble.getAttribute("data-message-text") ?? "")) {
        conceal(bubble, INTERNAL_RECOVERY_MARKER);
        hiddenCount += 1;
        onHidden?.(bubble);
      } else if (bubble.hasAttribute(INTERNAL_RECOVERY_MARKER)) {
        reveal(bubble, INTERNAL_RECOVERY_MARKER);
      }
    }
    if (bubbles.length > 0 && hiddenCount === bubbles.length) {
      conceal(group, INTERNAL_ONLY_MARKER);
    } else if (group.hasAttribute(INTERNAL_ONLY_MARKER)) {
      reveal(group, INTERNAL_ONLY_MARKER);
    }
  };

  const hideInternalRecoveryTurns = (scope: ParentNode = chatScopeFor()): void => {
    const assistantGroups = ownOrDescendants(scope, ASSISTANT_GROUP);
    for (const group of ownOrDescendants(scope, USER_GROUP)) {
      projectInternalGroup(group, isUserInternalTurn);
    }
    for (const group of assistantGroups) {
      projectInternalGroup(
        group,
        (raw) => SESSION_FENCE_RECOVERY.test(raw),
        (bubble) => {
          if (!hasTerminalReplyAfter(group, assistantGroups)) {
            notifyUnrecoveredFailure(bubble);
          }
        },
      );
    }
  };

  const hideLegacyThinkPrefixes = (scope: ParentNode = chatScopeFor()): void => {
    for (const bubble of ownOrDescendants(
      scope,
      ".chat-group.user .chat-bubble[data-message-text]",
    )) {
      const match = legacyThinkPrefix.exec(bubble.getAttribute("data-message-text") ?? "");
      if (!match) {
        continue;
      }
      const prefix = match[0];
      const text = bubble.querySelector<HTMLElement>(".chat-text");
      if (!text || text.dataset.pinkieThinkPrefixHidden) {
        continue;
      }
      const walker = doc.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.nodeValue;
        if (value?.includes(prefix)) {
          node.nodeValue = value.replace(prefix, "");
          break;
        }
      }
      text.dataset.pinkieThinkPrefixHidden = "true";
    }
  };

  const localizeToolLabels = (scope: ParentNode): void => {
    for (const label of ownOrDescendants<Element>(
      scope,
      `${ACTIVITY_LABEL}, ${TOOL_SUMMARY_LABEL}`,
    )) {
      const isActivity = label.matches(ACTIVITY_LABEL);
      for (const child of Array.from(label.childNodes)) {
        if (child.nodeType !== TEXT_NODE) {
          continue;
        }
        const node = child as Text;
        const value = node.nodeValue ?? "";
        const core = value.trim();
        if (!core) {
          continue;
        }
        if (isActivity) {
          const next = activityLabelText(core);
          if (next !== null) {
            setChromeText(node, next);
          }
          continue;
        }
        const next = toolSummaryText(core);
        if (next === null) {
          continue;
        }
        const start = value.indexOf(core);
        setChromeText(node, `${value.slice(0, start)}${next}${value.slice(start + core.length)}`);
      }
    }
  };

  // Tool labels and counts are localized per text node, which keeps the counts
  // live. The summary's accessible name is an attribute, so Lit simply
  // rewrites it on its next change instead of failing.
  const localizeToolActivity = (root: Node): void => {
    if (isMetreMode()) {
      return;
    }
    const scope = isParentNode(root) ? root : doc;
    localizeToolLabels(scope);
    for (const summary of ownOrDescendants<Element>(scope, ".chat-activity-group__summary")) {
      if (summary.getAttribute("aria-label") !== TOOL_ACTIVITY_LABEL) {
        setChromeAttribute(summary, "aria-label", TOOL_ACTIVITY_LABEL);
      }
    }
  };

  return {
    chatScopeFor,
    syncBrandTitle,
    syncBrandChrome,
    syncFailureProjectionState,
    syncFailureCards,
    hideInternalRecoveryTurns,
    hideLegacyThinkPrefixes,
    localizeToolActivity,
  };
}
