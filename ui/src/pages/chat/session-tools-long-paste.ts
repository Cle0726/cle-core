/**
 * C1 long paste (laolao-session-tools.js "C1 long paste"): a paste longer than
 * 2000 characters / 40 lines into the composer becomes a 「粘贴的文字 · N 字」
 * text attachment instead of inline text; clicking that chip opens an editor
 * (修改 / 删除). On send, the pastes are folded back into the message text
 * (`foldPastes`), because the attachment channel only hands the model a path.
 *
 * The length test and the file name reuse the #101 pure helpers in
 * `session-tools-paste.ts` unchanged.
 */
import {
  chars,
  fromBase64,
  utf8Base64,
  type ChatAttachment,
  type ChatPaneElement,
  type ChatPaneState,
  type SessionToolsKit,
} from "./session-tools-kit.ts";
import { isLongPaste, pasteAttachmentName } from "./session-tools-paste.ts";

export const PASTE_PREFIX = "粘贴的文字 · ";
const COMPOSER_TEXTAREA = ".agent-chat__composer-combobox textarea";
const CHIP_SELECTOR =
  '.agent-chat__input .chat-attachment, .agent-chat__input [class*="attachment-chip"], .agent-chat__input [class*="chat-attachment"]';
const REMOVE_SELECTOR =
  'button[aria-label*="移除"], button[aria-label*="Remove"], button[aria-label*="删除"], [class*="remove"]';

export { isLongPaste };

export function pasteAttachment(text: string, id?: string): ChatAttachment {
  return {
    id: id || `att-paste-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    mimeType: "text/plain",
    fileName: pasteAttachmentName(text),
    sizeBytes: new TextEncoder().encode(text).length,
    dataUrl: `data:text/plain;base64,${utf8Base64(text)}`,
  };
}

const pasteBody = (item: ChatAttachment): string => {
  try {
    return fromBase64(String(item.dataUrl || "").split(",")[1] || "");
  } catch {
    return "";
  }
};

/** Paste attachments this module created (not user-attached .txt files). */
export const pasteItems = (state: ChatPaneState | null | undefined): ChatAttachment[] =>
  (state?.chatAttachments || []).filter(
    (item) =>
      item?.mimeType === "text/plain" &&
      String(item.fileName || "").startsWith(PASTE_PREFIX) &&
      String(item.id || "").startsWith("att-paste-"),
  );

/** PROMPTS §2: the message text, then each paste between 【…】 markers. */
export function foldPastes(text: unknown, pastes: readonly ChatAttachment[]): string {
  const blocks = pastes.map((item) => {
    const body = pasteBody(item);
    return `【用户粘贴的文字，共 ${chars(body).length} 字】\n${body}\n【粘贴结束】`;
  });
  return [String(text || "").trim(), ...blocks].filter(Boolean).join("\n\n");
}

export interface LongPaste {
  editPaste(state: ChatPaneState, attachment: ChatAttachment): void;
  /** Paste + chip-click listeners on the document. */
  bind(): () => void;
  /** Tags the composer chips of this module's pastes with `data-pinkie-paste` (styling hook). */
  markChips(): void;
}

/** The upstream file chip in the composer's attachment preview. */
const FILE_CHIP = ".agent-chat__input .chat-attachment-thumb--file";
export const PASTE_CHIP_ATTR = "data-pinkie-paste";

export function createLongPaste(kit: SessionToolsKit, onChange?: () => void): LongPaste {
  const { doc, win } = kit;
  const refresh = () => kit.pane()?.requestUpdate?.();
  const stateOf = (node: Element): ChatPaneState | undefined =>
    node.closest<ChatPaneElement>("openclaw-chat-pane")?.state ?? kit.pane()?.state;

  const addPaste = (state: ChatPaneState, text: string): void => {
    state.chatAttachments = [...(state.chatAttachments || []), pasteAttachment(text)];
    refresh();
    state.requestUpdate?.();
    onChange?.();
  };

  const pasteEntry = (state: ChatPaneState, chip: Element): ChatAttachment | undefined => {
    const name = chip.textContent || "";
    return (state.chatAttachments || []).find(
      (item) =>
        item?.mimeType === "text/plain" &&
        String(item.fileName || "").startsWith(PASTE_PREFIX) &&
        name.includes(String(item.fileName).replace(/\.txt$/, "")),
    );
  };

  const editPaste: LongPaste["editPaste"] = (state, attachment) => {
    const text = pasteBody(attachment);
    kit.modal(
      "粘贴的文字",
      (box, close) => {
        const area = kit.el("textarea", "pinkie-paste-editor");
        area.value = text;
        area.setAttribute("aria-label", "粘贴的文字，可以修改");
        const count = kit.el(
          "span",
          "pinkie-paste-count",
          `${chars(text).length.toLocaleString("en-US")} 字`,
        );
        area.addEventListener("input", () => {
          count.textContent = `${chars(area.value).length.toLocaleString("en-US")} 字`;
        });
        const actions = kit.el("div", "laolao-modal__buttons");
        actions.append(
          count,
          kit.button(
            "删除这段粘贴",
            "laolao-modal__btn",
            () => {
              state.chatAttachments = (state.chatAttachments || []).filter(
                (item) => item.id !== attachment.id,
              );
              refresh();
              close();
            },
            "删除",
          ),
          kit.button("取消", "laolao-modal__btn", close),
          kit.button(
            "保存修改",
            "laolao-modal__btn pinkie-paste-save",
            () => {
              const value = area.value;
              state.chatAttachments = (state.chatAttachments || [])
                .map((item) =>
                  item.id === attachment.id
                    ? value.trim()
                      ? pasteAttachment(value, attachment.id)
                      : null
                    : item,
                )
                .filter((item): item is ChatAttachment => Boolean(item));
              refresh();
              close();
            },
            "保存",
          ),
        );
        box.append(area, actions);
        win.setTimeout(() => area.focus(), 0);
      },
      { className: "pinkie-paste-modal" },
    );
  };

  const onPaste = (event: ClipboardEvent) => {
    const input = (event.target as Element | null)?.closest?.(COMPOSER_TEXTAREA);
    if (!input) {
      return;
    }
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!text || !isLongPaste(text)) {
      return;
    }
    const state = stateOf(input);
    if (!state) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    addPaste(state, text);
    kit.toast(
      `长文字已变成附件「${pasteAttachmentName(text).replace(/\.txt$/, "")}」，点它可以预览和修改`,
    );
  };

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element | null;
    const chip = target?.closest?.(CHIP_SELECTOR);
    if (!chip || target?.closest(REMOVE_SELECTOR)) {
      return;
    }
    const state = stateOf(chip);
    const attachment = state && pasteEntry(state, chip);
    if (!state || !attachment) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    editPaste(state, attachment);
  };

  const bind = () => {
    doc.addEventListener("paste", onPaste, true);
    doc.addEventListener("click", onClick, true);
    return () => {
      doc.removeEventListener("paste", onPaste, true);
      doc.removeEventListener("click", onClick, true);
    };
  };

  const markChips = (): void => {
    for (const chip of doc.querySelectorAll(FILE_CHIP)) {
      const state = stateOf(chip);
      chip.toggleAttribute(PASTE_CHIP_ATTR, Boolean(state && pasteEntry(state, chip)));
    }
  };

  return { editPaste, bind, markChips };
}
