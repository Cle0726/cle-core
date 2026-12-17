// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { DeskConversationController } from "./conversation.ts";
import { createDeskChatController } from "./desk-chat.ts";
import { createDeskKit } from "./desk-kit.ts";

it("loads the new session immediately and isolates pending strip reads", async () => {
  vi.useFakeTimers();
  const root = document.body.appendChild(document.createElement("div"));
  const thread = root.appendChild(document.createElement("div"));
  let key = "agent:learning:a";
  const conversation = {
    active: () => true,
    sessionKey: () => key,
    root: () => root,
    thread: () => thread,
  } as unknown as DeskConversationController;
  const reads: Array<(data: Record<string, unknown>) => void> = [];
  const kit = createDeskKit();
  const chat = createDeskChatController({
    kit: () => kit,
    desk: () => null,
    conversation: () => conversation,
    fallbackGatewayRequest: async (method) => {
      if (method !== "pinkie.learning.desk.today") {
        return {};
      }
      return new Promise<Record<string, unknown>>((resolve) => {
        reads.push(resolve);
      });
    },
  });
  try {
    await vi.advanceTimersByTimeAsync(20);
    key = "agent:learning:b";
    chat.schedule();
    await vi.advanceTimersByTimeAsync(20);
    expect(reads).toHaveLength(2);
    reads[0]({ focus: { title: "old" } });
    await vi.advanceTimersByTimeAsync(0);
    chat.reload();
    expect(reads).toHaveLength(2);
    expect(root.textContent).not.toContain("old");
    reads[1]({ focus: { title: "new" } });
    await vi.advanceTimersByTimeAsync(0);
    expect(root.querySelector(".pk-tonight-topic")?.textContent).toBe("new");
  } finally {
    chat.destroy();
    root.remove();
    vi.useRealTimers();
  }
});
