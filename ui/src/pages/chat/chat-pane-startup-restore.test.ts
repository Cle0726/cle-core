import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// K6-15 ask-user: a reload straight into ?session= goes through
// applyGatewaySnapshot -> refreshPageChat(startup) -> finishStartup and never
// through switchPaneSession, so finishStartup must restore the unanswered
// question too (kreview5 #805 7519196120).

const mocks = vi.hoisted(() => ({
  refreshPageChat: vi.fn(async () => {}),
  refreshChatModelAuthStatus: vi.fn(async () => {}),
  syncSelectedSessionMessageSubscription: vi.fn(async () => {}),
  applyChatAgentsList: vi.fn(),
  retryReconnectableQueuedChatSends: vi.fn(async () => {}),
}));

vi.mock("./chat-state.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-state.ts")>()),
  refreshPageChat: mocks.refreshPageChat,
  refreshChatModelAuthStatus: mocks.refreshChatModelAuthStatus,
}));

vi.mock("./chat-history.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-history.ts")>()),
  syncSelectedSessionMessageSubscription: mocks.syncSelectedSessionMessageSubscription,
  applyChatAgentsList: mocks.applyChatAgentsList,
}));

vi.mock("./chat-send.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-send.ts")>()),
  retryReconnectableQueuedChatSends: mocks.retryReconnectableQueuedChatSends,
}));

// Markdown math rendering is irrelevant here; keep katex out of the module graph.
vi.mock("../../lib/rich-math/render-markdown-math.ts", () => ({
  renderMarkdownMath: () => {},
  hasPendingMath: () => false,
}));

import { createAskUserController } from "./ask-user-controller.ts";
import { createPublicProgressController } from "./public-progress-controller.ts";

// unit tests run with isolate: false, so an earlier file in this worker may have
// already evaluated chat-pane.ts and registered "openclaw-chat-pane" from that
// file's module graph (chat-pane.ts:1982-1984 only defines the tag while it is
// free). Reading the tag back would then hand us that file's closure, whose
// refreshPageChat is the real one, so the assertions below would never see a
// call. Re-evaluate the pane graph here and keep the constructor this file's own
// evaluation produced: the tag is registered only while it is still free, never
// under a second name, and the captured prototype is called directly.
type PaneConstructor = { new (): HTMLElement; prototype: object };
const realGet = customElements.get.bind(customElements);
const realDefine = customElements.define.bind(customElements);
let paneCtor: PaneConstructor | undefined;
const getSpy = vi
  .spyOn(customElements, "get")
  .mockImplementation((name: string) =>
    name === "openclaw-chat-pane" ? undefined : realGet(name),
  );
const defineSpy = vi
  .spyOn(customElements, "define")
  .mockImplementation((name: string, ctor: CustomElementConstructor) => {
    if (name === "openclaw-chat-pane") {
      paneCtor = ctor as unknown as PaneConstructor;
    }
    if (!realGet(name)) {
      realDefine(name, ctor);
    }
  });
vi.resetModules();
await import("./chat-pane.ts");
getSpy.mockRestore();
defineSpy.mockRestore();

const SESSION = "agent:main:main";
const RESULT =
  '[[PINKIE_ASK_V1]]{"id":"ask-1","question":"用哪个配色？","options":[' +
  '{"label":"暖粉"},{"label":"冷蓝"}]}\n已把问题展示给用户，正在等用户选择。';

type SnapshotApplier = {
  applyGatewaySnapshot(this: unknown, snapshot: unknown): void;
  loadAssistantIdentity(this: unknown, state: unknown): Promise<void>;
};

function paneProto(): SnapshotApplier {
  if (!paneCtor) {
    throw new Error("the freshly evaluated chat-pane.ts did not define openclaw-chat-pane");
  }
  return paneCtor.prototype as unknown as SnapshotApplier;
}

