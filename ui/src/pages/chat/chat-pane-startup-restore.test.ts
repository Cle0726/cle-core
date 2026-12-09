import { nothing, render, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatAttachment } from "../../lib/chat/chat-types.ts";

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
import "./chat-pane.ts";
import { createSideBySideController } from "./side-by-side-controller.ts";
import { SIDE_BY_SIDE_MESSAGES, type SideBySideView } from "./side-by-side-helpers.ts";

const SESSION = "agent:main:main";
const RESULT =
  '[[PINKIE_ASK_V1]]{"id":"ask-1","question":"用哪个配色？","options":[' +
  '{"label":"暖粉"},{"label":"冷蓝"}]}\n已把问题展示给用户，正在等用户选择。';

type SnapshotApplier = { applyGatewaySnapshot(this: unknown, snapshot: unknown): void };

function paneProto(): SnapshotApplier {
  const ctor = customElements.get("openclaw-chat-pane");
  if (!ctor) {
    throw new Error("openclaw-chat-pane not defined");
  }
  return ctor.prototype as unknown as SnapshotApplier;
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

afterEach(() => {
  vi.clearAllMocks();
});

describe("chat-pane startup ask-user restore", () => {
  it("restores the unanswered question after a reload straight into ?session=", async () => {
    const h = harness();
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    expect(mocks.refreshPageChat).toHaveBeenCalledWith(h.state, {
      startup: true,
      awaitHistory: true,
    });
    await flush();
    expect(h.restoreFromHistory).toHaveBeenCalledTimes(1);
    expect(h.restoreFromHistory).toHaveBeenCalledWith(h.chatMessages);
    expect(h.sendPendingSkillWorkshopRevision).toHaveBeenCalledWith(SESSION);
  });

  it("does not restore into an inactive pane", async () => {
    const h = harness({ active: false });
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    await flush();
    expect(h.sendPendingSkillWorkshopRevision).toHaveBeenCalledWith(SESSION);
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
  });

  it("does not restore when the session changed before startup finished", async () => {
    const h = harness();
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
    h.state.sessionKey = "agent:main:other";
    await flush();
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
    expect(h.sendPendingSkillWorkshopRevision).not.toHaveBeenCalled();
  });

  it("shows the card once when switchPaneSession restores the same history again", async () => {
    const onChange = vi.fn();
    const controller = createAskUserController({ getSessionKey: () => SESSION, onChange });
    const h = harness({ askUserController: controller });
    paneProto().applyGatewaySnapshot.call(h.pane, h.snapshot);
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
    await flush();
    expect(h.restoreFromHistory).not.toHaveBeenCalled();
  });
});

const MODEL_PAIR = ["provider/a", "provider/b"] as const;
const runningView: SideBySideView = { phase: "running" };

const hosts: HTMLElement[] = [];

function sideBySideHarness() {
  const request = vi.fn(async () => runningView);
  const controller = createSideBySideController({
    isActive: () => true,
    getSessionKey: () => SESSION,
    request,
  });
  const state = {
    connected: true,
    sessionKey: SESSION,
    settings: {},
    sessions: { state: { modelOverrides: {} } },
    chatMessages: [],
    chatToolMessages: [],
    chatStreamSegments: [],
    chatQueue: [],
    chatModelCatalog: [],
    chatModelSwitchPromises: {},
    chatMessage: "   compare this   ",
    chatAttachments: [] as ChatAttachment[],
    handleChatDraftChange: vi.fn((draft: string) => {
      state.chatMessage = draft;
    }),
    handleSendChat: vi.fn(async () => {}),
  };
  const interceptSend = vi.fn(async (send: () => Promise<void>) => send());
  const pane = {
    state,
    paneId: "single",
    context: { agents: { state: { agentsList: null } }, gateway: { snapshot: {} } },
    renderPaneHeader: () => nothing,
    sideBySideController: controller,
    queueSteer: { interceptSend, view: () => null } as
      | { interceptSend: typeof interceptSend; view: () => null }
      | undefined,
  };
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);

  function renderPane() {
    const ctor = customElements.get("openclaw-chat-pane");
    if (!ctor) {
      throw new Error("openclaw-chat-pane not defined");
    }
    const proto = ctor.prototype as { render(this: typeof pane): TemplateResult };
    render(proto.render.call(pane), host);
  }

  function clickSend() {
    renderPane();
    const send = host.querySelector<HTMLButtonElement>(
      ".chat-send-btn:not(.chat-send-btn--stop):not(.chat-send-btn--voice)",
    );
    if (!send) {
      throw new Error("composer send button not rendered");
    }
    send.click();
  }
  function arm() {
    expect(
      controller.arm(SESSION, true, { currentModel: MODEL_PAIR[0], availableModels: MODEL_PAIR }),
    ).toBe(true);
    controller.setPick(SESSION, 1, MODEL_PAIR[1]);
  }
  return { controller, state, request, interceptSend, pane, host, renderPane, clickSend, arm };
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(nothing, host);
    host.remove();
  }
});

