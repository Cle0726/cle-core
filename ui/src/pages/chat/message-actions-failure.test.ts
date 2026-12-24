/* @vitest-environment jsdom */
import { render } from "lit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderChatThread, resetChatThreadPresentationState } from "./components/chat-thread.ts";
import { FAILURE_SAY } from "./message-actions-bridge.ts";
import { createMessageFailureController } from "./message-actions-failure.ts";

function fixture() {
  document.body.innerHTML = `<openclaw-chat-pane><div class="chat-thread-inner">
    <div class="chat-group user"><div class="chat-bubble" data-message-id="msg:user"></div></div>
    <div class="chat-group assistant"><div class="chat-bubble"><div class="chat-text">这次回复没能完成，请稍后再试。</div></div></div>
  </div></openclaw-chat-pane>`;
  const pane = Object.assign(
    document.querySelector("openclaw-chat-pane") as unknown as HTMLElement,
    {
      state: {
        sessionKey: "agent:chat:a",
        chatMessages: [
          { id: "user", role: "user", timestamp: 1000, __openclaw: { id: "e1" } },
        ] as Array<{
          id?: string;
          role: string;
          timestamp: number;
          content?: string;
          stopReason?: string;
          __openclaw: { id: string };
        }>,
      },
    },
  );
  const result = {
    failure: {
      at: 2000,
      kind: "account",
      model: "p/a",
      resetText: "今天 17:44",
      reason: "<b>error</b>",
    },
    suggestion: "p/b",
  };
  const request = vi.fn(
    async (
      _method: string,
      _params: Record<string, unknown>,
      _timeout: number,
    ): Promise<unknown> => ({ ok: true }),
  );
  request.mockImplementation(async (method) =>
    method === "pinkie.model.failure" ? result : { ok: true },
  );
  const reload = vi.fn(async () => {});
  const busy = vi.fn(() => false);
  const controller = createMessageFailureController({
    document,
    request,
    modelNames: async () =>
      new Map([
        ["p/a", "Model A"],
        ["p/b", "Model B"],
      ]),
    busy,
    say: (f, name) =>
      (FAILURE_SAY[f.kind as keyof typeof FAILURE_SAY] || FAILURE_SAY.other)(name, f.resetText),
    reload,
    schedule: () => {},
  });
  const button = () => document.querySelector<HTMLButtonElement>(".pinkie-fail__switch")!;
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    controller.paint();
  };
  return { pane, result, request, reload, controller, button, flush, busy };
}

