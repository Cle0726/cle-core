// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatQueueItem } from "../../lib/chat/chat-types.ts";
import { createStorageMock } from "../../test-helpers/storage.ts";
import {
  ChatComposerPersistenceController,
  loadChatComposerSnapshot,
  persistChatComposerState,
  pinkieComposerReadOnly,
  removeStoredChatComposerQueueItem,
  restoreChatComposerState,
} from "./composer-persistence.ts";

function createState(overrides: Partial<Parameters<typeof persistChatComposerState>[0]> = {}) {
  return {
    settings: { gatewayUrl: "ws://gateway.test/control" },
    sessionKey: "agent:lily:main",
    chatMessage: "",
    chatQueue: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal("sessionStorage", createStorageMock());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("chat composer persistence", () => {
  it("restores draft text and queued messages for the same gateway session", () => {
    const queue: ChatQueueItem[] = [
      {
        id: "queued-1",
        text: "follow up after tools finish",
        createdAt: 1,
        attachments: [
          {
            id: "att-1",
            mimeType: "image/png",
            fileName: "screen.png",
            dataUrl: "data:image/png;base64,AAA",
          },
        ],
      },
    ];
    persistChatComposerState(
      createState({
        chatMessage: "unsent draft",
        chatQueue: queue,
      }),
    );

    const restored = createState();
    expect(restoreChatComposerState(restored)).toBe(true);

    expect(restored.chatMessage).toBe("unsent draft");
    expect(restored.chatQueue).toEqual(queue);
  });

  it("preserves Skill Workshop revision metadata on queued sends", () => {
    persistChatComposerState(
      createState({
        chatQueue: [
          {
            id: "revision-queued",
            text: "Make the support files 5",
            createdAt: 1,
            sessionKey: "agent:lily:main",
            agentId: "lily",
            sendState: "waiting-reconnect",
            skillWorkshopRevision: {
              proposalId: "support-file-sampler-20260531-68207b7b7f",
              agentId: "proposal-owner",
            },
          },
        ],
      }),
    );

    const restored = createState();
    expect(restoreChatComposerState(restored)).toBe(true);

    expect(restored.chatQueue).toEqual([
      {
        id: "revision-queued",
        text: "Make the support files 5",
        createdAt: 1,
        sessionKey: "agent:lily:main",
        agentId: "lily",
        sendState: "waiting-reconnect",
        skillWorkshopRevision: {
          proposalId: "support-file-sampler-20260531-68207b7b7f",
          agentId: "proposal-owner",
        },
      },
    ]);
  });

  it("scopes persisted composers by gateway and session key", () => {
    persistChatComposerState(createState({ chatMessage: "main draft" }));

    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://gateway.test/control" } },
        "agent:lily:other",
      ),
    ).toBeNull();
    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://other-gateway.test/control" } },
        "agent:lily:main",
      ),
    ).toBeNull();
  });

  it("scopes global-session composers by selected agent", () => {
    const queued: ChatQueueItem = {
      id: "queued-global",
      text: "agent-specific prompt",
      createdAt: 1,
      sessionKey: "global",
      agentId: "agent-a",
    };
    persistChatComposerState(
      createState({
        assistantAgentId: "agent-a",
        sessionKey: "global",
        chatMessage: "agent A draft",
        chatQueue: [queued],
      }),
    );

    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://gateway.test/control" }, assistantAgentId: "agent-b" },
        "global",
      ),
    ).toBeNull();

    const restored = createState({ assistantAgentId: "agent-a", sessionKey: "global" });
    expect(restoreChatComposerState(restored)).toBe(true);
    expect(restored.chatMessage).toBe("agent A draft");
    expect(restored.chatQueue).toEqual([queued]);
  });

  it("clears the stored session when both draft and queue are empty", () => {
    persistChatComposerState(createState({ chatMessage: "clear me" }));
    persistChatComposerState(createState());

    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://gateway.test/control" } },
        "agent:lily:main",
      ),
    ).toBeNull();
  });

  it("does not restore queued attachments without payload data", () => {
    persistChatComposerState(
      createState({
        chatQueue: [
          {
            id: "queued-1",
            text: "needs attachment",
            createdAt: 1,
            attachments: [{ id: "att-1", mimeType: "image/png", fileName: "screen.png" }],
          },
        ],
      }),
    );

    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://gateway.test/control" } },
        "agent:lily:main",
      ),
    ).toBeNull();
  });

  it("keeps in-memory queue items when the stored snapshot only has a draft", () => {
    persistChatComposerState(createState({ chatMessage: "stored draft" }));
    const restored = createState({
      chatQueue: [{ id: "queued-1", text: "memory queue", createdAt: 1 }],
    });

    expect(restoreChatComposerState(restored)).toBe(true);

    expect(restored.chatMessage).toBe("stored draft");
    expect(restored.chatQueue).toEqual([{ id: "queued-1", text: "memory queue", createdAt: 1 }]);
  });

  it("keeps failed queued messages failed after restore", () => {
    const failed: ChatQueueItem = {
      id: "failed-1",
      text: "manual retry only",
      createdAt: 1,
      sendError: "send blocked",
      sendRunId: "run-failed",
      sendState: "failed",
    };
    persistChatComposerState(createState({ chatQueue: [failed] }));

    const restored = createState();
    expect(restoreChatComposerState(restored)).toBe(true);

    expect(restored.chatQueue).toEqual([failed]);
  });

  it("does not restore in-flight sends that may already have reached the gateway", () => {
    persistChatComposerState(
      createState({
        chatQueue: [
          {
            id: "sending-1",
            text: "possibly already sent",
            createdAt: 1,
            sendRunId: "run-sending",
            sendState: "sending",
          },
        ],
      }),
    );

    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://gateway.test/control" } },
        "agent:lily:main",
      ),
    ).toBeNull();
  });

  it("restores pre-request model-wait sends for manual retry only", () => {
    persistChatComposerState(
      createState({
        chatQueue: [
          {
            id: "waiting-model-1",
            text: "not sent yet",
            createdAt: 1,
            sendRunId: "run-waiting-model",
            sendState: "waiting-model",
          },
        ],
      }),
    );

    const restored = createState();
    expect(restoreChatComposerState(restored)).toBe(true);

    expect(restored.chatQueue).toEqual([
      {
        id: "waiting-model-1",
        text: "not sent yet",
        createdAt: 1,
        sendRunId: "run-waiting-model",
        sendState: "failed",
        sendError: "Model selection was interrupted. Review and retry when ready.",
      },
    ]);
  });

  it("removes one stored queued item without dropping the stored draft", () => {
    persistChatComposerState(
      createState({
        chatMessage: "keep this draft",
        chatQueue: [
          { id: "remove-me", text: "stale queued send", createdAt: 1 },
          { id: "keep-me", text: "still queued", createdAt: 2 },
        ],
      }),
    );

    removeStoredChatComposerQueueItem(createState(), "agent:lily:main", "remove-me");

    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://gateway.test/control" } },
        "agent:lily:main",
      ),
    ).toEqual({
      draft: "keep this draft",
      queue: [{ id: "keep-me", text: "still queued", createdAt: 2 }],
    });
  });

  it("does not restore steered messages tied to a previous active run", () => {
    persistChatComposerState(
      createState({
        chatQueue: [
          {
            id: "steered-1",
            text: "stale steer",
            createdAt: 1,
            kind: "steered",
            pendingRunId: "run-before-refresh",
          },
        ],
      }),
    );

    expect(
      loadChatComposerSnapshot(
        { settings: { gatewayUrl: "ws://gateway.test/control" } },
        "agent:lily:main",
      ),
    ).toBeNull();
  });
});

