// @vitest-environment jsdom
import { render } from "lit";
import { expect, it } from "vitest";
import { renderChat } from "../../pages/chat/chat-view.ts";

function createChatProps(
  overrides: Partial<Parameters<typeof renderChat>[0]> = {},
): Parameters<typeof renderChat>[0] {
  return {
    paneId: "single",
    sessionKey: "main",
    onSessionKeyChange: () => undefined,
    thinkingLevel: null,
    showThinking: false,
    showToolCalls: true,
    loading: false,
    sending: false,
    compactionStatus: null,
    fallbackStatus: null,
    messages: [],
    sideResult: null,
    toolMessages: [],
    streamSegments: [],
    stream: null,
    streamStartedAt: null,
    assistantAvatarUrl: null,
    draft: "",
    queue: [],
    realtimeTalkActive: false,
    realtimeTalkStatus: "idle",
    realtimeTalkDetail: null,
    connected: true,
    canSend: true,
    disabledReason: null,
    error: null,
    sessions: null,
    sidebarOpen: false,
    sidebarContent: null,
    splitRatio: 0.6,
    canvasPluginSurfaceUrl: null,
    embedSandboxMode: "scripts",
    allowExternalEmbedUrls: false,
    assistantName: "Val",
    sendShortcut: "enter",
    assistantAvatar: null,
    userName: null,
    userAvatar: null,
    localMediaPreviewRoots: [],
    assistantAttachmentAuthToken: null,
    autoExpandToolCalls: false,
    attachments: [],
    onAttachmentsChange: () => undefined,
    showNewMessages: false,
    onScrollToBottom: () => undefined,
    onRefresh: () => undefined,
    getDraft: () => "",
    onDraftChange: () => undefined,
    onRequestUpdate: () => undefined,
    onSend: () => undefined,
    onCompact: () => undefined,
    onToggleRealtimeTalk: () => undefined,
    onDismissError: () => undefined,
    onAbort: () => undefined,
    onQueueRemove: () => undefined,
    onQueueSteer: () => undefined,
    onDismissSideResult: () => undefined,
    onNewSession: () => undefined,
    onClearHistory: () => undefined,
    onOpenSessionCheckpoints: () => undefined,
    agentsList: null,
    currentAgentId: "main",
    onAgentChange: () => undefined,
    onNavigateToAgent: () => undefined,
    onSessionSelect: () => undefined,
    onOpenSidebar: () => undefined,
    onCloseSidebar: () => undefined,
    onSplitRatioChange: () => undefined,
    onChatScroll: () => undefined,
    basePath: "",
    ...overrides,
  };
}

it("marks just the workbench whose detail panel is actually open, including after close", () => {
  const host = document.createElement("div");
  const other = document.createElement("div");
  render(renderChat(createChatProps({ sidebarOpen: true, onCloseSidebar: undefined })), other);
  const props = createChatProps({ sidebarOpen: true });
  render(renderChat(props), host);
  const workbench = host.querySelector(".chat-workbench")!;
  expect(workbench.hasAttribute("data-detail-open")).toBe(true);
  expect(workbench.querySelector(".chat-split-container--open")).not.toBeNull();
  expect(other.querySelector(".chat-workbench")!.hasAttribute("data-detail-open")).toBe(false);
  render(renderChat({ ...props, sidebarOpen: false }), host);
  expect(workbench.hasAttribute("data-detail-open")).toBe(false);
  expect(workbench.querySelector(".chat-split-container--open")).toBeNull();
});
