import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionToolsKit, fromBase64, type SessionToolsTarget } from "./session-tools-kit.ts";
import {
  createLongPaste,
  foldPastes,
  pasteAttachment,
  pasteItems,
} from "./session-tools-long-paste.ts";

const host = window as unknown as SessionToolsTarget;
const TOAST = "__laolaoToast";

function composer() {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state?: { chatAttachments?: unknown[]; requestUpdate?: () => void };
    requestUpdate?: () => void;
  };
  pane.state = { chatAttachments: [] };
  pane.requestUpdate = vi.fn();
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  const combo = document.createElement("div");
  combo.className = "agent-chat__composer-combobox";
  const ta = document.createElement("textarea");
  combo.append(ta);
  input.append(combo);
  pane.append(input);
  document.body.append(pane);
  return { pane, input, ta };
}

function paste(target: Element, text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  target.dispatchEvent(event);
  return event;
}

describe("C1 long paste", () => {
  let dispose: (() => void) | null = null;
  afterEach(() => {
    dispose?.();
    dispose = null;
    delete host[TOAST];
    document.body.replaceChildren();
  });

  it("builds a named base64 text attachment that round-trips Chinese", () => {
    const text = `${"中".repeat(2500)}`;
    const att = pasteAttachment(text, "att-paste-x");
    expect(att.fileName).toBe("粘贴的文字 · 2,500 字.txt");
    expect(att.sizeBytes).toBe(7500);
    expect(fromBase64(String(att.dataUrl).split(",")[1])).toBe(text);
  });

  it("folds pastes back into the message in the PROMPTS §2 format", () => {
    const att = pasteAttachment("甲乙", "att-paste-1");
    expect(foldPastes(" 看看 ", [att])).toBe(
      "看看\n\n【用户粘贴的文字，共 2 字】\n甲乙\n【粘贴结束】",
    );
    expect(foldPastes("", [att])).toBe("【用户粘贴的文字，共 2 字】\n甲乙\n【粘贴结束】");
  });

  it("only counts attachments it created as pastes", () => {
    const mine = pasteAttachment("x", "att-paste-1");
    const userFile = { ...mine, id: "att-user-1" };
    expect(pasteItems({ chatAttachments: [mine, userFile] })).toEqual([mine]);
  });

  it("turns a long paste into an attachment and leaves short ones alone", () => {
    const toast = vi.fn();
    host[TOAST] = toast;
    const { pane, ta } = composer();
    dispose = createLongPaste(createSessionToolsKit(host)).bind();

    const short = paste(ta, "短");
    expect(short.defaultPrevented).toBe(false);
    expect(pane.state?.chatAttachments).toHaveLength(0);

    const long = paste(ta, "a\n".repeat(41));
    expect(long.defaultPrevented).toBe(true);
    expect(pane.state?.chatAttachments).toHaveLength(1);
    expect(pane.requestUpdate).toHaveBeenCalled();
    expect(toast.mock.calls[0][0]).toContain("长文字已变成附件「粘贴的文字 · 82 字」");
  });

  it("opens the editor from the chip, and saves or deletes the paste", () => {
    const { pane, input } = composer();
    const att = pasteAttachment("原文", "att-paste-1");
    pane.state!.chatAttachments = [att];
    const chip = document.createElement("div");
    chip.className = "chat-attachment";
    chip.textContent = "粘贴的文字 · 2 字";
    input.append(chip);
    dispose = createLongPaste(createSessionToolsKit(host)).bind();

    chip.click();
    const area = document.querySelector<HTMLTextAreaElement>(".pinkie-paste-editor");
    expect(area?.value).toBe("原文");
    area!.value = "改过的文字";
    document.querySelector<HTMLButtonElement>(".pinkie-paste-save")?.click();
    const saved = pane.state!.chatAttachments as Array<{ id: string; fileName: string }>;
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe("att-paste-1");
    expect(saved[0].fileName).toBe("粘贴的文字 · 5 字.txt");
    expect(document.querySelector(".pinkie-paste-modal")).toBeNull();

    chip.textContent = "粘贴的文字 · 5 字";
    chip.click();
    document.querySelector<HTMLButtonElement>('[aria-label="删除这段粘贴"]')?.click();
    expect(pane.state!.chatAttachments).toHaveLength(0);
  });

  it("tags only its own paste chips for the compact chip style", () => {
    const { pane, input, ta } = composer();
    const onChange = vi.fn();
    const longPaste = createLongPaste(createSessionToolsKit(host), onChange);
    dispose = longPaste.bind();
    const text = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 行`).join("\n");
    paste(ta, text);
    expect(onChange).toHaveBeenCalledTimes(1);
    const att = pane.state!.chatAttachments![0] as { fileName: string };
    const chip = (name: string) => {
      const node = document.createElement("div");
      node.className = "chat-attachment-thumb chat-attachment-thumb--file";
      node.innerHTML = `<div class="chat-attachment-file"><span class="chat-attachment-file__name">${name}</span></div>`;
      input.append(node);
      return node;
    };
    const mine = chip(att.fileName);
    const userFile = chip("会议纪要.txt");
    longPaste.markChips();
    expect(mine.hasAttribute("data-pinkie-paste")).toBe(true);
    expect(userFile.hasAttribute("data-pinkie-paste")).toBe(false);
    // Once the paste is removed from the state the tag goes with it.
    pane.state!.chatAttachments = [];
    longPaste.markChips();
    expect(mine.hasAttribute("data-pinkie-paste")).toBe(false);
  });
});
