/* @vitest-environment jsdom */
import { render } from "lit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelCatalogEntry } from "../../../api/types.ts";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import {
  editingMessageSignature,
  renderMessageGroup,
  resetEditingMessageStateForTest,
} from "./chat-message.ts";

function renderUserMessageGroup(
  host: HTMLElement,
  options: {
    sessionKey?: string;
    isPaneBusy?: boolean;
    messageActions?: MessageActionsRuntime;
    onEditMessage?: (detail: {
      messageKey: string;
      entryId: string;
      text: string;
    }) => void | boolean | Promise<boolean>;
  } = {},
) {
  const message = { role: "user", content: "hello", timestamp: 1, __openclaw: { id: "entry" } };
  const group: MessageGroup = {
    kind: "group",
    key: "group",
    role: "user",
    timestamp: 1,
    isStreaming: false,
    messages: [{ key: "msg:user:1:0", message }],
  };
  render(
    renderMessageGroup(group, {
      showReasoning: false,
      sessionKey: options.sessionKey ?? "agent:main:main",
      isPaneBusy: options.isPaneBusy,
      messageActions: options.messageActions,
      onEditMessage: options.onEditMessage,
    }),
    host,
  );
}

describe("message actions integration", () => {
  beforeEach(() => {
    resetEditingMessageStateForTest();
  });

  it("switches the user message version using the gateway controller", () => {
    const host = document.createElement("div");
    const act = vi.fn().mockResolvedValue(true);
    const messageActions = {
      variant: () => ({ entryId: "entry", index: 1, total: 2, siblings: ["entry", "next"] }),
      act,
    } as unknown as MessageActionsRuntime;
    renderUserMessageGroup(host, { messageActions });
    expect(host.querySelector(".pinkie-msg-variants__count")?.textContent).toContain("1 / 2");
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="上一版"]')?.disabled).toBe(
      true,
    );
    host.querySelector<HTMLButtonElement>('button[aria-label="下一版"]')?.click();
    expect(act).toHaveBeenCalledWith("pinkie.chat.switch", { entryId: "next" });
    renderUserMessageGroup(host, { messageActions, isPaneBusy: true });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="下一版"]')?.disabled).toBe(
      true,
    );
  });

  it("renders a copy action for a user message", () => {
    const host = document.createElement("div");
    renderUserMessageGroup(host);
    expect(
      host.querySelector('.chat-group.user .chat-bubble button[aria-label="复制"]'),
    ).not.toBeNull();
  });

  it("shows an edit button for an editable user message", () => {
    const host = document.createElement("div");
    renderUserMessageGroup(host);
    expect(
      host.querySelector('.chat-group.user .chat-bubble button[aria-label="编辑"]'),
    ).not.toBeNull();
  });

  it("changes the thread guard signature when opening and closing the editor", () => {
    const host = document.createElement("div");
    const key = "agent:main:main";
    renderUserMessageGroup(host);
    const before = editingMessageSignature(key);
    host.querySelector<HTMLButtonElement>('button[aria-label="编辑"]')!.click();
    expect(editingMessageSignature(key)).not.toBe(before);
    renderUserMessageGroup(host);
    host.querySelector<HTMLButtonElement>(".chat-edit-box__cancel")!.click();
    expect(editingMessageSignature(key)).toBe(before);
  });

  it("hides the edit button for a read-only subagent session", () => {
    const host = document.createElement("div");
    renderUserMessageGroup(host, { sessionKey: "agent:main:subagent:abc" });
    expect(
      host.querySelector('.chat-group.user .chat-bubble button[aria-label="编辑"]'),
    ).toBeNull();
  });

  it("disables the edit button while the pane is busy", () => {
    const host = document.createElement("div");
    renderUserMessageGroup(host, { isPaneBusy: true });
    const button = host.querySelector<HTMLButtonElement>(
      '.chat-group.user .chat-bubble button[aria-label="编辑"]',
    );
    expect(button?.disabled).toBe(true);
    expect(button?.title).toBe("这轮跑完再改");
    expect(button?.closest("openclaw-tooltip")?.getAttribute("content")).toBe("这轮跑完再改");
    renderUserMessageGroup(host, { isPaneBusy: false });
    expect(button?.disabled).toBe(false);
    expect(button?.hasAttribute("title")).toBe(false);
    expect(button?.closest("openclaw-tooltip")?.getAttribute("content")).toBe("编辑");
  });

  it("opens the edit box and submits the edited text via Ctrl+Enter", () => {
    const host = document.createElement("div");
    const onEditMessage = vi.fn();
    renderUserMessageGroup(host, { onEditMessage });

    host
      .querySelector<HTMLButtonElement>('.chat-group.user .chat-bubble button[aria-label="编辑"]')
      ?.click();
    renderUserMessageGroup(host, { onEditMessage });

    const textarea = host.querySelector<HTMLTextAreaElement>(".chat-edit-box__input");
    expect(textarea).not.toBeNull();
    textarea!.value = "updated text";
    textarea!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(onEditMessage).toHaveBeenCalledWith({
      messageKey: "msg:user:1:0",
      entryId: "entry",
      text: "updated text",
    });

    renderUserMessageGroup(host, { onEditMessage });
    expect(host.querySelector(".chat-edit-box__input")).toBeNull();
  });

  it("keeps the edit text when the gateway rejects a submission", async () => {
    const host = document.createElement("div");
    const onEditMessage = vi.fn().mockResolvedValue(false);
    renderUserMessageGroup(host, { onEditMessage });
    host.querySelector<HTMLButtonElement>('button[aria-label="编辑"]')?.click();
    renderUserMessageGroup(host, { onEditMessage });
    const textarea = host.querySelector<HTMLTextAreaElement>(".chat-edit-box__input")!;
    textarea.value = "修改内容";
    const send = host.querySelector<HTMLButtonElement>(".chat-edit-box__send")!;
    send.click();
    expect(send.disabled).toBe(true);
    await Promise.resolve();
    expect(send.disabled).toBe(false);
    expect(textarea.value).toBe("修改内容");
    expect(host.querySelector(".chat-edit-box__input")).not.toBeNull();
  });

  it("closes the edit box on Escape without submitting", () => {
    const host = document.createElement("div");
    const onEditMessage = vi.fn();
    renderUserMessageGroup(host, { onEditMessage });

    host
      .querySelector<HTMLButtonElement>('.chat-group.user .chat-bubble button[aria-label="编辑"]')
      ?.click();
    renderUserMessageGroup(host, { onEditMessage });

    const textarea = host.querySelector<HTMLTextAreaElement>(".chat-edit-box__input");
    textarea?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );

    expect(onEditMessage).not.toHaveBeenCalled();
    renderUserMessageGroup(host, { onEditMessage });
    expect(host.querySelector(".chat-edit-box__input")).toBeNull();
  });

  it("closes the edit box when Cancel is clicked", () => {
    const host = document.createElement("div");
    const onEditMessage = vi.fn();
    renderUserMessageGroup(host, { onEditMessage });

    host
      .querySelector<HTMLButtonElement>('.chat-group.user .chat-bubble button[aria-label="编辑"]')
      ?.click();
    renderUserMessageGroup(host, { onEditMessage });

    host.querySelector<HTMLButtonElement>(".chat-edit-box__cancel")?.click();
    expect(onEditMessage).not.toHaveBeenCalled();

    renderUserMessageGroup(host, { onEditMessage });
    expect(host.querySelector(".chat-edit-box__input")).toBeNull();
  });

  it("does not submit an empty edit", () => {
    const host = document.createElement("div");
    const onEditMessage = vi.fn();
    renderUserMessageGroup(host, { onEditMessage });

    host
      .querySelector<HTMLButtonElement>('.chat-group.user .chat-bubble button[aria-label="编辑"]')
      ?.click();
    renderUserMessageGroup(host, { onEditMessage });

    const textarea = host.querySelector<HTMLTextAreaElement>(".chat-edit-box__input");
    textarea!.value = "   ";
    host.querySelector<HTMLButtonElement>(".chat-edit-box__send")?.click();

    expect(onEditMessage).not.toHaveBeenCalled();
    renderUserMessageGroup(host, { onEditMessage });
    expect(host.querySelector(".chat-edit-box__input")).not.toBeNull();
  });
});