function harness(
  options: { active?: boolean; askUserController?: { restoreFromHistory: unknown } } = {},
) {
  const restoreFromHistory = vi.fn();
  const sendPendingSkillWorkshopRevision = vi.fn();
  const chatMessages = [
    { role: "assistant", content: "old" },
    { role: "toolresult", toolName: "ask_user", toolCallId: "t1", content: RESULT },
  ];
  const state = {
    sessionKey: SESSION,
    assistantName: "碧琪",
    chatMessages,
    client: null as unknown,
    connected: false,
    hello: null,
    requestUpdate: vi.fn(),
    loadAssistantIdentity: vi.fn(async () => {}),
    resetToolStream: vi.fn(),
  };
  const pane = {
    state,
    loadAssistantIdentity: paneProto().loadAssistantIdentity,
    active: options.active ?? true,
    sessionKey: SESSION,
    paneId: "single",
    connectedClient: null,
    connectionGeneration: 0,
    askUserController: options.askUserController ?? { restoreFromHistory },
    sendPendingSkillWorkshopRevision,
    onPaneSessionChange: vi.fn(),
    context: {
      config: { current: { terminalEnabled: false, assistantIdentity: { name: "Pinkie" } } },
      agents: { state: { agentsList: null }, ensureList: vi.fn(async () => null) },
      gateway: { snapshot: {} },
    },
  };
  const snapshot = {
    client: { request: vi.fn() },
    connected: true,
    hello: null,
    assistantAgentId: "main",
  };
  return {
    pane,
    state,
    snapshot,
    chatMessages,
    restoreFromHistory,
    sendPendingSkillWorkshopRevision,
  };
}

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

// refreshPageChat is the only awaited step before finishStartup
// (chat-pane.ts:1543-1545), so its promise stays pending until the test settles
// it: nothing may be restored before that, and exactly one restore must follow.
// It only ever resolves, so the `.finally(...)` chain never rejects.
let refreshResolvers: Array<() => void> = [];

function settleRefresh() {
  for (const resolve of refreshResolvers.splice(0)) {
    resolve();
  }
}

beforeEach(() => {
  refreshResolvers = [];
  mocks.refreshPageChat.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        refreshResolvers.push(() => resolve());
      }),
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("chat-pane startup ask-user restore", () => {
  it("keeps the default assistant alias when a disconnected snapshot writes the configured name", () => {
    const h = harness();
    h.pane.context.config.current.assistantIdentity.name = "Assistant";
    const controller = createPublicProgressController({
      getSessionKey: () => h.state.sessionKey,
      getAssistantName: () => h.state.assistantName,
      getSettings: () => ({
        chatShowThinking: false,
        chatShowToolCalls: true,
        chatPersistCommentary: true,
      }),
      applySettings: vi.fn(),
      renameAssistant: (name) => {
        h.state.assistantName = name;
      },
      storage: null,
      legacyActive: () => false,
    });
    Object.assign(h.pane, { publicProgressController: controller });
    try {
      paneProto().applyGatewaySnapshot.call(h.pane, {
        ...h.snapshot,
        connected: false,
        client: null,
      });
      expect(h.state.assistantName).toBe("碧琪");
      expect(h.state.requestUpdate).toHaveBeenCalled();
    } finally {
      controller.dispose();
    }
  });

  it("restores the unanswered question after a reload straight into ?session=", async () => {
    const h = harness();
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    expect(mocks.refreshPageChat).toHaveBeenCalledWith(h.state, {
      startup: true,
      awaitHistory: true,
    });
    await flush();
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
    settleRefresh();
    await flush();
    expect(h.restoreFromHistory).toHaveBeenCalledTimes(1);
    expect(h.restoreFromHistory).toHaveBeenCalledWith(h.chatMessages);
    expect(h.sendPendingSkillWorkshopRevision).toHaveBeenCalledWith(SESSION);
  });

  it("does not restore into an inactive pane", async () => {
    const h = harness({ active: false });
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    await flush();
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
    settleRefresh();
    await flush();
    expect(h.sendPendingSkillWorkshopRevision).toHaveBeenCalledWith(SESSION);
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
  });

  it("does not restore when the session changed before startup finished", async () => {
    const h = harness();
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    h.state.sessionKey = "agent:main:other";
    settleRefresh();
    await flush();
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
    expect(h.sendPendingSkillWorkshopRevision).not.toHaveBeenCalled();
  });

  it("shows the card once when switchPaneSession restores the same history again", async () => {
    const onChange = vi.fn();
    const controller = createAskUserController({ getSessionKey: () => SESSION, onChange });
    const h = harness({ askUserController: controller });
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    settleRefresh();
    await flush();
    expect(controller.getSnapshot().card?.record.id).toBe("ask-1");
    expect(controller.getSnapshot().card?.fromHistory).toBe(true);
    // Same history replayed by the switchPaneSession path must be a no-op.
    controller.restoreFromHistory(h.chatMessages);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().card?.record.id).toBe("ask-1");
  });

  it("does not restore when the client went stale before startup finished", async () => {
    const h = harness();
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    h.state.connected = false;
    settleRefresh();
    await flush();
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
  });
});
