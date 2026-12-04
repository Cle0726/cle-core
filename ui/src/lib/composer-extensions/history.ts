// 底部输入框 ↑/↓ 翻历史（I3）：原生已经有输入历史（本会话发过的问题 + 本地记录，最多 100 条），
// 但按键处理在历史走一步之后只 preventDefault 并在下一帧还原光标，没有请求重画，
// 于是 state.chatMessage 已经换成历史那句，输入框里的字要等别的更新才跟上（↓ 回到草稿时同样卡住）。
// 这里在冒泡阶段补一次重画：原生已处理（defaultPrevented）、没按修饰键、不在输入法组字中，
// 且状态里的草稿和输入框的值不一样时，请聊天面板 requestUpdate。Lit 的更新走微任务，
// 早于原生还原光标的那一帧，所以光标仍落在原生想要的位置。不改原生逻辑，不挂全局名。

const COMPOSER_SELECTOR = ".agent-chat__composer-combobox textarea";

export interface ChatPaneState {
  chatMessage?: string;
  requestUpdate?: () => void;
}

export interface ChatPaneLike {
  state?: ChatPaneState;
  requestUpdate?: () => void;
}

export function resolveChatPane(input: HTMLTextAreaElement): ChatPaneLike | null {
  return (
    (input.closest("openclaw-chat-pane") as ChatPaneLike | null) ??
    (document.querySelector("openclaw-chat-pane") as ChatPaneLike | null)
  );
}

export function syncComposerHistory(
  event: KeyboardEvent,
  resolvePane: (input: HTMLTextAreaElement) => ChatPaneLike | null = resolveChatPane,
): void {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
    return;
  }
  if (
    !event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return;
  }
  const input = event.target;
  if (!(input instanceof HTMLTextAreaElement) || !input.matches(COMPOSER_SELECTOR)) {
    return;
  }
  const pane = resolvePane(input);
  const draft = pane?.state?.chatMessage;
  if (typeof draft !== "string" || draft === input.value) {
    return;
  }
  pane?.state?.requestUpdate?.();
  pane?.requestUpdate?.();
}

export interface ComposerHistorySyncHandle {
  dispose(): void;
}

export function mountComposerHistorySync(
  target: Document | HTMLElement = document,
): ComposerHistorySyncHandle {
  const handleKeydown = (event: Event) => {
    if (event instanceof KeyboardEvent) {
      syncComposerHistory(event);
    }
  };
  target.addEventListener("keydown", handleKeydown);
  return {
    dispose: () => target.removeEventListener("keydown", handleKeydown),
  };
}
