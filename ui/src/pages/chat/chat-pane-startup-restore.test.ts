import { nothing, render, type TemplateResult } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

import { createAskUserController, type AskUserControllerApi } from "./ask-user-controller.ts";
import type { ChatPageHost } from "./chat-state.ts";
import { createPublicProgressController } from "./public-progress-controller.ts";
import {
  createSideBySideController,
  type SideBySideBridge,
  type SideBySideController,
  type SideBySideRequestFn,
} from "./side-by-side-controller.ts";
import {
  SIDE_BY_SIDE_MESSAGES,
  sideBySidePairStorageKey,
  type SideBySideView,
} from "./side-by-side-helpers.ts";

// unit tests run with isolate: false, so an earlier file in this worker may have
// already evaluated chat-pane.ts and registered "openclaw-chat-pane" from that
// file's module graph (chat-pane.ts:2175-2177 only defines the tag while it is
// free). Reading that tag back would hand us the other file's class: the
// process-card test registers one whose renderChat is mocked away and
// chat-page.test.ts a bare HTMLElement, so the assertions below would run
// against a foreign closure. Re-evaluate the pane graph here and keep the class
// this evaluation produced: the shared tag is neither read nor registered from
// here, that class is registered under a tag only this file uses, and every pane
// this file renders or mounts comes from it.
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
      return;
    }
    if (!realGet(name)) {
      realDefine(name, ctor);
    }
  });
vi.resetModules();
await import("./chat-pane.ts");
getSpy.mockRestore();
defineSpy.mockRestore();
if (!paneCtor) {
  throw new Error("the freshly evaluated chat-pane.ts did not define openclaw-chat-pane");
}
const capturedPaneCtor = paneCtor;

// The registry refuses a second name for a class it already holds, so this file
// never takes the shared tag: it claims a private one and mounts through it,
// whatever another file registered under "openclaw-chat-pane" first.
function claimPaneTag(ctor: CustomElementConstructor): string {
  let tag = "openclaw-chat-pane-startup-restore";
  for (let suffix = 2; realGet(tag); suffix += 1) {
    tag = `openclaw-chat-pane-startup-restore-${suffix}`;
  }
  realDefine(tag, ctor);
  return tag;
}
const PANE_TAG = claimPaneTag(capturedPaneCtor);

const SESSION = "agent:main:main";
const RESULT =
  '[[PINKIE_ASK_V1]]{"id":"ask-1","question":"用哪个配色？","options":[' +
  '{"label":"暖粉"},{"label":"冷蓝"}]}\n已把问题展示给用户，正在等用户选择。';

type SnapshotApplier = {
  applyGatewaySnapshot(this: unknown, snapshot: unknown): void;
  loadAssistantIdentity(this: unknown, state: unknown): Promise<void>;
};

