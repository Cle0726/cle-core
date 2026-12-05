import { describe, expect, it } from "vitest";
import {
  clearQuotedReply,
  consumeQuotedReplyForSubmit,
  hasQuotedReply,
  NO_QUOTED_REPLY,
  setQuotedReply,
  type QuotedMessage,
} from "./quote-reply-store.ts";

const MESSAGE_A: QuotedMessage = { messageId: "m-1", excerpt: "first message", authorLabel: "Alice" };
const MESSAGE_B: QuotedMessage = { messageId: "m-2", excerpt: "second message" };

describe("setQuotedReply / clearQuotedReply", () => {
  it("attaches a message as the pill state", () => {
    expect(setQuotedReply(MESSAGE_A)).toEqual(MESSAGE_A);
  });

  it("replaces rather than stacks when a second message is quoted", () => {
    const first = setQuotedReply(MESSAGE_A);
    const second = setQuotedReply(MESSAGE_B);
    expect(first).toEqual(MESSAGE_A);
    expect(second).toEqual(MESSAGE_B);
  });

  it("clears back to the shared empty state", () => {
    expect(clearQuotedReply()).toBe(NO_QUOTED_REPLY);
  });
});

describe("hasQuotedReply", () => {
  it("is false for the empty state and true once a message is attached", () => {
    expect(hasQuotedReply(NO_QUOTED_REPLY)).toBe(false);
    expect(hasQuotedReply(setQuotedReply(MESSAGE_A))).toBe(true);
  });
});

describe("consumeQuotedReplyForSubmit", () => {
  it("returns null quoted and the empty state when nothing was attached", () => {
    const result = consumeQuotedReplyForSubmit(NO_QUOTED_REPLY);
    expect(result.quoted).toBeNull();
    expect(result.next).toBe(NO_QUOTED_REPLY);
  });

  it("returns the attached message and clears the state in one step", () => {
    const attached = setQuotedReply(MESSAGE_A);
    const result = consumeQuotedReplyForSubmit(attached);
    expect(result.quoted).toEqual(MESSAGE_A);
    expect(result.next).toBe(NO_QUOTED_REPLY);
  });

  it("does not mutate the input state", () => {
    const attached = setQuotedReply(MESSAGE_B);
    consumeQuotedReplyForSubmit(attached);
    expect(attached).toEqual(MESSAGE_B);
  });
});
