/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import type { ChatHost } from "./chat-send.ts";

const history = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("./chat-history.ts", async (original) => ({
  ...(await original<typeof import("./chat-history.ts")>()),
  loadChatHistory: history,
}));
import { handleEditChatMessage } from "./chat-send.ts";

function host(request: ReturnType<typeof vi.fn>) {
  return {
    sessionKey: "agent:main:main",
    client: { request },
    chatRunId: null,
    chatSending: false,
    chatStream: null,
  } as unknown as ChatHost;
}
const detail = { messageKey: "msg:user:1:0", entryId: "entry-1", text: "  edited  " };

describe("message edit gateway wiring", () => {
  it("uses the branch endpoint and reloads the same session after success", async () => {
    history.mockClear();
    const request = vi.fn().mockResolvedValue({ ok: true });
    const state = host(request);
    await handleEditChatMessage(state, detail);
    expect(request).toHaveBeenCalledWith("pinkie.chat.edit", {
      key: state.sessionKey,
      entryId: "entry-1",
      text: "  edited  ",
    });
    expect(history).toHaveBeenCalledWith(state);
  });
  it("does not reload and reports a rejected edit", async () => {
    history.mockClear();
    const state = host(vi.fn().mockResolvedValue({ ok: false, error: "\u4fee\u6539\u5931\u8d25" }));
    await handleEditChatMessage(state, detail);
    expect(history).not.toHaveBeenCalled();
    expect(state.chatError).toContain("\u4fee\u6539\u5931\u8d25");
  });
  it("does not edit a running or read-only session", async () => {
    const request = vi.fn();
    const state = host(request);
    state.chatSending = true;
    await handleEditChatMessage(state, detail);
    state.chatSending = false;
    state.sessionKey = "agent:main:subagent:one";
    await handleEditChatMessage(state, detail);
    expect(request).not.toHaveBeenCalled();
  });
  it("does not refresh a different session after an asynchronous edit", async () => {
    history.mockClear();
    let finish!: (result: { ok: boolean }) => void;
    const state = host(
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      ),
    );
    const pending = handleEditChatMessage(state, detail);
    state.sessionKey = "agent:main:other";
    finish({ ok: true });
    await pending;
    expect(history).not.toHaveBeenCalled();
  });
});
