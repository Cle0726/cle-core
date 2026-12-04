/* @vitest-environment jsdom */
import { render } from "lit";
import { describe, expect, it } from "vitest";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import { renderMessageGroup } from "./chat-message.ts";

describe("message actions integration", () => {
  it("renders a copy action for a user message", () => {
    const message = { role: "user", content: "hello", timestamp: 1, __openclaw: { id: "entry" } };
    const group: MessageGroup = {
      kind: "group",
      key: "group",
      role: "user",
      timestamp: 1,
      isStreaming: false,
      messages: [{ key: "msg:user:1:0", message }],
    };
    const host = document.createElement("div");
    render(
      renderMessageGroup(group, { showReasoning: false, sessionKey: "agent:main:main" }),
      host,
    );
    expect(
      host.querySelector('.chat-group.user .chat-bubble button[aria-label="复制"]'),
    ).not.toBeNull();
  });
});
