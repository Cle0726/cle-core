// A sent message going out again (queue edit, checkpoint rollback, edit and resend):
// show what was typed, and keep what its @-mentions pointed at.
import {
  appendMentionBlocks,
  isWholeMentionBlock,
  splitMentionRefs,
} from "../../../../src/shared/chat-mention-refs.js";
import { extractRawText } from "../../lib/chat/message-extract.ts";
import { entryIdOf } from "./message-actions-helpers.ts";

type MentionKeeper = {
  PinkieSessionTools?: { keepMentions?: (key: string, blocks: readonly string[]) => void };
};

export function draftFromSentText(
  text: string,
  sessionKey: string,
  host: object = globalThis,
): string {
  const split = splitMentionRefs(text);
  const keep = (host as MentionKeeper).PinkieSessionTools?.keepMentions;
  // Without the composer's mention support the blocks stay, so nothing is lost.
  if (!split.blocks.length || !keep) {
    return text;
  }
  keep(sessionKey, split.blocks);
  return split.text;
}

type Request = (method: string, params: Record<string, unknown>) => Promise<unknown>;

const blocksOf = (message: unknown): string[] =>
  message && typeof message === "object"
    ? splitMentionRefs(extractRawText(message) ?? "").blocks
    : [];

/**
 * The edited text with the references it still mentions, read from the original message.
 * A string unless the history list had cut the message and it must be fetched whole.
 */
export function editedTextWithReferences(
  messages: readonly unknown[],
  detail: { entryId: string; text: string },
  sessionKey: string,
  request: Request,
): string | Promise<string> {
  const blocks = blocksOf(messages.find((message) => entryIdOf(message) === detail.entryId));
  if (blocks.every(isWholeMentionBlock)) {
    return appendMentionBlocks(detail.text, blocks);
  }
  return request("chat.message.get", {
    sessionKey,
    messageId: detail.entryId,
    maxChars: 500_000,
  }).then((full) =>
    appendMentionBlocks(
      detail.text,
      blocksOf((full as { message?: unknown } | null)?.message).filter(isWholeMentionBlock),
    ),
  );
}