function renderAssistantMessageGroup(
  host: HTMLElement,
  messages: unknown[],
  options: {
    messageActions?: MessageActionsRuntime;
    messageActionModels?: ModelCatalogEntry[];
    isPaneBusy?: boolean;
    precedingUserEntryId?: string;
    isStreaming?: boolean;
  } = {},
) {
  const group: MessageGroup = {
    kind: "group",
    key: "assistant-group",
    role: "assistant",
    timestamp: 1,
    isStreaming: options.isStreaming ?? false,
    messages: messages.map((message, index) => ({
      key: `msg:assistant:${index}`,
      message,
    })),
  };
  render(
    renderMessageGroup(group, {
      showReasoning: false,
      sessionKey: "agent:main:main",
      messageActions: options.messageActions,
      messageActionModels: options.messageActionModels,
      isPaneBusy: options.isPaneBusy,
      precedingUserEntryId: options.precedingUserEntryId,
    }),
    host,
  );
}

describe("assistant turn copy (whole group)", () => {
  function stubClipboard() {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    return writeText;
  }

  it("does not render whole-turn copy actions for a single-message group", () => {
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [{ role: "assistant", content: "only one", timestamp: 1 }]);
    expect(
      host.querySelector('.chat-group-footer-actions button[aria-label="复制为 Markdown"]'),
    ).toBeNull();
  });

  it("copies every message in a multi-message assistant turn as plain text", async () => {
    const writeText = stubClipboard();
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [
      { role: "assistant", content: "**bold** first", timestamp: 1 },
      { role: "assistant", content: "second", timestamp: 2 },
    ]);

    host
      .querySelector<HTMLButtonElement>('.chat-group-footer-actions button[aria-label="复制"]')
      ?.click();
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("bold first\n\nsecond");
  });

  it("copies every message in a multi-message assistant turn as markdown", async () => {
    const writeText = stubClipboard();
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [
      { role: "assistant", content: "**bold** first", timestamp: 1 },
      { role: "assistant", content: "second", timestamp: 2 },
    ]);

    host
      .querySelector<HTMLButtonElement>(
        '.chat-group-footer-actions button[aria-label="复制为 Markdown"]',
      )
      ?.click();
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("**bold** first\n\nsecond");
  });
});