describe("C.le. queue unconfirmed", () => {
  const scope = { settings: { gatewayUrl: "ws://gateway.test/control" } };

  it("keeps unconfirmed conversation-line items across refresh even with a pending run", () => {
    persistChatComposerState(
      createState({
        sessionKey: "agent:main:main",
        chatQueue: [
          {
            id: "unconfirmed-1",
            text: "did this arrive?",
            createdAt: 1,
            kind: "steered",
            pendingRunId: "run-before-refresh",
            sessionKey: "agent:main:main",
            sendState: "unconfirmed",
          },
        ],
      }),
    );

    expect(loadChatComposerSnapshot(scope, "agent:main:main")?.queue).toEqual([
      {
        id: "unconfirmed-1",
        text: "did this arrive?",
        createdAt: 1,
        kind: "queued",
        sessionKey: "agent:main:main",
        sendState: "unconfirmed",
      },
    ]);
  });

  it.each([
    "agent:main:main",
    "agent:project:main",
    "agent:thinking:main",
    "agent:learning:main",
    "agent:unrestricted:main",
  ])("restores the unconfirmed state for %s", (sessionKey) => {
    persistChatComposerState(
      createState({
        sessionKey,
        chatQueue: [
          {
            id: "unconfirmed-1",
            text: "did this arrive?",
            createdAt: 1,
            sessionKey,
            sendState: "unconfirmed",
          },
        ],
      }),
    );

    const restored = createState({ sessionKey });
    expect(restoreChatComposerState(restored)).toBe(true);
    expect(restored.chatQueue.map((item) => item.sendState)).toEqual(["unconfirmed"]);
  });

  it.each(["agent:metre:main", "agent:other:main", "agent:lily:main"])(
    "keeps upstream queue semantics for %s",
    (sessionKey) => {
      persistChatComposerState(
        createState({
          sessionKey,
          chatQueue: [
            {
              id: "pending-1",
              text: "tied to a run",
              createdAt: 1,
              pendingRunId: "run-before-refresh",
              sessionKey,
              sendState: "unconfirmed",
            },
            {
              id: "idle-1",
              text: "not tied to a run",
              createdAt: 2,
              sessionKey,
              sendState: "unconfirmed",
            },
          ],
        }),
      );

      const queue = loadChatComposerSnapshot(scope, sessionKey)?.queue ?? [];
      expect(queue.map((item) => item.id)).toEqual(["idle-1"]);
      expect(queue[0]?.sendState).toBeUndefined();
    },
  );
});