function paneProto(): SnapshotApplier {
  return capturedPaneCtor.prototype as unknown as SnapshotApplier;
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
    expect(h.restoreFromHistory).toHaveBeenCalledWith(h.chatMessages, SESSION);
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

const MODEL_PAIR = ["provider/a", "provider/b"] as const;
const runningView: SideBySideView & { ok: true; active: true; id: string } = {
  ok: true,
  active: true,
  id: "synthetic-id",
  phase: "running",
};

const hosts: HTMLElement[] = [];

function sideBySideHarness() {
  const request = vi.fn<SideBySideRequestFn>(async () => runningView);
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
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  const pane = {
    state,
    active: true,
    attachmentSessionGeneration: 0,
    querySelector: host.querySelector.bind(host),
    querySelectorAll: host.querySelectorAll.bind(host),
    contains: host.contains.bind(host),
    paneId: "single",
    context: { agents: { state: { agentsList: null } }, gateway: { snapshot: {} } },
    renderPaneHeader: () => nothing,
    sideBySideController: controller,
    queueSteer: { interceptSend, view: () => null } as
      | { interceptSend: typeof interceptSend; view: () => null }
      | undefined,
  };
  function renderPane() {
    const proto = capturedPaneCtor.prototype as { render(this: typeof pane): TemplateResult };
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

type MountedSideBySidePane = {
  pane: HTMLElement & {
    state: ChatPageHost;
    requestUpdate(): void;
    updateComplete: Promise<boolean>;
  };
  modelOverrides: Record<string, string | null>;
  pickers: () => HTMLSelectElement[];
  clickToggle: () => Promise<void>;
  cleanup: () => void;
};

async function mountSideBySidePane(options: {
  catalog: Array<{ provider: string; id: string; name: string; available?: boolean }>;
  sessionModel: { model: string; modelProvider: string };
  rememberedPair: [string, string];
}): Promise<MountedSideBySidePane> {
  const pane = document.createElement(PANE_TAG) as HTMLElement & {
    state: ChatPageHost;
    requestUpdate(): void;
    updateComplete: Promise<boolean>;
  };
  const modelOverrides: Record<string, string | null> = {};
  const subscribe = () => () => {};
  Object.assign(pane, {
    context: {
      basePath: "",
      config: {
        current: { assistantIdentity: { name: "Pinkie" }, localMediaPreviewRoots: [] },
        subscribe,
      },
      agentSelection: { state: { selectedId: "main" } },
      agents: {
        state: { agentsList: { agents: [{ id: "main", model: { primary: "p/default" } }] } },
      },
      sessions: { state: { modelOverrides, deletedSessions: [], result: null }, subscribe },
      gateway: {
        snapshot: { connected: false, client: null, hello: null },
        subscribe,
        subscribeEvents: subscribe,
      },
    },
  });
  const root = document.documentElement;
  const priorMode = root.getAttribute("data-laolao-mode");
  const pairKey = sideBySidePairStorageKey("metre");
  const priorPair = localStorage.getItem(pairKey);
  root.setAttribute("data-laolao-mode", "metre");
  localStorage.setItem(pairKey, JSON.stringify(options.rememberedPair));
  document.body.append(pane);
  await pane.updateComplete;
  const state = pane.state;
  state.sessionKey = SESSION;
  state.chatModelCatalog = options.catalog;
  Object.assign(state, {
    sessionsResult: {
      sessions: [
        {
          key: SESSION,
          model: options.sessionModel.model,
          modelProvider: options.sessionModel.modelProvider,
        },
      ],
    },
  });
  pane.requestUpdate();
  await pane.updateComplete;
  const queryToggle = () => {
    const toggle = pane.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle");
    expect(toggle).not.toBeNull();
    return toggle!;
  };
  return {
    pane,
    modelOverrides,
    pickers: () => [...pane.querySelectorAll<HTMLSelectElement>(".pinkie-sbs-pick__select")],
    clickToggle: async () => {
      queryToggle().click();
      await pane.updateComplete;
    },
    cleanup: () => {
      pane.remove();
      if (priorMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", priorMode);
      }
      if (priorPair === null) {
        localStorage.removeItem(pairKey);
      } else {
        localStorage.setItem(pairKey, priorPair);
      }
    },
  };
}
describe("chat-pane side-by-side adopted-history handoff", () => {
  it.each([
    "current",
    "new-session",
    "client-restored",
    "busy",
    "sidebar-replaced",
    "new-history",
    "wrong-receipt-session",
  ] as const)(
    "refreshes adopted history only while the sidebar read lease is current (%s)",
    async (change) => {
      const h = await mountSideBySidePane({
        catalog: [],
        sessionModel: { model: "a", modelProvider: "p" },
        rememberedPair: ["p/a", "p/b"],
      });
      const priorSidebar = Object.getOwnPropertyDescriptor(window, "__laolaoSidebar");
      try {
        const pane = h.pane as typeof h.pane & {
          context: { gateway: { snapshot: { client: { request: SideBySideRequestFn } | null } } };
          sideBySideController: SideBySideController;
        };
        const state = pane.state;
        const previous = [{ role: "assistant", content: "before adoption" }];
        const adopted = [{ role: "assistant", content: "adopted", __openclaw: { id: "leaf" } }];
        state.chatMessages = previous;
        state.currentSessionId = "adopt-session";
        state.client = null;
        state.connected = true;
        const deferred = Promise.withResolvers<unknown>();
        const history = vi.fn(() => deferred.promise);
        const gateway = vi.fn(async (method: string) => {
          if (method === "pinkie.chat.sideBySide") {
            return {
              ok: true,
              active: true,
              id: "comparison",
              phase: "choosing",
              models: ["p/a", "p/b"],
            };
          }
          if (method === "pinkie.chat.sideBySide.adopt") {
            return { ok: true, leaf: "leaf", modelSaved: true };
          }
          return {};
        });
        pane.context.gateway.snapshot.client = { request: gateway };
        Object.defineProperty(window, "__laolaoSidebar", {
          configurable: true,
          value: { gwRequest: history },
        });
        expect(
          (
            await pane.sideBySideController.startComparison({
              key: SESSION,
              text: "compare",
              models: ["p/a", "p/b"],
            })
          ).ok,
        ).toBe(true);
        expect((await pane.sideBySideController.adopt(SESSION, "right")).ok).toBe(true);
        expect(history).toHaveBeenCalledExactlyOnceWith(
          "chat.history",
          { sessionKey: SESSION, limit: 200 },
          20_000,
        );
        if (change === "new-session") {
          state.sessionKey = "agent:main:other";
        } else if (change === "client-restored") {
          state.client = { request: gateway } as unknown as ChatPageHost["client"];
        } else if (change === "busy") {
          state.chatRunId = "new-turn";
        } else if (change === "new-history") {
          state.chatMessages = [{ role: "assistant", content: "newer history" }];
        } else if (change === "sidebar-replaced") {
          Object.defineProperty(window, "__laolaoSidebar", {
            configurable: true,
            value: { gwRequest: vi.fn() },
          });
        }
        const beforeReply = state.chatMessages;
        deferred.resolve({
          sessionId: change === "wrong-receipt-session" ? "other-incarnation" : "adopt-session",
          sessionKey: SESSION,
          messages: adopted,
        });
        await flush();
        expect(state.chatMessages).toBe(change === "current" ? adopted : beforeReply);
        expect(
          gateway.mock.calls.filter(([method]) => method === "pinkie.chat.sideBySide.adopt"),
        ).toHaveLength(1);
      } finally {
        if (priorSidebar) {
          Object.defineProperty(window, "__laolaoSidebar", priorSidebar);
        } else {
          Reflect.deleteProperty(window, "__laolaoSidebar");
        }
        h.cleanup();
      }
    },
  );
});

describe("chat-pane manual Stop ownership", () => {
  it("the mounted composer Stop cancels the native watchdog and aborts the run without clearing the draft", async () => {
    const h = await mountSideBySidePane({
      catalog: [],
      sessionModel: { model: "a", modelProvider: "provider" },
      rememberedPair: ["provider/a", "provider/b"],
    });
    try {
      const state = h.pane.state;
      const request = vi.fn(async (_method: string, _params: unknown) => ({ aborted: true }));
      state.client = { request } as unknown as ChatPageHost["client"];
      state.connected = true;
      state.chatRunId = "manual-stop-run";
      state.chatMessage = "unsent next message";
      h.pane.requestUpdate();
      await h.pane.updateComplete;

      const stop = h.pane.querySelector<HTMLButtonElement>(".chat-send-btn--stop");
      expect(stop).not.toBeNull();
      stop!.click();
      await vi.waitFor(() =>
        expect(
          request.mock.calls.filter(
            ([method]) => method === "pinkie.watchdog.cancel" || method === "chat.abort",
          ),
        ).toStrictEqual([
          ["pinkie.watchdog.cancel", { sessionKey: SESSION }],
          ["chat.abort", { sessionKey: SESSION, agentId: "main", runId: "manual-stop-run" }],
        ]),
      );
      expect(state.chatMessage).toBe("unsent next message");
    } finally {
      h.cleanup();
    }
  });
});

describe("chat-pane ask-user answer preserves the unsent composer", () => {
  async function mountAskPane(questionId: string) {
    const h = await mountSideBySidePane({
      catalog: [],
      sessionModel: { model: "a", modelProvider: "provider" },
      rememberedPair: ["provider/a", "provider/b"],
    });
    const controller = (h.pane as unknown as { askUserController: AskUserControllerApi })
      .askUserController;
    const state = h.pane.state;
    state.handleChatDraftChange("unsent original");
    const attachment = { id: "unsent", mimeType: "application/pdf" } as ChatAttachment;
    state.chatAttachments = [attachment];
    controller.show({
      id: questionId,
      question: "Pick a choice",
      options: [{ label: "A" }, { label: "B" }],
    });
    await h.pane.updateComplete;
    return { ...h, controller, state, attachment };
  }

  it("sends once by explicit override and never rewrites a newer draft or attachment", async () => {
    const h = await mountAskPane("ask-draft-preservation");
    try {
      const pending = Promise.withResolvers<void>();
      const send = vi.fn((override?: string) => {
        if (override == null) {
          h.state.chatMessage = "";
          h.state.chatAttachments = [];
        }
        return pending.promise;
      });
      h.state.handleSendChat = send;
      h.controller.submit(["A"], "extra");
      h.controller.submit(["A"], "extra");
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(expect.stringContaining("Pick a choice"), {
        restoreDraft: true,
      });
      expect(h.state.chatMessage).toBe("unsent original");
      expect(h.state.chatAttachments).toEqual([h.attachment]);
      h.state.handleChatDraftChange("new input while answer pending");
      pending.resolve();
      await pending.promise;
      expect(h.state.chatMessage).toBe("new input while answer pending");
      expect(h.state.chatAttachments).toEqual([h.attachment]);
    } finally {
      h.cleanup();
    }
  });

  it("queues only the answer in the actual busy native composer", async () => {
    const h = await mountAskPane("ask-real-queue");
    try {
      h.state.chatRunId = "synthetic-in-progress";
      h.controller.submit(["B"]);
      await h.pane.updateComplete;
      expect(h.state.chatQueue).toHaveLength(1);
      expect(h.state.chatQueue[0]?.text).toContain("Pick a choice");
      expect(h.state.chatQueue[0]?.text).toContain("B");
      expect(h.state.chatQueue[0]?.attachments).toBeUndefined();
      expect(h.state.chatMessage).toBe("unsent original");
      expect(h.state.chatAttachments).toEqual([h.attachment]);
    } finally {
      h.cleanup();
    }
  });

  it("ignores a stale rendered card handler after a replacement question", async () => {
    const h = await mountAskPane("ask-replaced-question");
    try {
      const send = vi.fn(async () => {});
      h.state.handleSendChat = send;
      const oldHandler = (
        h.pane.querySelector("laolao-ask-card") as unknown as {
          handlers: { onPick(labels: string[]): void; onLater(): void };
        }
      ).handlers;
      h.controller.show({
        id: "ask-new-question",
        question: "New question",
        options: [{ label: "C" }, { label: "D" }],
      });
      oldHandler.onPick(["A"]);
      oldHandler.onLater();
      expect(send).not.toHaveBeenCalled();
      expect(h.controller.getSnapshot().card?.record.id).toBe("ask-new-question");
    } finally {
      h.cleanup();
    }
  });

  it("never sends a card belonging to the previous session", async () => {
    const h = await mountAskPane("ask-session-preservation");
    try {
      const send = vi.fn(async () => {});
      h.state.handleSendChat = send;
      h.state.sessionKey = "agent:main:other";
      h.state.handleChatDraftChange("other session draft");
      h.controller.submit(["B"]);
      expect(send).not.toHaveBeenCalled();
      expect(h.state.chatMessage).toBe("other session draft");
      expect(h.state.chatAttachments).toEqual([h.attachment]);
    } finally {
      h.cleanup();
    }
  });
});

describe("chat-pane side-by-side send wiring", () => {
  it("arms the mounted native controls with the live session model, mode and catalog", async () => {
    const pane = document.createElement(PANE_TAG) as HTMLElement & {
      state: ChatPageHost;
      requestUpdate(): void;
      updateComplete: Promise<boolean>;
    };
    const modelOverrides: Record<string, string | null> = {};
    const subscribe = () => () => {};
    Object.assign(pane, {
      context: {
        basePath: "",
        config: {
          current: { assistantIdentity: { name: "Pinkie" }, localMediaPreviewRoots: [] },
          subscribe,
        },
        agentSelection: { state: { selectedId: "main" } },
        agents: {
          state: { agentsList: { agents: [{ id: "main", model: { primary: "p/default" } }] } },
        },
        sessions: { state: { modelOverrides, deletedSessions: [], result: null }, subscribe },
        gateway: {
          snapshot: { connected: false, client: null, hello: null },
          subscribe,
          subscribeEvents: subscribe,
        },
      },
    });
    const root = document.documentElement;
    const priorMode = root.getAttribute("data-laolao-mode");
    const pairKey = sideBySidePairStorageKey("metre");
    const priorPair = localStorage.getItem(pairKey);
    const queryToggle = () => {
      const toggle = pane.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle");
      expect(toggle).not.toBeNull();
      return toggle!;
    };
    const pickers = () => [...pane.querySelectorAll<HTMLSelectElement>(".pinkie-sbs-pick__select")];
    const clickToggle = async () => {
      queryToggle().click();
      await pane.updateComplete;
    };
    try {
      root.setAttribute("data-laolao-mode", "metre");
      localStorage.setItem(pairKey, JSON.stringify(["p/retired", "p/remembered"]));
      document.body.append(pane);
      await pane.updateComplete;
      const state = pane.state;
      state.sessionKey = SESSION;
      state.chatModelCatalog = ["first", "default", "server", "live", "remembered"].map((id) => ({
        provider: "p",
        id,
        name: id,
      }));
      state.chatModelCatalog.push({
        provider: "p",
        id: "retired",
        name: "retired",
        available: false,
      });
      Object.assign(state, {
        sessionsResult: { sessions: [{ key: SESSION, modelProvider: "p", model: "server" }] },
      });
      pane.requestUpdate();
      await pane.updateComplete;
      // The override arrives after render. The click must not reuse a stale default or session row.
      modelOverrides[SESSION] = "p/live";
      expect(queryToggle().getAttribute("aria-pressed")).toBe("false");
      await clickToggle();
      expect(queryToggle().getAttribute("aria-pressed")).toBe("true");
      expect(pickers().map((pick) => pick.value)).toEqual(["p/live", "p/remembered"]);

      expect([...pickers()[0]!.options].map((option) => option.value)).not.toContain("p/retired");
      const [left, right] = pickers();
      right!.value = left!.value;
      right!.dispatchEvent(new Event("change", { bubbles: true }));
      await pane.updateComplete;
      expect(
        pane.querySelector(".pinkie-sbs-models.is-invalid .pinkie-sbs-models__hint")?.textContent,
      ).toBe(SIDE_BY_SIDE_MESSAGES.PICK_TWO);
      left!.value = "p/first";
      left!.dispatchEvent(new Event("change", { bubbles: true }));
      await pane.updateComplete;
      expect(pane.querySelector(".pinkie-sbs-models.is-invalid")).toBeNull();
      expect(pickers().map((pick) => pick.value)).toEqual(["p/first", "p/live"]);

      await clickToggle();
      expect(pickers()).toHaveLength(0);
      delete modelOverrides[SESSION];
      await clickToggle();
      expect(pickers()[0]?.value).toBe("p/server");
      await clickToggle();
      modelOverrides[SESSION] = null; // "use default" beats a stale server override
      await clickToggle();
      expect(pickers()[0]?.value).toBe("p/default");
    } finally {
      pane.remove();
      if (priorMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", priorMode);
      }
      if (priorPair === null) {
        localStorage.removeItem(pairKey);
      } else {
        localStorage.setItem(pairKey, priorPair);
      }
    }
  });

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

  it("shows raw direct-start model ids until the comparison picker has been used and retains its arm", async () => {
    const h = sideBySideHarness();
    Object.assign(h.state, {
      chatModelCatalog: [
        { provider: "provider", id: "a", name: "Model A" },
        { provider: "provider", id: "b", name: "Model B" },
      ],
    });
    h.controller.start();
    const bridge = (window as unknown as { Pinkie?: { sideBySideNative?: SideBySideBridge } })
      .Pinkie?.sideBySideNative;
    const payload = { ...runningView, models: [...MODEL_PAIR] };
    const labels = () =>
      [...h.host.querySelectorAll(".pinkie-sbs__model")].map((node) => node.textContent);
    try {
      h.request.mockResolvedValueOnce(payload);
      expect(
        await bridge?.start({ key: SESSION, models: [...MODEL_PAIR], text: "cold" }),
      ).not.toBeNull();
      h.renderPane();
      await vi.waitFor(() => expect(labels()).toEqual([...MODEL_PAIR]));
      h.request.mockResolvedValueOnce({ ok: true });
      await h.controller.discard(SESSION);
      h.arm();
      h.request.mockResolvedValueOnce(payload);
      expect(
        await bridge?.start({ key: SESSION, models: [...MODEL_PAIR], text: "primed" }),
      ).not.toBeNull();
      h.renderPane();
      await vi.waitFor(() => expect(labels()).toEqual(["Model A", "Model B"]));
      expect(h.host.querySelectorAll(".pinkie-sbs-models select")).toHaveLength(2);
      expect(h.host.querySelector(".pinkie-sbs-toggle")?.getAttribute("aria-pressed")).toBe("true");
      h.clickSend();
      expect(h.state.handleSendChat).not.toHaveBeenCalled();
      expect(
        h.request.mock.calls.filter(([method]) => method === "pinkie.chat.sideBySide"),
      ).toHaveLength(2);
    } finally {
      h.controller.dispose();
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
    expect(h.state.chatMessage).toBe("   compare this   ");
    expect(h.state.handleSendChat).not.toHaveBeenCalled();
    expect(h.interceptSend).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(h.controller.view(SESSION)?.phase).toBe("running"));
    await vi.waitFor(() => expect(h.state.handleChatDraftChange).toHaveBeenLastCalledWith(""));
  });
  it("the mounted composer click registers the startup-home submission and never calls normal chat", async () => {
    const h = sideBySideHarness();
    h.arm();
    let resolve!: (value: unknown) => void;
    h.request.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    let preparation:
      | import("../../lib/companion/startup-home-controller.ts").NativeSendPrepareFn
      | undefined;
    const delegateNativeSend = vi.fn(
      (_button: HTMLButtonElement, prepare: NonNullable<typeof preparation>) => {
        preparation = prepare;
        return true;
      },
    );
    vi.stubGlobal("__laolaoStartupHome", { delegateNativeSend });
    try {
      h.clickSend();
      const button = h.host.querySelector<HTMLButtonElement>(".chat-send-btn")!;
      const input = h.host.querySelector<HTMLTextAreaElement>("textarea")!;
      expect(delegateNativeSend).toHaveBeenCalledExactlyOnceWith(button, expect.any(Function));
      expect(h.request).not.toHaveBeenCalled();
      const result = await preparation!(
        () => false,
        () => true,
        { input, text: "   compare this   " },
      );
      expect(result?.status).toBe("side-by-side");
      expect(h.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
        key: SESSION,
        models: MODEL_PAIR,
        text: "compare this",
      });
      expect(h.state.chatMessage).toBe("   compare this   ");
      resolve(runningView);
      expect(await result?.submission).toBe(true);
      expect(h.state.chatMessage).toBe("");
      expect(h.state.handleSendChat).not.toHaveBeenCalled();
      expect(h.interceptSend).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      h.controller.dispose();
    }
  });

  it("keeps the live session model when the catalog id already carries its provider prefix", async () => {
    const h = await mountSideBySidePane({
      catalog: [
        { provider: "openrouter", id: "openrouter/auto", name: "Auto" },
        { provider: "p", id: "first", name: "first" },
        { provider: "p", id: "remembered", name: "remembered" },
      ],
      sessionModel: { model: "openrouter/auto", modelProvider: "openrouter" },
      rememberedPair: ["p/retired", "p/remembered"],
    });
    try {
      await h.clickToggle();
      expect(h.pickers().map((pick) => pick.value)).toEqual(["openrouter/auto", "p/remembered"]);
      expect([...h.pickers()[0]!.options].map((option) => option.value)).toEqual([
        "",
        "openrouter/auto",
        "p/first",
        "p/remembered",
      ]);
      const right = h.pickers()[1]!;
      right.value = "p/first";
      right.dispatchEvent(new Event("change", { bubbles: true }));
      await h.pane.updateComplete;
      expect(h.pickers().map((pick) => pick.value)).toEqual(["openrouter/auto", "p/first"]);
    } finally {
      h.cleanup();
    }
  });

  it("keeps a session model the catalog lists as unavailable without making it selectable", async () => {
    const h = await mountSideBySidePane({
      catalog: [
        { provider: "zai", id: "glm-4.6", name: "GLM", available: false },
        { provider: "p", id: "first", name: "first" },
        { provider: "p", id: "remembered", name: "remembered" },
      ],
      sessionModel: { model: "glm-4.6", modelProvider: "zai" },
      rememberedPair: ["p/remembered", "p/first"],
    });
    try {
      await h.clickToggle();
      // 不无声换模型：左栏仍是会话自己的值。
      expect(h.pickers().map((pick) => pick.value)).toEqual(["zai/glm-4.6", "p/remembered"]);
      const left = h.pickers()[0]!;
      const kept = [...left.options].find((option) => option.value === "zai/glm-4.6");
      expect(kept).toBeDefined();
      // 标明旧值、且不可再选：禁用项不能变成可选项。
      expect(kept!.disabled).toBe(true);
      expect(kept!.textContent).toContain("已不可用");
      // 目录里那条不可用项没有混进可选项。
      expect(
        [...left.options].filter((option) => !option.disabled).map((option) => option.value),
      ).toEqual(["", "p/first", "p/remembered"]);
      // 用户真改左栏：换成可选项后照常生效，禁用项不会被重新选回。
      left.value = "p/first";
      left.dispatchEvent(new Event("change", { bubbles: true }));
      await h.pane.updateComplete;
      expect(h.pickers().map((pick) => pick.value)).toEqual(["p/first", "p/remembered"]);
      expect([...h.pickers()[0]!.options].some((option) => option.value === "zai/glm-4.6")).toBe(
        false,
      );
    } finally {
      h.cleanup();
    }
  });

  it("keeps a session or override model the catalog cannot resolve", async () => {
    const h = await mountSideBySidePane({
      catalog: [
        { provider: "p", id: "first", name: "first" },
        { provider: "p", id: "remembered", name: "remembered" },
      ],
      sessionModel: { model: "glm-4.6", modelProvider: "zai" },
      rememberedPair: ["p/remembered", "p/first"],
    });
    try {
      await h.clickToggle();
      expect(h.pickers().map((pick) => pick.value)).toEqual(["zai/glm-4.6", "p/remembered"]);
      expect([...h.pickers()[0]!.options].map((option) => option.value)).toEqual([
        "",
        "zai/glm-4.6",
        "p/first",
        "p/remembered",
      ]);
      await h.clickToggle();
      expect(h.pickers()).toHaveLength(0);
      h.modelOverrides[SESSION] = "q/other";
      await h.clickToggle();
      expect(h.pickers().map((pick) => pick.value)).toEqual(["q/other", "p/remembered"]);
      const left = h.pickers()[0]!;
      left.value = "p/first";
      left.dispatchEvent(new Event("change", { bubbles: true }));
      await h.pane.updateComplete;
      expect(h.pickers().map((pick) => pick.value)).toEqual(["p/first", "p/remembered"]);
    } finally {
      h.cleanup();
    }
  });

  it("keeps an alias-spelled unavailable session model without making it selectable", async () => {
    const h = await mountSideBySidePane({
      catalog: [
        { provider: "openai", id: "gpt-5", name: "GPT", available: false },
        { provider: "p", id: "first", name: "first" },
        { provider: "p", id: "remembered", name: "remembered" },
      ],
      sessionModel: { model: "codex/gpt-5", modelProvider: "codex" },
      rememberedPair: ["p/remembered", "p/first"],
    });
    try {
      await h.clickToggle();
      // 不无声换模型：左栏仍是会话自己的写法，不换成目录写法，也不换成第一个可选项。
      expect(h.pickers().map((pick) => pick.value)).toEqual(["codex/gpt-5", "p/remembered"]);
      const left = h.pickers()[0]!;
      const kept = [...left.options].find((option) => option.value === "codex/gpt-5");
      expect(kept).toBeDefined();
      // 标明旧值、且不可再选：旧 provider 别名写法的不可用项不能变成可选项。
      expect(kept!.disabled).toBe(true);
      expect(kept!.textContent).toContain("已不可用");
      // 不可用项没有混进可选项。
      expect(
        [...left.options].filter((option) => !option.disabled).map((option) => option.value),
      ).toEqual(["", "p/first", "p/remembered"]);
      // 用户真改左栏：换成可选项后照常生效，禁用项不会被重新选回。
      left.value = "p/first";
      left.dispatchEvent(new Event("change", { bubbles: true }));
      await h.pane.updateComplete;
      expect(h.pickers().map((pick) => pick.value)).toEqual(["p/first", "p/remembered"]);
      expect(
        [...h.pickers()[0]!.options].some((option) =>
          ["codex/gpt-5", "openai/gpt-5"].includes(option.value),
        ),
      ).toBe(false);
    } finally {
      h.cleanup();
    }
  });

  it("keeps a case-different unavailable session model without making it selectable", async () => {
    const h = await mountSideBySidePane({
      catalog: [
        { provider: "zai", id: "glm-4.6", name: "GLM", available: false },
        { provider: "p", id: "first", name: "first" },
        { provider: "p", id: "remembered", name: "remembered" },
      ],
      sessionModel: { model: "ZAI/GLM-4.6", modelProvider: "ZAI" },
      rememberedPair: ["p/remembered", "p/first"],
    });
    try {
      await h.clickToggle();
      // 不无声换模型：左栏仍是会话自己的大小写写法。
      expect(h.pickers().map((pick) => pick.value)).toEqual(["ZAI/GLM-4.6", "p/remembered"]);
      const left = h.pickers()[0]!;
      const kept = [...left.options].find((option) => option.value === "ZAI/GLM-4.6");
      expect(kept).toBeDefined();
      // 标明旧值、且不可再选：大小写不同的不可用项不能变成可选项。
      expect(kept!.disabled).toBe(true);
      expect(kept!.textContent).toContain("已不可用");
      // 不可用项没有混进可选项。
      expect(
        [...left.options].filter((option) => !option.disabled).map((option) => option.value),
      ).toEqual(["", "p/first", "p/remembered"]);
      // 用户真改左栏：换成可选项后照常生效，禁用项不会被重新选回。
      left.value = "p/first";
      left.dispatchEvent(new Event("change", { bubbles: true }));
      await h.pane.updateComplete;
      expect(h.pickers().map((pick) => pick.value)).toEqual(["p/first", "p/remembered"]);
      expect(
        [...h.pickers()[0]!.options].some((option) =>
          ["ZAI/GLM-4.6", "zai/glm-4.6"].includes(option.value),
        ),
      ).toBe(false);
    } finally {
      h.cleanup();
    }
  });
});