describe("assistant native message actions (K6-6)", () => {
  function stubClipboard() {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    return writeText;
  }

  function makeRuntime(overrides: Partial<MessageActionsRuntime> = {}): MessageActionsRuntime {
    return {
      refresh: vi.fn(),
      act: vi.fn().mockResolvedValue(true),
      rate: vi.fn().mockResolvedValue(true),
      variant: () => undefined,
      rating: () => undefined,
      ...overrides,
    } as unknown as MessageActionsRuntime;
  }

  const assistantMessage = {
    role: "assistant",
    content: "the answer",
    timestamp: 1,
    __openclaw: { id: "own-entry" },
  };

  it("does not render native actions without a messageActions runtime", () => {
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      precedingUserEntryId: "user-entry",
    });
    expect(host.querySelector(".pinkie-msg-row--assistant")).toBeNull();
  });

  it("does not render native actions while the turn is still streaming", () => {
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime(),
      precedingUserEntryId: "user-entry",
      isStreaming: true,
    });
    expect(host.querySelector(".pinkie-msg-row--assistant")).toBeNull();
  });

  it("regenerates the preceding user turn on retry", () => {
    const act = vi.fn().mockResolvedValue(true);
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime({ act }),
      precedingUserEntryId: "user-entry",
    });
    host.querySelector<HTMLButtonElement>('button[aria-label="重新回答"]')?.click();
    expect(act).toHaveBeenCalledWith("pinkie.chat.regenerate", { entryId: "user-entry" });
  });

  it("disables retry while the pane is busy", () => {
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime(),
      precedingUserEntryId: "user-entry",
      isPaneBusy: true,
    });
    const retry = host.querySelector<HTMLButtonElement>('button[aria-label="重新回答"]');
    expect(retry?.disabled).toBe(true);
  });

  it("hides retry/model-switch when there is no preceding user entry id", () => {
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime(),
    });
    expect(host.querySelector('button[aria-label="重新回答"]')).toBeNull();
    expect(host.querySelector('button[aria-label="换个模型重新回答"]')).toBeNull();
    // Copy and thumbs stay available even without a preceding user turn.
    expect(host.querySelector('button[aria-label="复制"]')).not.toBeNull();
  });

  // The legacy picker hides unnamed auto-discovered ids (including the old
  // fixture "model-a"), but unfamiliar versioned models remain selectable.
  it.each([
    { id: "claude-sonnet-4-6", provider: "anthropic", name: "Claude Sonnet 4.6" },
    { id: "typhoon-v2.5", provider: "custom", name: "Typhoon 2.5" },
  ])("regenerates with a chosen $id from the model-switch menu", (model) => {
    const act = vi.fn().mockResolvedValue(true);
    const host = document.createElement("div");
    const models: ModelCatalogEntry[] = [model];
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime({ act }),
      messageActionModels: models,
      precedingUserEntryId: "user-entry",
    });
    host.querySelector<HTMLButtonElement>('button[aria-label="换个模型重新回答"]')!.click();
    const choice = document.querySelector<HTMLButtonElement>(".pinkie-msg-menu__item")!;
    expect(choice.firstChild?.textContent).toBe(model.name);
    choice.click();
    expect(act).toHaveBeenCalledExactlyOnceWith("pinkie.chat.regenerate", {
      entryId: "user-entry",
      model: `${model.provider}/${model.id}`,
    });
  });

  it("copies the assistant turn via the native copy action", async () => {
    const writeText = stubClipboard();
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime(),
      precedingUserEntryId: "user-entry",
    });
    host
      .querySelector<HTMLButtonElement>('.pinkie-msg-row--assistant button[aria-label="复制"]')
      ?.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith("the answer");
  });

  it("records helpful feedback immediately on thumbs-up", () => {
    const rate = vi.fn().mockResolvedValue(true);
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime({ rate }),
      precedingUserEntryId: "user-entry",
    });
    host.querySelector<HTMLButtonElement>('button[aria-label="有帮助"]')?.click();
    expect(rate).toHaveBeenCalledWith("own-entry", "up", "");
  });

  it("opens a feedback note box on thumbs-down and submits the note", () => {
    const rate = vi.fn().mockResolvedValue(true);
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime({ rate }),
      precedingUserEntryId: "user-entry",
    });
    host.querySelector<HTMLButtonElement>('button[aria-label="不太好"]')?.click();
    const textarea = document.querySelector<HTMLTextAreaElement>(".pinkie-msg-feedback__input");
    expect(textarea).not.toBeNull();
    textarea!.value = "答案不对";
    document.querySelector<HTMLButtonElement>(".pinkie-msg-edit__send")?.click();
    expect(rate).toHaveBeenCalledWith("own-entry", "down", "答案不对");
  });

  it("clears a rating when the active thumb is clicked again", () => {
    const rate = vi.fn().mockResolvedValue(true);
    const host = document.createElement("div");
    renderAssistantMessageGroup(host, [assistantMessage], {
      messageActions: makeRuntime({ rate, rating: () => "up" }),
      precedingUserEntryId: "user-entry",
    });
    const up = host.querySelector<HTMLButtonElement>('button[aria-label="有帮助"]');
    expect(up?.getAttribute("aria-pressed")).toBe("true");
    up?.click();
    expect(rate).toHaveBeenCalledWith("own-entry", null, "");
  });
});