describe("chat-pane side-by-side send wiring", () => {
  it("keeps ordinary sends going through queue steer, and directly when it is absent", () => {
    const h = sideBySideHarness();
    h.clickSend();
    expect(h.interceptSend).toHaveBeenCalledOnce();
    expect(h.state.handleSendChat).toHaveBeenCalledOnce();

    h.pane.queueSteer = undefined;
    h.clickSend();
    expect(h.interceptSend).toHaveBeenCalledOnce();
    expect(h.state.handleSendChat).toHaveBeenCalledTimes(2);
    expect(h.request).not.toHaveBeenCalled();
  });

  it("shows the attachment warning without sending or clearing the comparison draft", () => {
    const h = sideBySideHarness();
    h.arm();
    const attachment = { id: "report", mimeType: "application/pdf" };
    h.state.chatAttachments = [attachment];
    const toast = vi.fn();
    window.addEventListener("laolao:toast", toast);
    try {
      h.clickSend();
      expect(toast).toHaveBeenCalledOnce();
      expect(toast.mock.calls[0]?.[0]).toMatchObject({
        detail: { message: SIDE_BY_SIDE_MESSAGES.NO_ATTACH },
      });
      expect(h.state.chatMessage).toBe("   compare this   ");
      expect(h.state.chatAttachments).toEqual([attachment]);
      expect(h.state.handleSendChat).not.toHaveBeenCalled();
      expect(h.interceptSend).not.toHaveBeenCalled();
      expect(h.request).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("laolao:toast", toast);
    }
  });

  it("wires the lost panel dismiss action to the current pane's comparison", async () => {
    const h = sideBySideHarness();
    h.request.mockResolvedValueOnce({ phase: "lost" });
    await h.controller.refresh(SESSION);
    h.request.mockClear();

    h.renderPane();
    const lost = await vi.waitFor(() => {
      const button = h.host.querySelector<HTMLButtonElement>(
        `.pinkie-sbs[data-phase="lost"][data-key="${SESSION}"] .pinkie-sbs__btn`,
      );
      expect(button).not.toBeNull();
      return button!;
    });
    lost.click();
    h.renderPane();
    expect(h.host.querySelector("laolao-side-by-side-panel")).toBeNull();
    expect(h.request).not.toHaveBeenCalled();
  });

  it("starts only the comparison RPC with the current session and trimmed draft", async () => {
    const h = sideBySideHarness();
    h.arm();
    h.clickSend();
    expect(h.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
      key: SESSION,
      models: MODEL_PAIR,
      text: "compare this",
    });
    expect(h.state.handleChatDraftChange).toHaveBeenLastCalledWith("");
    expect(h.state.handleSendChat).not.toHaveBeenCalled();
    expect(h.interceptSend).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(h.controller.view(SESSION)?.phase).toBe("running"));
  });
});
