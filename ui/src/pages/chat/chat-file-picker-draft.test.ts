/* @vitest-environment jsdom */
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatAttachment } from "../../lib/chat/chat-types.ts";
import { resetChatAttachmentPayloadStoreForTest } from "./attachment-payload-store.ts";
import { renderChatComposer } from "./components/chat-composer.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  resetChatAttachmentPayloadStoreForTest();
});

function startSelection(names: string[]) {
  const reads: Array<(ok: boolean) => void> = [];
  class DeferredReader extends EventTarget {
    result: string | null = null;
    readAsDataURL() {
      reads.push((ok) => {
        if (ok) {
          this.result = "data:text/plain;base64,YQ==";
        }
        this.dispatchEvent(new Event(ok ? "load" : "error"));
        this.dispatchEvent(new Event("loadend"));
      });
    }
  }
  vi.stubGlobal("FileReader", DeferredReader);
  const initial = [{ id: "initial", mimeType: "text/plain", fileName: "initial.txt" }];
  const getPasteAttachments = vi.fn((): ChatAttachment[] | null => initial);
  const onAttachmentsChange = vi.fn<(next: ChatAttachment[]) => void>();
  const root = document.createElement("div");
  render(
    renderChatComposer({
      paneId: "synthetic-pane",
      sessionKey: "synthetic-session",
      currentAgentId: "synthetic",
      connected: true,
      canSend: true,
      disabledReason: null,
      sending: false,
      messages: [],
      stream: null,
      queue: [],
      draft: "",
      sessions: null,
      assistantName: "Assistant",
      onDraftChange: vi.fn(),
      onSend: vi.fn(),
      onNewSession: vi.fn(),
      onQueueRemove: vi.fn(),
      attachments: initial,
      getPasteAttachments,
      onAttachmentsChange,
    }),
    root,
  );
  const input = root.querySelector<HTMLInputElement>(".agent-chat__file-input");
  if (!input) {
    throw new Error("file input missing");
  }
  Object.defineProperty(input, "files", {
    value: names.map((name) => new File(["a"], name, { type: "text/plain" })),
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  expect(reads).toHaveLength(names.length);
  return { reads, getPasteAttachments, onAttachmentsChange };
}

describe("chat file selection while a read is pending", () => {
  it("discards files if the originating draft is no longer current", async () => {
    const { reads, getPasteAttachments, onAttachmentsChange } = startSelection(["old.txt"]);
    getPasteAttachments.mockReturnValue(null);
    reads[0](true);
    await vi.waitFor(() => expect(getPasteAttachments).toHaveBeenCalledOnce());
    expect(onAttachmentsChange).not.toHaveBeenCalled();
  });

  it("keeps current attachments and selection order even if a sibling read fails", async () => {
    const { reads, getPasteAttachments, onAttachmentsChange } = startSelection([
      "first.txt",
      "failed.txt",
      "last.txt",
    ]);
    const other = { id: "newer", mimeType: "text/plain", fileName: "newer.txt" };
    getPasteAttachments.mockReturnValue([other]);
    reads[2](true);
    reads[1](false);
    expect(onAttachmentsChange).not.toHaveBeenCalled();
    reads[0](true);
    await vi.waitFor(() => expect(onAttachmentsChange).toHaveBeenCalledOnce());
    expect(onAttachmentsChange.mock.calls[0][0].map((attachment) => attachment.fileName)).toEqual([
      "newer.txt",
      "first.txt",
      "last.txt",
    ]);
  });
});