describe("native model failure card", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("discovers a collapsed failure summary rendered by the native chat thread", async () => {
    const f = fixture();
    const messages = [
      { role: "assistant", content: "", timestamp: 500, __openclaw: { id: "ordinary-empty" } },
      { role: "user", content: "hello", timestamp: 1000, __openclaw: { id: "e1" } },
      {
        role: "assistant",
        stopReason: "error",
        content: "",
        timestamp: 1500,
        __openclaw: { id: "e2" },
      },
    ];
    f.pane.state.chatMessages = messages;
    f.pane.replaceChildren();
    render(
      renderChatThread({
        paneId: "model-failure",
        sessionKey: f.pane.state.sessionKey,
        assistantName: "Assistant",
        assistantAvatar: null,
        loading: false,
        messages,
        toolMessages: [],
        streamSegments: [],
        stream: null,
        streamStartedAt: null,
        queue: [],
        showThinking: false,
        showToolCalls: false,
        sessions: null,
        onDraftChange: vi.fn(),
        onSend: vi.fn(),
      }),
      f.pane,
    );
    // Verify real markup rather than the controller's synthetic fixture.
    expect(f.pane.querySelectorAll(".chat-group.assistant")).toHaveLength(1);
    expect(
      f.pane.querySelector(".chat-group.assistant .chat-bubble .chat-text")?.textContent,
    ).toContain("这次回复没能完成");
    f.controller.paint();
    await f.flush();
    expect(f.button()?.textContent).toContain("Model B");
    resetChatThreadPresentationState("model-failure");
  });

  it("rejects stale failure timestamps, and hides the old suggestion after a newer user prompt", async () => {
    const f = fixture();
    const lastBubble = document.querySelector<HTMLElement>(".chat-group.assistant .chat-bubble")!;
    lastBubble.dataset.messageId = "msg:assistant";
    f.pane.state.chatMessages.push({
      id: "assistant",
      role: "assistant",
      timestamp: 3000,
      __openclaw: { id: "e2" },
    });
    f.controller.paint();
    await f.flush();
    expect(document.querySelector(".pinkie-fail")).toBeNull();
    f.controller.invalidate();
    lastBubble.removeAttribute("data-message-id");
    f.pane.state.chatMessages[0]!.timestamp = 3000;
    f.controller.paint();
    await f.flush();
    expect(document.querySelector(".pinkie-fail__why")).not.toBeNull();
    expect(f.button()).toBeNull();
  });

  it("renders catalog names, reset text and safe raw reason; switches once then reloads", async () => {
    const f = fixture();
    f.controller.paint();
    await f.flush();
    expect(document.querySelector(".pinkie-fail__why")?.textContent).toContain("今天 17:44 恢复");
    expect(document.querySelector(".pinkie-fail__raw code")?.textContent).toBe("<b>error</b>");
    expect(document.querySelector(".pinkie-fail__raw b")).toBeNull();
    const button = f.button();
    expect(button.textContent).toBe("换成 Model B 再发一次");
    button.click();
    button.click();
    await f.flush();
    expect(f.request.mock.calls.filter(([m]) => m === "sessions.patch")).toEqual([
      ["sessions.patch", { key: "agent:chat:a", agentId: "chat", model: "p/b" }, 15000],
    ]);
    expect(f.request.mock.calls.filter(([m]) => m === "pinkie.chat.regenerate")).toEqual([
      ["pinkie.chat.regenerate", { key: "agent:chat:a", entryId: "e1", model: "p/b" }, 45000],
    ]);
    expect(f.reload).toHaveBeenCalledWith(f.pane, "agent:chat:a", "e1");
  });

  it("keeps busy and read-only sessions from sending and does not display transport error text", async () => {
    const f = fixture();
    f.busy.mockReturnValue(true);
    f.controller.paint();
    await f.flush();
    expect(f.button()?.disabled).toBe(true);
    f.button().click();
    expect(f.request.mock.calls.some(([m]) => m === "sessions.patch")).toBe(false);
    f.busy.mockReturnValue(false);
    f.controller.paint();
    f.request.mockRejectedValueOnce(new Error("secret-like transport failure"));
    f.button().click();
    await f.flush();
    expect(document.querySelector(".pinkie-fail [role=status]")?.textContent).toBe(
      "没换成模型，请稍后再试",
    );
    expect(document.querySelector(".pinkie-fail")?.textContent).not.toContain("secret-like");
    f.controller.invalidate();
    f.pane.state.sessionKey = "agent:chat:subagent:read-only";
    f.controller.paint();
    await f.flush();
    expect(f.button()).toBeNull();
  });

  it("discard stale failure replies through session generation changes, including A-B-A", async () => {
    const f = fixture();
    let release: (v: unknown) => void = () => {};
    f.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    f.controller.paint();
    f.pane.state.sessionKey = "agent:chat:b";
    f.controller.invalidate();
    f.pane.state.sessionKey = "agent:chat:a";
    release(f.result);
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector(".pinkie-fail")).toBeNull();
  });

  it("does not regenerate when a model switch reply arrives after navigating away", async () => {
    const f = fixture();
    f.controller.paint();
    await f.flush();
    let release: (v: unknown) => void = () => {};
    f.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    f.button().click();
    f.pane.state.sessionKey = "agent:chat:b";
    f.controller.invalidate();
    release({ ok: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(f.request.mock.calls.some(([m]) => m === "pinkie.chat.regenerate")).toBe(false);
    expect(f.reload).not.toHaveBeenCalled();
  });

  it("preserves a usable original card on lookup failure and never offers a switch for busy failures", async () => {
    const f = fixture();
    f.request.mockRejectedValueOnce(new Error("unavailable"));
    f.controller.paint();
    await f.flush();
    expect(document.querySelector("[data-pinkie-fail]")).toBeNull();
    f.result.failure.kind = "busy";
    f.controller.invalidate();
    f.controller.paint();
    await f.flush();
    expect(document.querySelector(".pinkie-fail__why")?.textContent).toContain("正忙");
    expect(f.button()).toBeNull();
  });
});
