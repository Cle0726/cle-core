/* @vitest-environment jsdom */
import { render } from "lit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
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
      onEditMessage: options.onEditMessage,
    }),
    host,
  );
}

describe("message actions integration", () => {
  beforeEach(() => {
    resetEditingMessageStateForTest();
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

function renderAssistantMessageGroup(host: HTMLElement, messages: unknown[]) {
  const group: MessageGroup = {
    kind: "group",
    key: "assistant-group",
    role: "assistant",
    timestamp: 1,
    isStreaming: false,
    messages: messages.map((message, index) => ({
      key: `msg:assistant:${index}`,
      message,
    })),
  };
  render(
    renderMessageGroup(group, {
      showReasoning: false,
      sessionKey: "agent:main:main",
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
