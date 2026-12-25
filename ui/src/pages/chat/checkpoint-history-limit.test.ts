import { expect, it, vi } from "vitest";
import { loadChatHistory, type ChatState } from "./chat-history.ts";

it("requests 200 history rows for checkpoint restore without inheriting the ordinary 100-row flight", () => {
  const request = vi.fn(() => new Promise(() => {}));
  const state = {
    client: { request },
    connected: true,
    sessionKey: "agent:main:main",
    chatMessages: [],
    chatLoading: false,
    chatRunId: null,
    hello: null,
  } as unknown as ChatState;
  void loadChatHistory(state);
  void loadChatHistory(state, { checkpointRestore: true });
  expect(request.mock.calls).toEqual([
    ["chat.history", { sessionKey: state.sessionKey, agentId: "main", limit: 100 }],
    ["chat.history", { sessionKey: state.sessionKey, agentId: "main", limit: 200 }],
  ]);
});