describe("C.le. composer drafts survive refresh and restart (Super Pinkie patch apply-composer-drafts)", () => {
  const scope = { settings: { gatewayUrl: "ws://gateway.test/control" } };
  const gatewayKey = `openclaw.control.chatComposer.v1:${encodeURIComponent("ws://gateway.test/control")}`;
  const durableKey = (sessionKey: string, agentId: string) =>
    `pinkie.composerDraft.v2:${gatewayKey}:${encodeURIComponent(`${sessionKey}\u0000agent:${agentId}`)}`;
  const readDurable = (sessionKey: string, agentId: string) =>
    JSON.parse(localStorage.getItem(durableKey(sessionKey, agentId)) ?? "null") as {
      draft?: string;
    } | null;
  const host = { addController: vi.fn() } as unknown as ConstructorParameters<
    typeof ChatComposerPersistenceController
  >[0];

  function stubDocument(panes: Array<{ state: unknown }> = []) {
    const listeners = new Map<string, (event: Event) => void>();
    const doc = {
      querySelectorAll: vi.fn(() => panes),
      querySelector: vi.fn(() => panes[0] ?? null),
      documentElement: { hasAttribute: () => false },
      addEventListener: vi.fn((type: string, listener: (event: Event) => void) => {
        listeners.set(type, listener);
      }),
      removeEventListener: vi.fn((type: string, listener: (event: Event) => void) => {
        if (listeners.get(type) === listener) {
          listeners.delete(type);
        }
      }),
    };
    vi.stubGlobal("document", doc);
    return { doc, listeners };
  }

  beforeEach(() => {
    vi.stubGlobal("localStorage", createStorageMock());
  });

  afterEach(() => {
    // oxlint-disable-next-line eslint/no-underscore-dangle -- cross-bundle window hook
    delete (globalThis as { __pinkieDurableComposerInput?: boolean }).__pinkieDurableComposerInput;
    vi.useRealTimers();
  });

  it("keeps an unfinished draft, not the queue, after the session store is gone (App restart)", () => {
    persistChatComposerState(
      createState({
        chatMessage: "未写完的草稿",
        chatQueue: [{ id: "queued-1", text: "排队的消息", createdAt: 1 }],
      }),
    );
    expect(readDurable("agent:lily:main", "lily")).toMatchObject({ draft: "未写完的草稿" });

    vi.stubGlobal("sessionStorage", createStorageMock());
    const restored = createState();
    expect(restoreChatComposerState(restored)).toBe(true);
    expect(restored.chatMessage).toBe("未写完的草稿");
    expect(restored.chatQueue).toEqual([]);
  });

  it("drops the durable copy once the draft is cleared", () => {
    persistChatComposerState(createState({ chatMessage: "写了又删" }));
    persistChatComposerState(createState({ chatMessage: "" }));
    expect(readDurable("agent:lily:main", "lily")).toBeNull();

    vi.stubGlobal("sessionStorage", createStorageMock());
    expect(loadChatComposerSnapshot(scope, "agent:lily:main")).toBeNull();
  });

  it("never evicts unfinished drafts by session count; queue-only sessions stay bounded", () => {
    vi.useFakeTimers();
    let now = 1_000;
    for (let index = 0; index < 25; index++) {
      vi.setSystemTime(now++);
      persistChatComposerState(
        createState({ sessionKey: `agent:lily:draft-${index}`, chatMessage: `草稿 ${index}` }),
      );
    }
    for (let index = 0; index < 25; index++) {
      vi.setSystemTime(now++);
      persistChatComposerState(
        createState({
          sessionKey: `agent:lily:queue-${index}`,
          chatQueue: [{ id: `q-${index}`, text: "排队", createdAt: 1 }],
        }),
      );
    }

    const stored = JSON.parse(sessionStorage.getItem(gatewayKey) ?? "null") as {
      sessions: Record<string, { draft?: string; queue?: unknown[] }>;
    };
    const entries = Object.values(stored.sessions);
    expect(entries.filter((entry) => entry.draft).length).toBe(25);
    expect(entries.filter((entry) => !entry.draft && entry.queue?.length).length).toBe(20);
  });

  it("saves a draft edit on the next state update instead of waiting for the debounce", () => {
    const state = createState({ sessionKey: "agent:main:main" });
    const controller = new ChatComposerPersistenceController(host, () => state);
    controller.start();
    state.chatMessage = "刚打的字";
    controller.persistChangedState();
    expect(loadChatComposerSnapshot(scope, "agent:main:main")?.draft).toBe("刚打的字");
    controller.stop();
  });

  it("flushes when the page is hidden, mirrors composer keystrokes and detaches on stop", () => {
    const state = createState({ sessionKey: "agent:main:main" });
    const pane = { state };
    const { doc, listeners } = stubDocument([pane]);
    const controller = new ChatComposerPersistenceController(host, () => state);
    controller.start();

    const flush = listeners.get("visibilitychange");
    expect(flush).toBeTypeOf("function");
    state.chatMessage = "切走前的草稿";
    flush?.(new Event("visibilitychange"));
    expect(loadChatComposerSnapshot(scope, "agent:main:main")?.draft).toBe("切走前的草稿");

    const input = listeners.get("input");
    expect(input).toBeTypeOf("function");
    const textarea: { value: string; closest: (selector: string) => unknown } = {
      value: "按键即存",
      closest: (selector) =>
        selector === ".agent-chat__composer-combobox textarea"
          ? textarea
          : selector === "openclaw-chat-pane"
            ? pane
            : null,
    };
    input?.({ target: textarea } as unknown as Event);
    expect(readDurable("agent:main:main", "main")).toMatchObject({ draft: "按键即存" });
    // Input events outside the composer never touch the draft backup.
    input?.({ target: { value: "别的输入框", closest: () => null } } as unknown as Event);
    expect(readDurable("agent:main:main", "main")).toMatchObject({ draft: "按键即存" });

    controller.stop();
    expect(doc.removeEventListener).toHaveBeenCalledWith("visibilitychange", flush, {
      capture: true,
    });
    expect(listeners.has("visibilitychange")).toBe(false);
  });

  it("keeps secondary split panes read-only so they cannot overwrite the primary pane's draft", () => {
    const primary = createState({ sessionKey: "agent:main:main", chatMessage: "主窗格的草稿" });
    const secondary = createState({ sessionKey: "agent:main:main", chatMessage: "副窗格的草稿" });
    stubDocument([{ state: primary }, { state: secondary }]);
    expect(pinkieComposerReadOnly(primary)).toBe(false);
    expect(pinkieComposerReadOnly(secondary)).toBe(true);
    expect(pinkieComposerReadOnly(createState())).toBe(false);

    persistChatComposerState(primary);
    persistChatComposerState(secondary);
    expect(loadChatComposerSnapshot(scope, "agent:main:main")?.draft).toBe("主窗格的草稿");

    vi.stubGlobal("__pinkieReadingViews", {
      isReading: (pane: { state: unknown }) => pane.state === primary,
    });
    expect(pinkieComposerReadOnly(primary)).toBe(true);
    expect(pinkieComposerReadOnly(secondary)).toBe(false);
  });
});
