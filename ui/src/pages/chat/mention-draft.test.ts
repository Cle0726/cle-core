import { describe, expect, it, vi } from "vitest";
import {
  sessionMentionBlock,
  sessionMentionLabel,
} from "../../../../src/shared/chat-mention-refs.js";
import { draftFromSentText, editedTextWithReferences } from "./mention-draft.ts";

const label = sessionMentionLabel("旅行计划");
const block = sessionMentionBlock({ label, title: "旅行计划", excerpt: "用户：去杭州" });

describe("sent message back into the composer", () => {
  it("shows the typed text and keeps the reference", () => {
    const keepMentions = vi.fn();
    const host = { PinkieSessionTools: { keepMentions } };
    expect(draftFromSentText(`${label} 看看\n\n${block}`, "agent:main:a", host)).toBe(
      `${label} 看看`,
    );
    expect(keepMentions).toHaveBeenCalledWith("agent:main:a", [block]);
  });

  it("keeps the whole text when nothing can re-attach the reference", () => {
    const sent = `${label} 看看\n\n${block}`;
    expect(draftFromSentText(sent, "agent:main:a", {})).toBe(sent);
  });
});

describe("edit and resend", () => {
  const original = (text: string) => [
    { role: "user", content: [{ type: "text", text }], __openclaw: { id: "entry-1" } },
  ];

  it("sends the reference again while the edited text still mentions it", () => {
    const request = vi.fn();
    const messages = original(`${label} 看看\n\n${block}`);
    const edit = (text: string) =>
      editedTextWithReferences(messages, { entryId: "entry-1", text }, "agent:main:a", request);
    expect(edit(`${label} 再看看`)).toBe(`${label} 再看看\n\n${block}`);
    expect(edit("不看了")).toBe("不看了");
    expect(request).not.toHaveBeenCalled();
  });

  it("reads the whole message when the history list cut the reference", async () => {
    const whole = `${label} 看看\n\n${block}`;
    const request = vi.fn().mockResolvedValue({ message: original(whole)[0] });
    const cut = `${whole.slice(0, -20)}\n...(truncated)...`;
    await expect(
      editedTextWithReferences(
        original(cut),
        { entryId: "entry-1", text: `${label} 改` },
        "agent:main:a",
        request,
      ),
    ).resolves.toBe(`${label} 改\n\n${block}`);
    expect(request).toHaveBeenCalledWith("chat.message.get", {
      sessionKey: "agent:main:a",
      messageId: "entry-1",
      maxChars: 500_000,
    });
  });
});
