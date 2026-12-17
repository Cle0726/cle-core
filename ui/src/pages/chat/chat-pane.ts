import { consume } from "@lit/context";
import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property } from "lit/decorators.js";
import { styleMap } from "lit/directives/style-map.js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import type { GatewaySessionRow } from "../../api/types.ts";
import {
  applicationContext,
  type ApplicationContext,
  type ApplicationGatewaySnapshot,
} from "../../app/context.ts";
import { hasOperatorAdminAccess } from "../../app/operator-access.ts";
import {
  COMMAND_PALETTE_TARGET_EVENT,
  type CommandPaletteTargetDetail,
} from "../../components/command-palette.ts";
import { icons } from "../../components/icons.ts";
import "../../components/tooltip.ts";
import { t } from "../../i18n/index.ts";
import { resolveChatModelSelectState } from "../../lib/chat/model-select-state.ts";
import { attachContextCompactPane } from "../../lib/composer-extensions/context-compact-bridge.ts";
import type { LiveVoiceController } from "../../lib/composer-extensions/live-voice.ts";
import { isGatewayMethodAdvertised } from "../../lib/gateway-methods.ts";
import { registerMetreBackstageSource } from "../../lib/metre-backstage-boot.ts";
import { resolveSessionDisplayName } from "../../lib/session-display.ts";
import { resolveSessionKey, scopedAgentParamsForSession } from "../../lib/sessions/index.ts";
import {
  areUiSessionKeysEquivalent,
  buildAgentMainSessionKey,
  parseAgentSessionKey,
  resolveAgentIdFromSessionKey,
  resolveUiConfiguredMainKey,
  uiSessionEventMatches,
} from "../../lib/sessions/session-key.ts";
import { SessionUnreadPatchGuard } from "../../lib/sessions/unread.ts";
import { getSafeLocalStorage } from "../../local-storage.ts";
import { attachAskUserController } from "./ask-user-boot.ts";
import { createAskUserController, type AskUserControllerApi } from "./ask-user-controller.ts";
import type { AskUserCardView } from "./ask-user-controller.ts";
import { refreshChatAvatar } from "./chat-avatar.ts";
import {
  applyChatAgentsList,
  clearChatHistory,
  loadChatHistory,
  syncSelectedSessionMessageSubscription,
} from "./chat-history.ts";
import { guardChatPaneRender } from "./chat-pane-render-guard.ts";
import { markQueuedChatSendsWaitingForReconnect } from "./chat-queue.ts";
import "./components/ask-user-card.ts";
import { dismissRealtimeTalkError } from "./chat-realtime.ts";
import { startChatResume, type ChatResumeController } from "./chat-resume.ts";
import {
  flushChatQueueForEvent,
  handleEditChatMessage,
  retryReconnectableQueuedChatSends,
} from "./chat-send.ts";
import {
  flushChatQueueAfterIdleSessionReconciliation,
  switchChatFastMode,
  switchChatModel,
  switchChatThinkingLevel,
} from "./chat-session.ts";
import {
  canCreateChatSession,
  ChatStateController,
  createPageState,
  dismissChatError,
  handleChatManualRefresh,
  handlePageGatewayEvent,
  refreshChatCommands,
  refreshChatMetadata,
  refreshChatModelAuthStatus,
  refreshPageChat,
  refreshRouteSessionOptions,
  resetChatStateForRouteSession,
  resolveAssistantAttachmentAuthToken,
  resolveChatAgentId,
  resolveChatAvatarUrl,
  saveRouteSessionSettings,
  type ChatPageHost,
} from "./chat-state.ts";
import { renderChat, resetChatViewState, type ChatProps } from "./chat-view.ts";
import { getChatViewport } from "./chat-viewport-boot.ts";
import { isCheckpointRunActive } from "./checkpoint-helpers.ts";
import { createNativeCheckpoint, type NativeCheckpoint } from "./checkpoint-native.ts";
import { renderChatControls } from "./components/chat-controls.ts";
import {
  createSessionWorkspaceProps,
  openSessionWorkspaceFile,
  revealSessionWorkspaceFile,
} from "./components/chat-session-workspace.ts";
import {
  CHAT_DETAIL_FULL_MESSAGE_MAX_CHARS,
  type DetailFullMessageResult,
  type SidebarFullMessageRequest,
} from "./components/chat-sidebar.ts";
import { toast } from "./components/message-actions-view.ts";
import {
  renderSideBySideComposerControls,
  type SideBySideComposerControlsProps,
} from "./components/side-by-side-composer-controls.ts";
import type {
  SideBySidePanelHandlers,
  SideBySidePanelView,
} from "./components/side-by-side-panel.ts";
import {
  startContextCompactionController,
  type ContextCompactionController,
} from "./context-compaction-controller.ts";
import type { CompactionEventPayload } from "./context-compaction.ts";
import { exportChatMarkdown } from "./export.ts";
import { createLinkViewerController, type LinkViewerController } from "./link-viewer-controller.ts";
import { sharedLinkPreview } from "./link-viewer-preview.ts";
import { createNativeLiveVoice } from "./live-voice-native.ts";
import { isChatPaneBusy } from "./message-actions-helpers.ts";
import {
  createMessageActionsRuntime,
  type MessageActionsRuntime,
} from "./message-actions-runtime.ts";
import {
  createMetreFilesController,
  isLegacyMetreFilesPresent,
  type MetreFilesControllerApi,
  type MetreFilesWorkbench,
  whenDeferredScriptsRan,
} from "./metre-files-controller.ts";
import { createPlanCardDom, type PlanCardDom } from "./plan-card-dom.ts";
import { createPlanController, type PlanController } from "./plan-controller.ts";
import {
  startProcessCardController,
  type ProcessCardController,
} from "./process-card-controller.ts";
import {
  createPublicProgressController,
  type PublicProgressController,
} from "./public-progress-controller.ts";
import { createNativeQueueSteer, type NativeQueueSteer } from "./queue-steer-native.ts";
import { ResearchToggleController } from "./research-toggle-controller.ts";
import {
  hasAbortableSessionRun,
  reconcileStaleChatRunAfterSessionStatePublication,
} from "./run-lifecycle.ts";
import {
  createRunNotifyAsk,
  RUN_NOTIFY_ASK,
  RUN_NOTIFY_PREFS_KEY,
  shouldAskRunNotifyPermission,
  type RunNotifyAsk,
  type RunNotifyPermissionApi,
  type RunNotifyStorage,
} from "./run-notify-ask.ts";
import {
  answerRunNotify,
  nativeNotifyPermission,
  onRunNotifyGlobalChange,
  onRunNotifyOwnerDecided,
  registerRunNotifyPane,
} from "./run-notify-global.ts";
import { readRunNotifyPrefs, takeNotifyPrefs, type NotifyPrefs } from "./run-notify-helpers.ts";
import { hasNativeRunNotifier, startRunNotifyHost, type RunNotifyHost } from "./run-notify-host.ts";
import { getRunNotifyStore } from "./run-notify-store.ts";
import { createRunStatusRuntime } from "./run-status-runtime.ts";
import { bindRunStatusVisibility } from "./run-status-visibility.ts";
import { scheduleChatScroll } from "./scroll.ts";
import "./components/side-by-side-panel.ts";
import { clearChatMessagesFromCache } from "./session-message-cache.ts";
import {
  resolveNativeSideBySideSnapshot,
  startSideBySideController,
  type SideBySideController,
} from "./side-by-side-controller.ts";
import {
  sideBySideModelOptionsFromCatalog,
  sideBySideUnavailableModelValues,
  sideBySideWords,
} from "./side-by-side-helpers.ts";
import { bindWorkspaceRailEntriesModeSync } from "./workspace-rail-entries.ts";

type ChatPageContext = ApplicationContext;
type PaneSessionChangeOptions = { replace?: boolean };

function runStatusStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

const CHAT_OPEN_DETAILS_SELECTOR =
  ".chat-controls__inline-select[open], .context-usage details[open], .agent-chat__talk-select[open], .agent-chat__attach-menu[open]";
const CHAT_COMPOSER_TEXTAREA_SELECTOR = ".agent-chat__composer-combobox > textarea";
const CHAT_TEXT_ENTRY_SELECTOR =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='combobox'], [role='listbox'], [role='textbox']";
const CHAT_SPACE_ACTIVATION_SELECTOR =
  "a[href], button, summary, [role='button'], [role='checkbox'], [role='link'], [role='radio'], [role='switch']";
const CHAT_MODAL_SELECTOR = "dialog[open], [aria-modal='true']";

const NEW_SESSION_ACTIVE_RUN_MESSAGE =
  "Start a new session after the active run or queued messages finish.";
const NEW_SESSION_LIST_LOADING_MESSAGE =
  "Session list is still refreshing. Try New Chat again in a moment.";
const NEW_SESSION_CREATE_FAILED_MESSAGE =
  "New Chat could not create a new session. Try again in a moment.";

function keyboardEventPathMatches(event: KeyboardEvent, selector: string): boolean {
  return event
    .composedPath()
    .some((target) => target instanceof Element && target.matches(selector));
}

function paneAgentDefaultModel(agentId: string, context: ChatPageContext) {
  return context.agents.state.agentsList?.agents.find((agent) => agent.id === agentId)?.model
    ?.primary;
}

class ChatPane extends LitElement {
  @consume({ context: applicationContext, subscribe: false })
  private context!: ChatPageContext;
  @property({ attribute: false }) paneId = "single";
  // Empty means "no route/layout opinion yet": the pane boots on the page
  // state's default session and must not canonicalize or write global session
  // bindings until the container supplies a real key (classic mode renders
  // before route data resolves).
  @property({ attribute: false }) sessionKey = "";
  @property({ attribute: false }) active = false;
  @property({ attribute: false }) chrome: "none" | "pane" = "none";
  @property({ attribute: false }) draft?: string;
  @property({ attribute: false }) onFocusPane?: (paneId: string) => void;
  @property({ attribute: false }) onPaneSessionChange?: (
    paneId: string,
    nextSessionKey: string,
    options?: PaneSessionChangeOptions,
  ) => void;
  @property({ attribute: false }) onSplitRight?: (paneId: string) => void;
  @property({ attribute: false }) onSplitDown?: (paneId: string) => void;
  @property({ attribute: false }) onClosePane?: (paneId: string) => void;
  @property({ attribute: false }) onOpenSplitView?: () => void;

  private readonly chatState = new ChatStateController<ChatPageHost>(this);
  private state: ChatPageHost | undefined;
  private attachmentSessionGeneration = 0;
  private connectedClient: GatewayBrowserClient | null = null;
  private connectionGeneration = 0;
  private nativeDraftCleanup: (() => void) | null = null;
  private resumeController: ChatResumeController | null = null;
  private queueSteer: NativeQueueSteer | null = null;
  private followUpModeAttrOwned = false;
  private liveVoice: LiveVoiceController | null = null;
  private runStatusRuntime: ReturnType<typeof createRunStatusRuntime> | null = null;
  private messageActionsRuntime: MessageActionsRuntime | null = null;
  private messageActionsVersion = 0;
  private messageActionsHistory: unknown[] | null = null;
  private messageActionsKey = "";
  private checkpointNative: NativeCheckpoint | null = null;
  private compactionController: ContextCompactionController | null = null;
  private sideBySideController: SideBySideController | null = null;
  private linkViewerController: LinkViewerController | null = null;
  private runNotifyHost: RunNotifyHost | null = null;
  private metreFilesController: MetreFilesControllerApi | null = null;
  private runNotifyAsk: RunNotifyAsk | null = null;
  private runNotifyAskOpen = false;
  private runNotifyNotifyPrefs: NotifyPrefs = { done: true, waiting: true };
  private processCardController: ProcessCardController | null = null;
  /** K6-12d: rAF handle while a process card's typewriter animation is live. */
  private processCardTypingFrame = 0;
  private processCardRenderVersion = 0;
  private publicProgressController: PublicProgressController | null = null;
  private planController: PlanController | null = null;
  private planCardDom: PlanCardDom | null = null;
  /** Session key the plan was last fetched for (first fetch happens on render). */
  private planFetchedKey = "";
  private askUserController: AskUserControllerApi | null = null;
  private askUserCard: AskUserCardView | null = null;
  private lastPushedRunActive = false;
  private readonly researchController = new ResearchToggleController({
    request: () => {
      const client = this.state?.connected ? this.state.client : null;
      return client
        ? <T>(method: string, params: unknown) => client.request<T>(method, params)
        : null;
    },
    toast,
    requestUpdate: () => this.requestUpdate(),
  });
  private readonly unreadPatchGuard = new SessionUnreadPatchGuard();

  private markSessionRead(row: GatewaySessionRow | undefined) {
    const state = this.state;
    if (
      !state?.connected ||
      !row ||
      !this.unreadPatchGuard.shouldPatch(state.sessionKey, row.unread)
    ) {
      return;
    }
    const agentId = parseAgentSessionKey(row.key)?.agentId ?? resolveChatAgentId(state);
    const guardKey = state.sessionKey;
    void this.context.sessions.patch(row.key, { unread: false }, { agentId }).catch(() => {
      // Unlatch so later unread snapshots retry; the session capability
      // publishes the actionable error for the owning page.
      this.unreadPatchGuard.patchFailed(guardKey);
    });
  }

  private setPaneSessionKey(sessionKey: string): string | null {
    const state = this.state;
    if (!state) {
      return null;
    }
    const nextSessionKey = resolveSessionKey(sessionKey, this.context.gateway.snapshot.hello);
    if (!nextSessionKey) {
      return null;
    }
    state.sessionKey = nextSessionKey;
    return nextSessionKey;
  }

  // Global chrome (persisted session settings, gateway session, agent
  // selection) is owned by exactly one pane; the container guarantees a single
  // active pane, so inactive split panes must never run these bindings.
  private applyActiveSessionBindings() {
    const state = this.state;
    if (!state || !this.active || !this.sessionKey.trim()) {
      return;
    }
    const nextSessionKey = state.sessionKey;
    saveRouteSessionSettings(state, nextSessionKey);
    this.context.gateway.setSessionKey(nextSessionKey);
    const agentId = parseAgentSessionKey(nextSessionKey)?.agentId;
    if (agentId) {
      this.context.agentSelection.set(agentId);
    }
  }

  private switchPaneSession(nextSessionKey: string) {
    const state = this.state;
    if (!state) {
      return;
    }
    const previousSessionKey = state.sessionKey;
    const previousSessionsResult = state.sessionsResult;
    const nextSessionRow = state.sessionsResult?.sessions.find((row) => row.key === nextSessionKey);
    const nextSessionLabel = resolveSessionDisplayName(nextSessionKey, nextSessionRow);
    this.attachmentSessionGeneration++;
    resetChatStateForRouteSession(state, nextSessionKey);
    void this.runStatusRuntime?.selectSession(nextSessionKey);
    this.markSessionRead(nextSessionRow);
    if (previousSessionKey !== nextSessionKey) {
      state.announceSessionSwitch?.(nextSessionKey, nextSessionLabel);
      if (this.processCardController && !this.processCardController.isLegacyActive()) {
        this.processCardController.handleSessionSelected(nextSessionKey);
      }
      this.planCardDom?.reset();
      this.planController?.handleSessionChange(nextSessionKey);
      if (state.connected) {
        this.planFetchedKey = nextSessionKey;
      }
      void this.planController?.refresh();
    }
    void this.loadAssistantIdentity(state);
    void refreshChatAvatar(state);
    void refreshChatMetadata(state).finally(() => state.requestUpdate?.());
    const subscriptionSync = syncSelectedSessionMessageSubscription(state);
    const historyLoad = loadChatHistory(state);
    state.requestUpdate();
    const scheduleHistoryScroll = () => {
      if (state.sessionKey !== nextSessionKey) {
        return;
      }
      state.requestUpdate();
      scheduleChatScroll(state, true);
    };
    void historyLoad.then(scheduleHistoryScroll, scheduleHistoryScroll);
    // K6-15 ask-user: restore an unanswered question after reload/session switch.
    void historyLoad.then(
      () => {
        if (this.active && state.sessionKey === nextSessionKey) {
          this.askUserController?.restoreFromHistory(
            state.chatMessages as Parameters<AskUserControllerApi["restoreFromHistory"]>[0],
          );
        }
      },
      () => {},
    );
    void historyLoad.then(
      () => this.sendPendingSkillWorkshopRevision(nextSessionKey),
      () => this.sendPendingSkillWorkshopRevision(nextSessionKey),
    );
    const sessionsRefresh = refreshRouteSessionOptions(state);
    flushChatQueueAfterIdleSessionReconciliation(
      state,
      nextSessionKey,
      historyLoad,
      sessionsRefresh,
      previousSessionsResult,
      () => void flushChatQueueForEvent(state),
    );
    void subscriptionSync;
    void historyLoad;
    void sessionsRefresh;
  }

  private readonly handleCommandPaletteSlashCommand = (command: string) => {
    const state = this.state;
    if (!state) {
      return;
    }
    state.handleChatDraftChange(command.endsWith(" ") ? command : `${command} `);
    state.requestUpdate?.();
  };

  private announceCommandPaletteTarget(
    onSlashCommand: CommandPaletteTargetDetail["onSlashCommand"],
  ) {
    this.dispatchEvent(
      new CustomEvent<CommandPaletteTargetDetail>(COMMAND_PALETTE_TARGET_EVENT, {
        bubbles: true,
        composed: true,
        detail: {
          owner: this,
          onSlashCommand,
        },
      }),
    );
  }

  private readonly createSession = async (): Promise<boolean> => {
    const state = this.state;
    if (!state || !state.client || !state.connected) {
      return false;
    }
    if (!canCreateChatSession(state)) {
      state.lastError = NEW_SESSION_ACTIVE_RUN_MESSAGE;
      state.chatError = state.lastError;
      state.requestUpdate?.();
      return false;
    }
    if (state.sessionsLoading) {
      state.lastError = NEW_SESSION_LIST_LOADING_MESSAGE;
      state.chatError = state.lastError;
      state.requestUpdate?.();
      return false;
    }

    state.lastError = null;
    state.chatError = null;
    const previousSessionKey = state.sessionKey;
    const nextSessionKey = await this.context.sessions.create({
      currentSessionKey: previousSessionKey,
      agentId:
        scopedAgentParamsForSession(state, previousSessionKey).agentId ??
        resolveAgentIdFromSessionKey(previousSessionKey),
    });
    if (
      !nextSessionKey ||
      state.sessionKey !== previousSessionKey ||
      !canCreateChatSession(state)
    ) {
      if (!nextSessionKey) {
        state.lastError =
          state.sessionsError ??
          (state.sessionsLoading
            ? NEW_SESSION_LIST_LOADING_MESSAGE
            : NEW_SESSION_CREATE_FAILED_MESSAGE);
        state.chatError = state.lastError;
        state.requestUpdate?.();
      }
      return false;
    }
    this.chatState.captureCreatedSessionComposer(nextSessionKey);
    this.onPaneSessionChange?.(this.paneId, nextSessionKey);
    return true;
  };

  private syncActiveBindings() {
    this.nativeDraftCleanup?.();
    this.nativeDraftCleanup = null;
    if (!this.active) {
      this.announceCommandPaletteTarget(null);
      return;
    }
    this.announceCommandPaletteTarget(this.handleCommandPaletteSlashCommand);
    this.applyActiveSessionBindings();
    this.nativeDraftCleanup = this.context.nativeChatDrafts.subscribe((draft) => {
      const state = this.state;
      if (!state || !this.active) {
        return;
      }
      state.handleChatDraftChange(draft);
      state.requestUpdate?.();
    });
    this.sendPendingSkillWorkshopRevision(this.sessionKey);
  }

  private readonly handlePaneFocus = () => {
    this.onFocusPane?.(this.paneId);
  };

  private sendPendingSkillWorkshopRevision(expectedSessionKey: string) {
    const state = this.state;
    if (!this.active || !state || !state.connected || state.sessionKey !== expectedSessionKey) {
      return;
    }
    const revision = this.context.skillWorkshopRevision.consume(expectedSessionKey);
    if (!revision) {
      return;
    }
    void state
      .handleSendChat(revision.instructions, {
        restoreDraft: true,
        skillWorkshopRevision: {
          proposalId: revision.proposalId,
          agentId: revision.proposalAgentId,
        },
      })
      .catch((error: unknown) => {
        state.lastError = error instanceof Error ? error.message : String(error);
        state.chatError = state.lastError;
        state.requestUpdate?.();
      });
  }

  private readonly handleDocumentKeydown = (event: KeyboardEvent) => {
    if (
      this.active &&
      !event.defaultPrevented &&
      !event.isComposing &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.key.length === 1 &&
      !keyboardEventPathMatches(event, CHAT_TEXT_ENTRY_SELECTOR) &&
      !(event.key === " " && keyboardEventPathMatches(event, CHAT_SPACE_ACTIVATION_SELECTOR)) &&
      !document.querySelector(CHAT_MODAL_SELECTOR)
    ) {
      const composer = this.querySelector<HTMLTextAreaElement>(CHAT_COMPOSER_TEXTAREA_SELECTOR);
      if (composer && !composer.disabled && !composer.readOnly) {
        // Focus during keydown capture so the browser delivers beforeinput/input,
        // including the first character, through the composer's normal pipeline.
        composer.focus({ preventScroll: true });
      }
    }

    if (event.defaultPrevented || event.key !== "Escape") {
      return;
    }
    const state = this.state;
    if (!state) {
      return;
    }
    const openDetails = this.querySelectorAll<HTMLDetailsElement>(CHAT_OPEN_DETAILS_SELECTOR);
    if (openDetails.length > 0) {
      event.preventDefault();
      openDetails.forEach((details) => {
        details.open = false;
      });
      return;
    }
    if (!state.chatMobileControlsOpen) {
      return;
    }
    event.preventDefault();
    state.setChatMobileControlsOpen(false, { restoreFocus: true });
  };

  /** K6-15 link viewer: delegate chat/markdown link clicks to the browser workspace. */
  private readonly handleChatLinkClick = (event: MouseEvent) => {
    this.linkViewerController?.handleClick(event);
  };

  private readonly handleDocumentPointerdown = (event: PointerEvent) => {
    const state = this.state;
    if (!state) {
      return;
    }
    const path = event.composedPath();
    let changed = false;
    this.querySelectorAll<HTMLDetailsElement>(CHAT_OPEN_DETAILS_SELECTOR).forEach((details) => {
      if (!path.includes(details)) {
        details.open = false;
        changed = true;
      }
    });
    if (changed) {
      state.requestUpdate();
    }
    if (!state.chatMobileControlsOpen) {
      return;
    }
    const wrapper =
      this.querySelector(".chat-settings-popover-wrapper") ??
      this.querySelector(".chat-mobile-controls-wrapper");
    if (wrapper && path.includes(wrapper)) {
      return;
    }
    state.setChatMobileControlsOpen(false);
  };

  override createRenderRoot() {
    return this;
  }

  // The identity load writes the configured assistant name; re-apply the
  // public-progress alias right after it lands.
  private async loadAssistantIdentity(state: { loadAssistantIdentity: () => Promise<void> }) {
    await state.loadAssistantIdentity();
    this.publicProgressController?.prepare();
  }

  override connectedCallback() {
    super.connectedCallback();
    // A moved pane is released on disconnect and Lit does not re-render on
    // reconnect, so re-register its (kept) thread with the viewport here.
    if (this.hasUpdated) {
      getChatViewport()?.sync(this);
    }
    this.addEventListener("pointerdown", this.handlePaneFocus);
    this.addEventListener("focusin", this.handlePaneFocus);
    this.addEventListener("click", this.handleChatLinkClick, true);
    document.addEventListener("keydown", this.handleDocumentKeydown, true);
    document.addEventListener("pointerdown", this.handleDocumentPointerdown, true);
    const chatState = this.chatState;
    chatState.addCleanup(() => {
      document.removeEventListener("keydown", this.handleDocumentKeydown, true);
      document.removeEventListener("pointerdown", this.handleDocumentPointerdown, true);
      this.removeEventListener("pointerdown", this.handlePaneFocus);
      this.removeEventListener("focusin", this.handlePaneFocus);
      this.removeEventListener("click", this.handleChatLinkClick, true);
    });
    // K6 party / roundtable entry (#525): the rail refs only fire when the rail
    // re-renders, and a mode switch does not re-render the sidebar. Drive the
    // same sync pass from this pane's lifecycle so the links mounted before the
    // switch detach in Metre and fresh nodes come back in Pinkie. Several panes
    // collapse into one pass through the shared microtask.
    const unbindRailEntriesModeSync = bindWorkspaceRailEntriesModeSync();
    chatState.addCleanup(() => {
      unbindRailEntriesModeSync();
    });
    // K6 link viewer (laolao-link-viewer.js): native click delegation for chat
    // links, the rail globe launcher and the attachment-video "在侧栏打开" action.
    // The iframe preview only takes over in Pinkie mode (html[data-laolao-mode]);
    // elsewhere a link keeps its stock target="_blank" behaviour. No DOM
    // observers and no window.__* globals.
    const linkViewerController = createLinkViewerController({
      browserBridge: () => {
        const scope = globalThis as Record<string, unknown>;
        const webkit = scope["webkit"] as
          | {
              messageHandlers?: {
                laolaoBrowserWorkspace?: { postMessage: (message: unknown) => void };
              };
            }
          | undefined;
        const handler = webkit?.messageHandlers?.laolaoBrowserWorkspace;
        if (handler && typeof handler.postMessage === "function") {
          const send = handler.postMessage.bind(handler);
          return { postMessage: (message) => send(message) };
        }
        const pywebview = scope["pywebview"] as
          | { api?: { browser_workspace?: (payload: { action: string; url?: string }) => void } }
          | undefined;
        const doc = globalThis.document;
        const isWindows = doc?.documentElement?.dataset?.["pinkiePlatform"] === "windows";
        const api = pywebview?.api;
        if (isWindows && typeof api?.browser_workspace === "function") {
          return {
            postMessage: (message) => {
              if (message.action === "open") {
                api.browser_workspace?.({ action: "open", url: message.url || "" });
              }
            },
          };
        }
        return null;
      },
      platform: () => globalThis.document?.documentElement?.dataset?.["pinkiePlatform"] ?? "",
      baseHref: () => globalThis.location?.href ?? "",
      openExternal: (url) => {
        const scope = globalThis as Record<string, unknown>;
        const pywebview = scope["pywebview"] as
          | { api?: { open_external?: (url: string) => void } }
          | undefined;
        pywebview?.api?.open_external?.(url);
      },
      showPreview: (url, trigger) => {
        if (!globalThis.document?.documentElement?.hasAttribute("data-laolao-mode")) {
          return false;
        }
        sharedLinkPreview().open(url, trigger);
        return true;
      },
    });
    this.linkViewerController = linkViewerController;
    chatState.addCleanup(() => {
      if (this.linkViewerController === linkViewerController) {
        this.linkViewerController = null;
      }
    });
    const pageState = createPageState(this.context, chatState.requestUpdate, this);
    pageState.createChatSession = async () => {
      await this.createSession();
    };
    pageState.exportCurrentChat = () =>
      exportChatMarkdown(pageState.chatMessages, pageState.assistantName);
    pageState.refreshCurrentSessionTools = async () => {
      await pageState.onModelChanged?.();
      pageState.requestUpdate?.();
    };
    pageState.refreshCurrentChat = async () => {
      await refreshPageChat(pageState);
      pageState.requestUpdate?.();
    };
    this.state = pageState;
    chatState.attach(pageState);
    // K6 queue-steer (laolao-queue-steer.js): busy follow-ups default to
    // "立即追加": interrupt the current run (stop path) and send next.
    // Stands down while the legacy injection is installed. The 1s tick only
    // prunes delivered steers (a receipt can land while the run stays active
    // and nothing re-renders).
    const queueSteer = createNativeQueueSteer(this);
    this.queueSteer = queueSteer;
    const queueSteerTimer = setInterval(() => queueSteer.tick(), 1000);
    chatState.addCleanup(() => {
      clearInterval(queueSteerTimer);
      // Stops an in-flight interrupt's settle polling: no send after cleanup.
      queueSteer.dispose();
      if (this.queueSteer === queueSteer) {
        this.queueSteer = null;
      }
    });
    // K6 live-voice (laolao-live-voice.js): read the reply of a dictated turn
    // aloud. Pane-scoped listeners, render-driven (see updated()); stands down
    // while the legacy injection's script is on the page.
    const liveVoice = createNativeLiveVoice(this);
    this.liveVoice = liveVoice;
    chatState.addCleanup(() => {
      liveVoice.dispose();
      if (this.liveVoice === liveVoice) {
        this.liveVoice = null;
      }
    });
    const messageActions = createMessageActionsRuntime({
      request: (method, params) =>
        pageState.client
          ? pageState.client.request(method, params)
          : Promise.reject(new Error("网关未连接")),
      sessionKey: () => pageState.sessionKey,
      busy: () => isChatPaneBusy(pageState),
      reload: async () => {
        await loadChatHistory(pageState);
      },
      changed: () => {
        this.messageActionsVersion += 1;
        this.requestUpdate();
      },
    });
    this.messageActionsRuntime = messageActions;
    chatState.addCleanup(() => {
      if (this.messageActionsRuntime === messageActions) {
        this.messageActionsRuntime = null;
      }
      this.messageActionsHistory = null;
      this.messageActionsKey = "";
    });
    // K6 checkpoint: 「回到这一轮之前」 (was super-pinkie laolao-checkpoint.js).
    const checkpointNative = createNativeCheckpoint({
      request: (method, params) =>
        pageState.client
          ? pageState.client.request(method, params)
          : Promise.reject(new Error("网关未连接")),
      sessionKey: () => pageState.sessionKey,
      sessionId: () => pageState.currentSessionId,
      connectionGeneration: () => this.connectionGeneration,
      connected: () =>
        pageState.connected && pageState.client === this.connectedClient,
      historyReady: () => !pageState.chatLoading,
      history: () => pageState.chatMessages,
      running: () => isCheckpointRunActive(pageState),
      reload: async () => {
        await loadChatHistory(pageState);
      },
      fillDraft: (text, isCurrent) => {
        pageState.handleChatDraftChange(text);
        this.requestUpdate();
        requestAnimationFrame(() => {
          if (isCurrent()) {
            this.querySelector<HTMLTextAreaElement>(
              ".agent-chat__composer-combobox textarea",
            )?.focus();
          }
        });
      },
      changed: () => this.requestUpdate(),
    });
    this.checkpointNative = checkpointNative;
    chatState.addCleanup(() => {
      checkpointNative.dispose();
      if (this.checkpointNative === checkpointNative) {
        this.checkpointNative = null;
      }
    });
    const runStatusRuntime = createRunStatusRuntime({
      request: (method, params) => {
        const client = this.state?.client;
        return client
          ? client.request(method, params)
          : Promise.reject(new Error("gateway unavailable"));
      },
      onChange: () => this.requestUpdate(),
      storage: runStatusStorage("localStorage"),
      sessionStorage: runStatusStorage("sessionStorage"),
      metre: () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
      emit: (name, detail) => {
        if (this.active) {
          window.dispatchEvent(new CustomEvent(name, { detail }));
        }
      },
    });
    this.runStatusRuntime = runStatusRuntime;
    const unbindRunStatusVisibility = bindRunStatusVisibility(document, () => {
      if (this.active) {
        void runStatusRuntime.refresh();
      }
    });
    // N13 metre-backstage: this pane feeds the Metre backstage band while it is the active pane.
    const backstageState = () =>
      pageState as unknown as {
        chatRunId?: unknown;
        chatSending?: unknown;
        chatStream?: unknown;
        chatQueue?: unknown;
      };
    const stopBackstageSource = registerMetreBackstageSource({
      snapshot: () => {
        if (!this.active || this.state !== pageState) {
          return null;
        }
        const page = backstageState();
        const run = runStatusRuntime.backstage();
        return {
          key: run.key || pageState.sessionKey,
          conn: run.conn,
          status: run.status,
          page: {
            busy: Boolean(page.chatRunId || page.chatSending || page.chatStream),
            writing: Boolean(page.chatStream),
          },
          queue: Array.isArray(page.chatQueue) ? page.chatQueue.length : 0,
        };
      },
      refreshStatus: () => runStatusRuntime.refresh(),
      engines: () =>
        pageState.client
          ? pageState.client.request("pinkie.engines.status", {})
          : Promise.reject(new Error("gateway unavailable")),
      resync: async () => {
        await runStatusRuntime.refresh();
        const status = runStatusRuntime.backstage().status;
        if (status && !status.active) {
          // The backend has stopped: drop the page's leftover "running" state.
          const page = backstageState();
          page.chatRunId = null;
          page.chatStream = null;
          page.chatSending = false;
        }
        await loadChatHistory(pageState);
        pageState.requestUpdate?.();
        this.requestUpdate();
      },
    });
    chatState.addCleanup(stopBackstageSource);
    const runStatusTimer = window.setInterval(() => runStatusRuntime.tick(), 1000);
    const updateRunStatusPlacement = () => this.requestUpdate();
    window.addEventListener("resize", updateRunStatusPlacement);
    window.addEventListener("laolao:modechange", updateRunStatusPlacement);
    chatState.addCleanup(() => {
      clearInterval(runStatusTimer);
      unbindRunStatusVisibility();
      window.removeEventListener("resize", updateRunStatusPlacement);
      window.removeEventListener("laolao:modechange", updateRunStatusPlacement);
      runStatusRuntime.dispose();
      if (this.runStatusRuntime === runStatusRuntime) {
        this.runStatusRuntime = null;
      }
    });
    // K6-1 chat-resume: recover history after backgrounding / reconnect. It
    // only re-fetches the current session and never stops or aborts a run.
    const resumeController = startChatResume({
      isActive: () => this.active,
      getSessionKey: () => this.state?.sessionKey ?? "",
      isConnected: () => this.state?.connected === true,
      isRunActive: () => {
        const state = this.state;
        return Boolean(state && (state.chatRunId || state.chatStream));
      },
      getLastActivityAt: () => this.state?.chatStreamStartedAt ?? null,
      reloadCurrentSession: (sessionKey) => {
        const state = this.state;
        if (
          !this.active ||
          !state ||
          state !== pageState ||
          !state.connected ||
          state.sessionKey !== sessionKey
        ) {
          return;
        }
        void loadChatHistory(state);
      },
    });
    this.resumeController = resumeController;
    resumeController.onConnectionChange(this.context.gateway.snapshot.connected);
    chatState.addCleanup(() => {
      resumeController.dispose();
      if (this.resumeController === resumeController) {
        this.resumeController = null;
      }
    });
    // K6-3c context-compaction: native usage tracking & compaction lifecycle
    // controller (no DOM/CSS mutations; yields passive storage/RPC side effects
    // whenever legacy laolao-context-compact.js is active).
    const compactionController = startContextCompactionController({
      isActive: () => this.active,
      getSessionKey: () => this.state?.sessionKey ?? "",
      isRunActive: () => {
        const state = this.state;
        return Boolean(state && (state.chatRunId || state.chatStream));
      },
      request: async <T = unknown>(method: string, params?: unknown): Promise<T> => {
        const client = this.context.gateway.snapshot.client;
        if (!client) {
          throw new Error("gateway not connected");
        }
        return client.request<T>(method, params);
      },
    });
    this.compactionController = compactionController;
    chatState.addCleanup(() => {
      compactionController.dispose();
      if (this.compactionController === compactionController) {
        this.compactionController = null;
      }
    });
    // K6-3d context-compact DOM: renders the button/viewer/notice that the
    // K6-3c controller above is data-only for. No-ops while legacy
    // laolao-context-compact.js is still active (defaultIsLegacyActive).
    chatState.addCleanup(attachContextCompactPane(compactionController));
    const sideBySideController = startSideBySideController({
      isActive: () => this.active,
      getSessionKey: () => this.state?.sessionKey ?? "",
      isRunActive: () => {
        const state = this.state;
        return Boolean(state && (state.chatRunId || state.chatStream));
      },
      request: (method, params) => {
        const client = this.context.gateway.snapshot.client;
        if (!client) {
          return Promise.reject(new Error("gateway not connected"));
        }
        return client.request(method, params);
      },
      onAdopted: (key) => {
        const state = this.state;
        if (state && state === pageState && state.connected && state.sessionKey === key) {
          void loadChatHistory(state);
        }
      },
      getMode: () => document.documentElement.getAttribute("data-laolao-mode") ?? undefined,
      getCurrentModel: () => {
        const state = this.state;
        if (!state) {
          return undefined;
        }
        const { currentOverride, defaultModel } = resolveChatModelSelectState({
          agentDefaultModel: paneAgentDefaultModel(resolveChatAgentId(state), this.context),
          chatModelCatalog: state.chatModelCatalog,
          modelOverrides: state.sessions.state.modelOverrides,
          sessionKey: state.sessionKey,
          sessionsResult: state.sessionsResult,
        });
        return currentOverride || defaultModel || undefined;
      },
      getAvailableModels: () =>
        sideBySideModelOptionsFromCatalog(this.state?.chatModelCatalog ?? []).map(
          (option) => option.value,
        ),
    });
    const sideBySideUnsubscribe = sideBySideController.subscribe(() => this.requestUpdate());
    this.sideBySideController = sideBySideController;
    chatState.addCleanup(() => {
      sideBySideController.dispose();
      sideBySideUnsubscribe();
      if (this.sideBySideController === sideBySideController) {
        this.sideBySideController = null;
      }
    });
    // K6-12c process-card: runtime controller & coexistence-safe bridge.
    const processCardController = this.startPaneProcessCards();
    this.processCardController = processCardController;
    // K6-12d: repaint the pane whenever a process card's live snapshot changes
    // (status text, typing progress) so the status pill stays current. A
    // snapshot alone only reflects state at the moment a gateway event
    // arrives; the typewriter effect (`visibleText`) advances with elapsed
    // time between events, so also keep a rAF loop alive for as long as
    // some episode is still typing.
    const unsubscribeProcessCard = processCardController.subscribe(() => {
      this.processCardRenderVersion++;
      this.requestUpdate();
      this.ensureProcessCardTypingLoop();
    });
    this.ensureProcessCardTypingLoop();
    chatState.addCleanup(() => {
      unsubscribeProcessCard();
      this.cancelProcessCardTypingLoop();
      processCardController.dispose();
      if (this.processCardController === processCardController) {
        this.processCardController = null;
      }
    });
    // K6-15 progress (laolao-progress.js): one-time v3 settings migration,
    // default assistant-name alias and the pane marker class that scopes the
    // public-progress styles in skin-theme.css. prepare() runs on mount, on
    // every gateway snapshot, after each identity load and on mode
    // change -- the points that write the assistant name. No DOM observer.
    this.classList.add("pinkie-public-progress");
    const publicProgressController = createPublicProgressController({
      getSessionKey: () => this.state?.sessionKey ?? "",
      getAssistantName: () => this.state?.assistantName ?? "",
      getSettings: () =>
        this.state?.settings ?? {
          chatShowThinking: true,
          chatShowToolCalls: true,
          chatPersistCommentary: false,
        },
      applySettings: (next) => {
        const state = this.state;
        if (state) {
          state.applySettings({ ...state.settings, ...next });
        }
      },
      renameAssistant: (name) => {
        const state = this.state;
        if (state) {
          state.assistantName = name;
        }
      },
      requestUpdate: () => this.state?.requestUpdate?.(),
    });
    this.publicProgressController = publicProgressController;
    chatState.addCleanup(() => {
      publicProgressController.dispose();
      if (this.publicProgressController === publicProgressController) {
        this.publicProgressController = null;
      }
    });
    publicProgressController.prepare();
    const preparePublicProgress = () => this.publicProgressController?.prepare();
    window.addEventListener("laolao:modechange", preparePublicProgress);
    chatState.addCleanup(() => {
      window.removeEventListener("laolao:modechange", preparePublicProgress);
    });
    // K6-15 plan: native pinkie.plan.get orchestration, painted by the K6
    // plan-card-dom layer (syncPlanCard, run after every render). Both stay
    // inert while the legacy laolao-plan.js bridge is present. No DOM
    // observer, no window.__* globals.
    const planCardDom = createPlanCardDom();
    const planController = createPlanController({
      getSessionKey: () => this.state?.sessionKey ?? "",
      isConnected: () => this.state?.connected === true,
      isHostConnected: () => this.isConnected,
      request: (method, params) => {
        const client = this.context.gateway.snapshot.client;
        if (!client) {
          return Promise.reject(new Error("gateway not connected"));
        }
        return client.request(method, params);
      },
      onChange: () => this.syncPlanCard(),
    });
    this.planController = planController;
    this.planCardDom = planCardDom;
    chatState.addCleanup(() => {
      planController.dispose();
      planCardDom.reset();
      if (this.planController === planController) {
        this.planController = null;
      }
      if (this.planCardDom === planCardDom) {
        this.planCardDom = null;
        this.planFetchedKey = "";
      }
    });
    // K6-15 ask-user card: native controller; answers go through the real
    // composer via the page state (no DOM auto-clicking, no window globals).
    const storage = getSafeLocalStorage();
    const askUserController = createAskUserController({
      getSessionKey: () => this.state?.sessionKey ?? "",
      isMetre: () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
      readClosed: () => storage?.getItem("laolao:ask-user:closed:v1") ?? null,
      writeClosed: (raw) => storage?.setItem("laolao:ask-user:closed:v1", raw),
      onChange: (snapshot) => {
        this.askUserCard = snapshot.card;
        this.requestUpdate();
      },
      onAnswer: (text) => {
        const state = this.state;
        if (!state || state !== pageState) {
          return;
        }
        state.handleChatDraftChange(text);
        void state.handleSendChat();
      },
      onError: () => {
        // No composer: keep the card open so the user can retry or dismiss.
        this.askUserCard = null;
        this.requestUpdate();
      },
    });
    this.askUserController = askUserController;
    // window.__laolaoAskUser.show/close/current (ask-user-boot.ts) forward here.
    const detachAskUserBridge = attachAskUserController(
      askUserController,
      () => this.state?.sessionKey ?? "",
    );
    chatState.addCleanup(() => {
      detachAskUserBridge();
      askUserController.dispose();
      if (this.askUserController === askUserController) {
        this.askUserController = null;
      }
      this.askUserCard = null;
      this.requestUpdate();
    });
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (mediaDevices?.addEventListener) {
      const handleDeviceChange = () => void pageState.refreshRealtimeTalkInputs();
      mediaDevices.addEventListener("devicechange", handleDeviceChange);
      chatState.addCleanup(() =>
        mediaDevices.removeEventListener("devicechange", handleDeviceChange),
      );
    }
    if (this.sessionKey) {
      this.setPaneSessionKey(this.sessionKey);
    }
    chatState.restoreComposer({ preserveCurrent: true });
    if (this.draft !== undefined) {
      this.state.handleChatDraftChange(this.draft);
    }
    chatState.startComposerPersistence();
    chatState.addCleanup(
      this.context.gateway.subscribe((snapshot) => {
        this.applyGatewaySnapshot(snapshot);
        void runStatusRuntime.connection(snapshot.connected);
        this.resumeController?.onConnectionChange(snapshot.connected);
      }),
    );
    chatState.addCleanup(
      this.context.gateway.subscribeEvents((event) => {
        const state = this.state;
        if (state) {
          runStatusRuntime.event(event);
          handlePageGatewayEvent(state, event);
        }
        this.compactionController?.handleGatewayEvent(
          event.event,
          event.payload as CompactionEventPayload | null | undefined,
        );
        this.sideBySideController?.handleGatewayEvent(event.event, event.payload);
        this.runNotifyHost?.handleGatewayEvent(
          event.event,
          event.payload as Parameters<RunNotifyHost["handleGatewayEvent"]>[1],
        );
        this.runNotifyAsk?.check();
        this.metreFilesController?.handleGatewayEvent(
          event.event,
          event.payload as Parameters<MetreFilesControllerApi["handleGatewayEvent"]>[1],
        );
        this.processCardController?.handleGatewayEvent(event.event, event.payload);
        this.planController?.handleGatewayEvent({
          ...(event.payload as Record<string, unknown> | null),
          event: event.event,
        });
        this.askUserController?.handleGatewayEvent(
          event.event,
          event.payload as Parameters<AskUserControllerApi["handleGatewayEvent"]>[1],
        );
      }),
    );
    this.applyApplicationConfig(this.context.config.current);
    chatState.addCleanup(
      this.context.config.subscribe((config) => {
        this.applyApplicationConfig(config);
      }),
    );
    this.applySessionsState(this.context.sessions.state);
    chatState.addCleanup(
      this.context.sessions.subscribe((state) => {
        this.applySessionsState(state);
      }),
    );
    // The owner of window.__pinkieRunNotify is decided at DOMContentLoaded (run-notify-global.ts):
    // while laolao-run-notify.js ships it keeps marks and notifications and this pane starts no
    // host; otherwise the host starts once native is decided.
    const startRunNotify = () => {
      // K6-15 run-notify: one host per pane, all converging on a page-local
      // store. Controllers read prefs from the native bridge when available and
      // keep the legacy pinkie:prefs-change contract without adding a global.
      const runNotifyStorage = readRunNotifyStorage();
      const readListPrefs = () => {
        try {
          return readRunNotifyPrefs(runNotifyStorage?.getItem(RUN_NOTIFY_PREFS_KEY) ?? null);
        } catch {
          return readRunNotifyPrefs(null);
        }
      };
      const runNotifyHost = startRunNotifyHost(getRunNotifyStore(), {
        isVisible: () => !document.hidden,
        getCurrentSession: () => this.state?.sessionKey ?? "",
        getSessionName: (key) => {
          const sessionsState = this.context.sessions.state;
          const row = sessionsState.result?.sessions?.find((session) => session.key === key);
          return resolveSessionDisplayName(key, row);
        },
        // 设置 → 外观与声音「碧琪做完时提醒我」: list / title switches.
        prefs: readListPrefs(),
        openSession: (key) => {
          // The desktop shell publishes its own session opener; browsers switch here.
          const bridge = (
            globalThis as unknown as Record<
              string,
              { openSession?: (key: string) => unknown } | undefined
            >
          )["__pinkieNativeBridge"];
          if (typeof bridge?.openSession === "function") {
            bridge.openSession(key);
            return;
          }
          this.context.gateway.setSessionKey(key);
        },
      });
      this.runNotifyHost = runNotifyHost;
      // First long run with notifications still undecided: 碧琪 asks once.
      const runNotifyAsk = createRunNotifyAsk({
        isVisible: () => !document.hidden,
        getCurrentSession: () => this.state?.sessionKey ?? "",
        getRunStartedAt: (key) => runNotifyHost.controller.getRunStartedAt(key),
        canAsk: () =>
          this.active &&
          shouldAskRunNotifyPermission({
            notifyPrefs: this.runNotifyNotifyPrefs,
            hasNativeNotifier: hasNativeRunNotifier(),
            nativePermission: nativeNotifyPermission(),
            notification: readNotificationApi(),
            storage: runNotifyStorage,
          }),
        onChange: (open) => {
          this.runNotifyAskOpen = open;
          this.requestUpdate();
        },
      });
      this.runNotifyAsk = runNotifyAsk;
      const handleRunRecovered = (event: Event) => {
        const detail = (event as CustomEvent<Record<string, unknown>>).detail;
        runNotifyHost.controller.handleRunRecovered(detail ?? null);
        runNotifyAsk.check();
      };
      const handleVisibility = () => {
        if (!document.hidden) {
          runNotifyHost.controller.viewed(this.state?.sessionKey ?? "");
          runNotifyAsk.check();
        }
      };
      const handlePrefsChange = (event: Event) => {
        const detail = (event as CustomEvent<unknown>).detail;
        runNotifyHost.controller.setNotifyPrefs(detail);
        this.runNotifyNotifyPrefs = takeNotifyPrefs(detail, this.runNotifyNotifyPrefs);
      };
      const handleStorage = (event: StorageEvent) => {
        if (event.key === RUN_NOTIFY_PREFS_KEY) {
          runNotifyHost.controller.setPrefs(readListPrefs());
        }
      };
      // window.__pinkieRunNotify (run-notify-global.ts) broadcasts viewed / setPrefs to every pane;
      // a reported shell permission may make the ask due.
      const unregisterPane = registerRunNotifyPane({
        viewed: (key) => runNotifyHost.controller.viewed(key),
        setPrefs: (next) => runNotifyHost.controller.setPrefs(next),
        currentSession: () => this.state?.sessionKey ?? "",
      });
      const offGlobalChange = onRunNotifyGlobalChange(() => runNotifyAsk.check());
      window.addEventListener("pinkie:run-recovered", handleRunRecovered);
      window.addEventListener("pinkie:prefs-change", handlePrefsChange);
      window.addEventListener("storage", handleStorage);
      document.addEventListener("visibilitychange", handleVisibility);
      chatState.addCleanup(() => {
        window.removeEventListener("pinkie:run-recovered", handleRunRecovered);
        window.removeEventListener("pinkie:prefs-change", handlePrefsChange);
        window.removeEventListener("storage", handleStorage);
        document.removeEventListener("visibilitychange", handleVisibility);
        unregisterPane();
        offGlobalChange();
        runNotifyAsk.dispose();
        runNotifyHost.dispose();
        if (this.runNotifyAsk === runNotifyAsk) {
          this.runNotifyAsk = null;
          this.runNotifyAskOpen = false;
        }
        if (this.runNotifyHost === runNotifyHost) {
          this.runNotifyHost = null;
        }
      });
    };
    chatState.addCleanup(
      onRunNotifyOwnerDecided((owner) => {
        if (owner === "native") {
          startRunNotify();
        }
      }),
    );
    // N11 metre-files: hold-while-writing decisions drive the workbench held map.
    // Reads the workbench's own public held map (read-only access; no new window global).
    // The legacy `laolao-metre-files.js` injection writes the same held map. It is a
    // `defer` script that runs after this module even when readyState is already
    // "interactive", so the controller is only built once deferred scripts ran, only if
    // `window.Pinkie.metreFiles` is absent, and it re-checks that before every hold.
    const metreFilesDisposers: Array<() => void> = [];
    const WORKBENCH_GLOBAL = ["__pinkie", "Workbench"].join("");
    const startMetreFiles = () => {
      if (this.metreFilesController || isLegacyMetreFilesPresent(window)) {
        return;
      }
      const metreFiles = createMetreFilesController({
        getWorkbench: () =>
          Reflect.get(window, WORKBENCH_GLOBAL) as MetreFilesWorkbench | undefined,
        isMetre: () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
        getSessionKey: () => this.state?.sessionKey ?? "",
        legacyPresent: () => isLegacyMetreFilesPresent(window),
      });
      this.metreFilesController = metreFiles;
      const handleRunView = (event: Event) => {
        const detail = (event as CustomEvent<{ live?: { active?: boolean } } | null>).detail;
        metreFiles.handleRunView(detail?.live?.active);
      };
      const handleMetreSessionSelected = () => metreFiles.handleSessionSelected();
      const handleMetreModeChange = () => metreFiles.handleModeChange();
      window.addEventListener("pinkie:run-view", handleRunView);
      window.addEventListener("pinkie:session-selected", handleMetreSessionSelected);
      window.addEventListener("laolao:modechange", handleMetreModeChange);
      metreFilesDisposers.push(() => {
        window.removeEventListener("pinkie:run-view", handleRunView);
        window.removeEventListener("pinkie:session-selected", handleMetreSessionSelected);
        window.removeEventListener("laolao:modechange", handleMetreModeChange);
        metreFiles.dispose();
        if (this.metreFilesController === metreFiles) {
          this.metreFilesController = null;
        }
      });
    };
    metreFilesDisposers.push(whenDeferredScriptsRan(document, window, startMetreFiles));
    chatState.addCleanup(() => {
      for (const dispose of metreFilesDisposers.splice(0)) {
        dispose();
      }
    });
    this.applyGatewaySnapshot(this.context.gateway.snapshot);
    void runStatusRuntime.connection(this.context.gateway.snapshot.connected);
    void runStatusRuntime.selectSession(pageState.sessionKey);
  }

  override willUpdate(changedProperties: Map<PropertyKey, unknown>) {
    if (changedProperties.has("sessionKey") && this.state) {
      const nextSessionKey = resolveSessionKey(
        this.sessionKey,
        this.context.gateway.snapshot.hello,
      );
      if (nextSessionKey && nextSessionKey !== this.state.sessionKey) {
        this.switchPaneSession(nextSessionKey);
      }
      this.chatState.restoreCreatedSessionComposer(nextSessionKey);
    }
    if (changedProperties.has("active") || changedProperties.has("sessionKey")) {
      this.syncActiveBindings();
    }
    if (
      changedProperties.has("draft") &&
      this.draft !== undefined &&
      this.state &&
      this.draft !== this.state.chatMessage
    ) {
      this.state.handleChatDraftChange(this.draft);
    }
  }

  override updated() {
    // K6 laolao-perf: rows/anchors resync after each render (no observer, no polling).
    // First, so a throw in the hooks below cannot leave the thread unregistered.
    getChatViewport()?.sync(this);
    // K6 live-voice: render-driven reply tracking (free unless a dictated turn is pending).
    this.liveVoice?.notifyRendered(this);
    const bar = this.querySelector<HTMLElement>(".pinkie-run-native");
    const engine =
      document.documentElement.getAttribute("data-pk-engine") === "on"
        ? this.querySelector<HTMLElement>(".chat-main .pk-eng-input")
        : null;
    if (bar && engine) {
      const rect = engine.getBoundingClientRect();
      bar.style.position = "fixed";
      bar.style.left = `${Math.round(rect.left)}px`;
      bar.style.width = `${Math.round(rect.width)}px`;
      bar.style.bottom = `${Math.round(window.innerHeight - rect.top + 6)}px`;
      bar.style.visibility = rect.width ? "visible" : "hidden";
    } else if (bar) {
      bar.style.removeProperty("position");
      bar.style.removeProperty("left");
      bar.style.removeProperty("width");
      bar.style.removeProperty("bottom");
      bar.style.removeProperty("visibility");
    }
    // The header <select> options arrive after the sessions list loads; a
    // .value template binding committed before the options exist leaves the
    // browser on the first option, so re-sync after every render.
    // K6 queue-steer: legacy `openclaw-chat-pane[data-pinkie-followup-mode]`.
    const followUpMode = this.queueSteer?.view()?.mode;
    if (followUpMode) {
      if (this.dataset.pinkieFollowupMode !== followUpMode) {
        this.dataset.pinkieFollowupMode = followUpMode;
      }
      this.followUpModeAttrOwned = true;
    } else if (this.followUpModeAttrOwned) {
      delete this.dataset.pinkieFollowupMode;
      this.followUpModeAttrOwned = false;
    }
    const select = this.querySelector<HTMLSelectElement>(".chat-pane__session-select");
    if (select && this.state && select.value !== this.state.sessionKey) {
      select.value = this.state.sessionKey;
    }
    // K6-1b compat bridge: chatRunId/chatStream are mutated across several
    // chat-* modules rather than in one place, so the reliable point to sync
    // the bridge's run-active state is here, after every render those fields
    // can affect. Only push on an actual change to avoid redundant Map writes.
    const state = this.state;
    const runActive = Boolean(state && (state.chatRunId || state.chatStream));
    if (runActive !== this.lastPushedRunActive) {
      this.lastPushedRunActive = runActive;
      this.resumeController?.onRunStateChange(runActive);
      // The sent message consumed the research mark; let the gateway say so.
      if (!runActive && state) {
        this.researchController.onRunEnded(state.sessionKey);
      }
    }
    if (state?.connected) {
      this.researchController.syncIfSessionChanged(state.sessionKey);
    }
    this.syncPlanCard();
  }

  /**
   * K6 plan card: fetches once per session after connect, then (re)paints the
   * card. Runs after every render, so a group the render replaced gets the
   * card back without a DOM observer. Inert while laolao-plan.js is loaded.
   */
  private startPaneProcessCards(): ProcessCardController {
    return startProcessCardController({
      isActive: () => this.active,
      getSessionKey: () => this.state?.sessionKey ?? "",
      listenWindowGatewayEvents: false,
      // K6-12d: without this, `appendThinking`/`finish` never resolve a card
      // key (handleGatewayEvent alone never calls bindCardKey), so every
      // thinking burst only buffers and the thinking box/status pill never
      // get an episode to render. Match `pinkieProcessTurnKey`'s run-keyed
      // form exactly so the controller's card key lines up with the DOM's
      // `data-pinkie-process` key the timeline already rendered.
      resolveCardKey: (gatewayRunId) => {
        const state = this.state;
        const runId = gatewayRunId || state?.chatRunId;
        const sessionKey = state?.sessionKey;
        return runId && sessionKey ? `pinkie:process:${sessionKey}:run:${runId}` : "";
      },
    });
  }

  private syncPlanCard() {
    const controller = this.planController;
    const dom = this.planCardDom;
    const state = this.state;
    if (!controller || !dom || !state) {
      return;
    }
    if (controller.isLegacyActive()) {
      dom.reset();
      return;
    }
    const key = state.sessionKey ?? "";
    if (key && state.connected && this.planFetchedKey !== key) {
      this.planFetchedKey = key;
      controller.handleSessionChange(key);
      void controller.refresh();
    }
    dom.paint(this.querySelector(".chat-thread-inner") ?? this, controller.getPlan());
  }

  // K6-12d: a process card's typewriter effect (`visibleText`) advances with
  // elapsed time, not just with gateway events, so repainting only from
  // `processCardController.subscribe` leaves it frozen between events. While
  // `hasActiveTyping()` is true, keep requesting frames and repainting; the
  // loop stops itself once every episode has finished typing, so it never
  // runs during an idle pane.
  private ensureProcessCardTypingLoop(): void {
    if (this.processCardTypingFrame || !this.processCardController) {
      return;
    }
    const step = (): void => {
      this.processCardTypingFrame = 0;
      const controller = this.processCardController;
      if (!controller || !this.isConnected) {
        return;
      }
      this.processCardRenderVersion++;
      this.requestUpdate();
      if (controller.hasActiveTyping()) {
        this.processCardTypingFrame = window.requestAnimationFrame(step);
      }
    };
    if (this.processCardController.hasActiveTyping()) {
      this.processCardTypingFrame = window.requestAnimationFrame(step);
    }
  }

  private cancelProcessCardTypingLoop(): void {
    if (this.processCardTypingFrame) {
      window.cancelAnimationFrame(this.processCardTypingFrame);
      this.processCardTypingFrame = 0;
    }
  }

  override disconnectedCallback() {
    getChatViewport()?.release(this);
    this.nativeDraftCleanup?.();
    this.nativeDraftCleanup = null;
    this.announceCommandPaletteTarget(null);
    this.cancelProcessCardTypingLoop();
    resetChatViewState(this.paneId);
    this.state = undefined;
    this.connectedClient = null;
    super.disconnectedCallback();
  }

  private applySessionsState(stateValue: ApplicationContext["sessions"]["state"]) {
    const state = this.state;
    if (!state) {
      return;
    }
    const selectedSessionDeleted = stateValue.deletedSessions.some(({ key, agentId }) =>
      uiSessionEventMatches(
        {
          agentsList: this.context.agents.state.agentsList,
          hello: this.context.gateway.snapshot.hello,
          sessionKey: state.sessionKey,
        },
        key,
        agentId,
      ),
    );
    for (const { key } of stateValue.deletedSessions) {
      clearChatMessagesFromCache(state.chatMessagesBySession, state, { sessionKey: key });
    }
    state.sessionsResult = stateValue.result;
    state.sessionsResultAgentId = stateValue.agentId;
    state.sessionsLoading = stateValue.loading;
    state.sessionsError = stateValue.error;
    const selectedSession = stateValue.result?.sessions.find((row) =>
      areUiSessionKeysEquivalent(row.key, state.sessionKey),
    );
    if (selectedSession) {
      state.selectedChatSessionArchived = selectedSession.archived === true;
      this.markSessionRead(selectedSession);
    }
    if (selectedSessionDeleted) {
      const agentId =
        parseAgentSessionKey(state.sessionKey)?.agentId ??
        this.context.agentSelection.state.selectedId ??
        "main";
      this.onPaneSessionChange?.(
        this.paneId,
        buildAgentMainSessionKey({
          agentId,
          mainKey: resolveUiConfiguredMainKey({
            agentsList: this.context.agents.state.agentsList,
            hello: this.context.gateway.snapshot.hello,
          }),
        }),
      );
      return;
    }
    const reconciledLocalCompletion = reconcileStaleChatRunAfterSessionStatePublication(state);
    if (!reconciledLocalCompletion) {
      state.requestUpdate?.();
    }
  }

  private applyApplicationConfig(config: ApplicationContext["config"]["current"]) {
    const state = this.state;
    if (!state) {
      return;
    }
    const previousTerminalAvailable = state.terminalAvailable;
    state.terminalAvailable =
      config.terminalEnabled &&
      state.connected &&
      hasOperatorAdminAccess(state.hello?.auth ?? null) &&
      isGatewayMethodAdvertised(this.context.gateway.snapshot, "terminal.open") === true;
    const rootsChanged =
      state.localMediaPreviewRoots.length !== config.localMediaPreviewRoots.length ||
      state.localMediaPreviewRoots.some(
        (value, index) => value !== config.localMediaPreviewRoots[index],
      );
    if (
      !rootsChanged &&
      state.terminalAvailable === previousTerminalAvailable &&
      state.embedSandboxMode === config.embedSandboxMode &&
      state.allowExternalEmbedUrls === config.allowExternalEmbedUrls &&
      state.chatMessageMaxWidth === config.chatMessageMaxWidth
    ) {
      return;
    }
    state.localMediaPreviewRoots = config.localMediaPreviewRoots;
    state.embedSandboxMode = config.embedSandboxMode;
    state.allowExternalEmbedUrls = config.allowExternalEmbedUrls;
    state.chatMessageMaxWidth = config.chatMessageMaxWidth;
    state.requestUpdate?.();
  }

  private applyGatewaySnapshot(snapshot: ApplicationGatewaySnapshot) {
    const state = this.state;
    if (!state) {
      return;
    }
    const wasConnected = state.connected;
    const clientChanged = this.connectedClient !== snapshot.client;
    state.client = snapshot.client;
    state.connected = snapshot.connected;
    state.hello = snapshot.hello;
    state.terminalAvailable =
      this.context.config.current.terminalEnabled &&
      snapshot.connected &&
      hasOperatorAdminAccess(snapshot.hello?.auth ?? null) &&
      isGatewayMethodAdvertised(snapshot, "terminal.open") === true;
    state.assistantAgentId = snapshot.assistantAgentId;
    const routeSessionKey = this.sessionKey.trim();
    const canonicalRouteSessionKey = routeSessionKey
      ? resolveSessionKey(routeSessionKey, snapshot.hello)
      : null;
    if (
      routeSessionKey &&
      canonicalRouteSessionKey &&
      canonicalRouteSessionKey !== routeSessionKey
    ) {
      this.onPaneSessionChange?.(this.paneId, canonicalRouteSessionKey, { replace: true });
      state.requestUpdate?.();
      return;
    }
    state.assistantName = this.context.config.current.assistantIdentity.name;
    // Every snapshot restores the configured name, including disconnects.
    this.publicProgressController?.prepare();
    if (!snapshot.connected) {
      if (wasConnected) {
        this.connectionGeneration += 1;
        const currentSessionId =
          typeof state.currentSessionId === "string" ? state.currentSessionId.trim() : "";
        if (currentSessionId) {
          state.reconnectResumeSessionId = currentSessionId;
        }
        markQueuedChatSendsWaitingForReconnect(state);
      }
      this.connectedClient = null;
      state.realtimeTalkSession?.stop();
      state.realtimeTalkSession = null;
      state.realtimeTalkActive = false;
      state.realtimeTalkStatus = "idle";
      state.resetToolStream();
      state.requestUpdate?.();
      return;
    }
    if (clientChanged && snapshot.client) {
      const startupClient = snapshot.client;
      const startupGeneration = ++this.connectionGeneration;
      const startupSessionKey = state.sessionKey;
      const agentsListBeforeStartup = this.context.agents.state.agentsList;
      const clientIsCurrent = () =>
        this.connectionGeneration === startupGeneration &&
        this.connectedClient === startupClient &&
        state.client === startupClient &&
        state.connected;
      const finishStartup = async () => {
        if (!clientIsCurrent()) {
          return;
        }
        let agentsList = this.context.agents.state.agentsList;
        if (agentsList === agentsListBeforeStartup) {
          agentsList = await this.context.agents.ensureList();
        }
        if (!clientIsCurrent()) {
          return;
        }
        if (agentsList) {
          applyChatAgentsList(state, agentsList, startupClient);
        }
        state.requestUpdate?.();
        if (state.sessionKey === startupSessionKey) {
          // K6-15 ask-user: a reload straight into ?session= never goes through
          // switchPaneSession, so restore the unanswered question here as well.
          if (this.active) {
            this.askUserController?.restoreFromHistory(
              state.chatMessages as Parameters<AskUserControllerApi["restoreFromHistory"]>[0],
            );
          }
          this.sendPendingSkillWorkshopRevision(startupSessionKey);
        }
      };
      this.connectedClient = startupClient;
      void syncSelectedSessionMessageSubscription(state, { force: true });
      void retryReconnectableQueuedChatSends(state);
      void refreshPageChat(state, { startup: true, awaitHistory: true }).finally(() => {
        void finishStartup();
      });
      void refreshChatModelAuthStatus(state).finally(() => state.requestUpdate?.());
      void this.loadAssistantIdentity(state);
    }
    state.requestUpdate?.();
  }

  private renderPaneHeader(state: ChatPageHost) {
    if (this.chrome !== "pane") {
      return null;
    }
    const sessions = state.sessionsResult?.sessions ?? [];
    const currentSession = sessions.find((row) => row.key === state.sessionKey);
    const options = currentSession ? sessions : [{ key: state.sessionKey }, ...sessions];
    return html`
      <div class="chat-pane__header ${this.active ? "chat-pane--active" : ""}">
        <label class="chat-pane__session-label">
          <span class="agent-chat__sr-only">${t("chat.splitView.sessionSelect")}</span>
          <select
            class="chat-pane__session-select"
            aria-label=${t("chat.splitView.sessionSelect")}
            .value=${state.sessionKey}
            @change=${(event: Event) => {
              const nextSessionKey = (event.target as HTMLSelectElement).value;
              if (nextSessionKey && nextSessionKey !== state.sessionKey) {
                this.onPaneSessionChange?.(this.paneId, nextSessionKey);
              }
            }}
          >
            ${options.map(
              (row) => html`
                <option value=${row.key}>
                  ${resolveSessionDisplayName(
                    row.key,
                    sessions.find((session) => session.key === row.key),
                  )}
                </option>
              `,
            )}
          </select>
        </label>
        <div class="chat-pane__actions">
          ${this.onSplitDown
            ? html`
                <openclaw-tooltip .content=${t("chat.splitView.splitDown")}>
                  <button
                    class="btn btn--ghost btn--icon"
                    type="button"
                    aria-label=${t("chat.splitView.splitDown")}
                    @click=${() => this.onSplitDown?.(this.paneId)}
                  >
                    ${icons.panelBottomOpen}
                  </button>
                </openclaw-tooltip>
              `
            : null}
          ${this.onSplitRight
            ? html`
                <openclaw-tooltip .content=${t("chat.splitView.splitRight")}>
                  <button
                    class="btn btn--ghost btn--icon"
                    type="button"
                    aria-label=${t("chat.splitView.splitRight")}
                    @click=${() => this.onSplitRight?.(this.paneId)}
                  >
                    ${icons.panelRightOpen}
                  </button>
                </openclaw-tooltip>
              `
            : null}
          ${this.onClosePane
            ? html`
                <openclaw-tooltip .content=${t("chat.splitView.closePane")}>
                  <button
                    class="btn btn--ghost btn--icon"
                    type="button"
                    aria-label=${t("chat.splitView.closePane")}
                    @click=${() => this.onClosePane?.(this.paneId)}
                  >
                    ${icons.x}
                  </button>
                </openclaw-tooltip>
              `
            : null}
        </div>
      </div>
    `;
  }

  override render() {
    const state = this.state;
    if (!state) {
      return html`<main class="app-shell app-shell--booting" aria-busy="true"></main>`;
    }
    const queueSteerView = this.queueSteer?.view() ?? null;
    if (
      state.connected &&
      this.messageActionsRuntime &&
      (this.messageActionsHistory !== state.chatMessages ||
        this.messageActionsKey !== state.sessionKey)
    ) {
      this.messageActionsHistory = state.chatMessages;
      this.messageActionsKey = state.sessionKey;
      void this.messageActionsRuntime.refresh();
    }
    if (state.connected) {
      this.checkpointNative?.sync();
    }
    const currentAgentId = resolveChatAgentId(state);
    const agentDefaultModel = paneAgentDefaultModel(currentAgentId, this.context);
    const selectedSessionArchived =
      state.selectedChatSessionArchived ||
      state.sessionsResult?.sessions.some(
        (row) => row.archived === true && areUiSessionKeysEquivalent(row.key, state.sessionKey),
      ) === true;
    const disabledReason = !state.connected
      ? t("chat.disconnected")
      : selectedSessionArchived
        ? t("chat.archivedSessionDisabled")
        : null;
    const canOpenRealtimeTalkSettings = hasOperatorAdminAccess(
      this.context.gateway.snapshot.hello?.auth ?? null,
    );
    const sideBySideSnapshot = resolveNativeSideBySideSnapshot(
      this.sideBySideController,
      state.sessionKey,
    );
    const sideBySideOptions = sideBySideModelOptionsFromCatalog(state.chatModelCatalog);
    const sideBySideUnavailable = sideBySideUnavailableModelValues(state.chatModelCatalog);
    const sideBySideModelNames = new Map(
      sideBySideOptions.map((option) => [option.value, option.label]),
    );
    const sideBySideControls: TemplateResult | typeof nothing = sideBySideSnapshot
      ? renderSideBySideComposerControls({
          toggleState: sideBySideSnapshot.toggleState,
          pickRow: sideBySideSnapshot.armed
            ? {
                pick: sideBySideSnapshot.pick,
                options: sideBySideOptions,
                modelNames: sideBySideModelNames,
                unavailableValues: sideBySideUnavailable,
              }
            : null,
          onToggle: () => {
            this.sideBySideController?.arm(state.sessionKey);
          },
          onPickChange: (index, value) => {
            this.sideBySideController?.setPick(state.sessionKey, index, value);
          },
        } satisfies SideBySideComposerControlsProps)
      : nothing;
    const attachmentSessionKey = state.sessionKey;
    const attachmentSessionGeneration = this.attachmentSessionGeneration;
    const props: ChatProps = {
      paneId: this.paneId,
      sessionKey: state.sessionKey,
      onSessionKeyChange: (next) => {
        this.onPaneSessionChange?.(this.paneId, next);
      },
      thinkingLevel: state.chatThinkingLevel,
      autoExpandToolCalls: state.chatVerboseLevel === "full",
      showThinking: state.settings.chatShowThinking,
      showToolCalls: state.settings.chatShowToolCalls,
      loading: state.chatLoading,
      sending: state.chatSending,
      canAbort: hasAbortableSessionRun(state),
      runStatus: state.chatRunStatus,
      pinkieRunStatus: this.runStatusRuntime?.view(),
      processCardRenderVersion: this.processCardRenderVersion,
      getProcessSnapshot: (cardKey: string) =>
        this.processCardController?.getSnapshot(cardKey) ?? null,
      onPinkieRunStatusAction: (id) => {
        if (id === "stop") {
          void state.handleAbortChat({ preserveDraft: true });
        } else if (id === "skip") {
          void this.runStatusRuntime?.skip();
        } else {
          const target = document.querySelector<HTMLElement>(
            '.laolao-ask button, .laolao-ask input, [class*="approval"] button',
          );
          target?.scrollIntoView({ block: "nearest" });
          target?.focus();
        }
      },
      compactionStatus: state.compactionStatus,
      fallbackStatus: state.fallbackStatus,
      messages: state.chatMessages,
      messageActions: this.messageActionsRuntime ?? undefined,
      messageActionsVersion: this.messageActionsVersion,
      checkpoint: this.checkpointNative?.view() ?? null,
      checkpointVersion: this.checkpointNative?.version() ?? 0,
      checkpointDialog: this.checkpointNative?.dialog() ?? null,
      messageActionModels: state.chatModelCatalog,
      sideResult: state.chatSideResult,
      toolMessages: state.chatToolMessages,
      streamSegments: state.chatStreamSegments,
      stream: state.chatStream,
      streamStartedAt: state.chatStreamStartedAt,
      assistantAvatarUrl: resolveChatAvatarUrl(state),
      sendShortcut: state.settings.chatSendShortcut,
      draft: state.chatMessage,
      queue: state.chatQueue,
      realtimeTalkActive: state.realtimeTalkActive,
      realtimeTalkStatus: state.realtimeTalkStatus,
      realtimeTalkDetail: state.realtimeTalkDetail,
      realtimeTalkConversation: state.realtimeTalkConversation,
      connected: state.connected,
      canSend: state.connected && !selectedSessionArchived,
      disabledReason,
      error: state.lastError,
      sessions: state.sessionsResult,
      providerQuota: {
        basePath: state.basePath,
        modelAuthStatusResult: state.modelAuthStatusResult,
      },
      sideBySideControls,
      composerControls: renderChatControls({
        paneId: this.paneId,
        agentsList: state.agentsList,
        connected: state.connected,
        hideCronSessions: state.sessionsHideCron,
        loading: state.chatLoading,
        manualRefreshInFlight: state.chatManualRefreshInFlight,
        model: {
          activeRunId: state.chatRunId,
          agentDefaultModel,
          connected: state.connected,
          draftScope: state,
          gatewayAvailable: Boolean(state.client),
          loading: state.chatLoading,
          modelCatalog: state.chatModelCatalog,
          modelOverrides: state.sessions.state.modelOverrides,
          modelSwitching: Boolean(state.chatModelSwitchPromises[state.sessionKey]),
          modelsLoading: state.chatModelsLoading,
          sending: state.chatSending,
          sessionKey: state.sessionKey,
          sessionsResult: state.sessionsResult,
          stream: state.chatStream,
          onRequestUpdate: () => state.requestUpdate?.(),
          onFastModeSelect: (next, targetSessionKey) =>
            switchChatFastMode(state, next, targetSessionKey),
          onModelSelect: (next, targetSessionKey) => switchChatModel(state, next, targetSessionKey),
          onThinkingSelect: (next, targetSessionKey) =>
            switchChatThinkingLevel(state, next, targetSessionKey),
        },
        onboarding: state.onboarding,
        runId: state.chatRunId,
        sending: state.chatSending,
        settings: state.settings,
        settingsOpen: state.chatMobileControlsOpen,
        sessionKey: state.sessionKey,
        sessionsResult: state.sessionsResult,
        stream: state.chatStream,
        realtimeTalkOptions: state.realtimeTalkOptions,
        realtimeTalkInputDevices: state.realtimeTalkInputDevices,
        realtimeTalkInputDeviceId: state.realtimeTalkInputDeviceId,
        realtimeTalkInputLoading: state.realtimeTalkInputLoading,
        realtimeTalkInputError: state.realtimeTalkInputError,
        canOpenRealtimeTalkSettings,
        onRefresh: () => handleChatManualRefresh(state),
        onRealtimeTalkInputRefresh: () => void state.refreshRealtimeTalkInputs(true),
        onRealtimeTalkInputSelect: state.selectRealtimeTalkInput,
        onRealtimeTalkOptionsChange: state.updateRealtimeTalkOptions,
        onOpenRealtimeTalkSettings: () => {
          if (!canOpenRealtimeTalkSettings) {
            return;
          }
          this.context.navigate("communications", { search: "?section=talk" });
        },
        onSettingsChange: state.applySettings,
        onSettingsOpenChange: (open, options) => {
          state.setChatMobileControlsOpen(open, options);
          if (open) {
            void state.refreshRealtimeTalkInputs(false);
          }
        },
        onToggleCronSessions: () => {
          state.sessionsHideCron = !state.sessionsHideCron;
          state.requestUpdate?.();
        },
        onOpenSplitView: this.onOpenSplitView,
      }),
      research:
        state.connected && state.client && state.sessionKey
          ? {
              ...this.researchController.view(state.sessionKey),
              onToggle: () => this.researchController.toggle(state.sessionKey),
            }
          : undefined,
      sessionWorkspace: createSessionWorkspaceProps(state),
      onOpenWorkspaceFile: (target) => openSessionWorkspaceFile(state, target),
      onRevealWorkspaceFile: (path) => revealSessionWorkspaceFile(state, path),
      onRefresh: () => {
        state.chatSideResult = null;
        state.resetToolStream();
        void refreshPageChat(state, { awaitHistory: true, scheduleScroll: false });
      },
      onChatScroll: state.handleChatScroll,
      getDraft: () => state.chatMessage,
      onDraftChange: state.handleChatDraftChange,
      onRequestUpdate: state.requestUpdate,
      onHistoryKeydown: state.handleChatInputHistoryKey,
      onSlashIntent: () => refreshChatCommands(state),
      showNewMessages: state.chatNewMessagesBelow && !state.chatManualRefreshInFlight,
      onScrollToBottom: state.scrollToBottom,
      attachments: state.chatAttachments,
      getPasteAttachments: () =>
        this.state === state &&
        this.attachmentSessionGeneration === attachmentSessionGeneration &&
        state.sessionKey === attachmentSessionKey
          ? (state.chatAttachments ?? [])
          : null,
      onAttachmentsChange: (next) => {
        state.chatAttachments = next;
        state.requestUpdate?.();
      },
      onSend: () => {
        const controller = this.sideBySideController;
        const text = state.chatMessage;
        const attachmentCount = state.chatAttachments?.length ?? 0;
        const decision = controller?.decideSend({ key: state.sessionKey, text, attachmentCount });
        if (decision?.action === "toast") {
          window.dispatchEvent(
            new CustomEvent("laolao:toast", { detail: { message: decision.message } }),
          );
          return;
        }
        if (decision?.action === "start") {
          const trimmedText = text.trim();
          state.handleChatDraftChange("");
          state.chatAttachments = [];
          void controller?.startComparison({ key: state.sessionKey, text: trimmedText });
          return;
        }
        // K6 queue-steer: busy + "立即追加" interrupts the run and sends next.
        const queueSteer = this.queueSteer;
        if (queueSteer) {
          void queueSteer.interceptSend(() => state.handleSendChat());
        } else {
          void state.handleSendChat();
        }
      },
      onCompact: () => void state.handleSendChat("/compact"),
      onOpenSessionCheckpoints: () => {
        const search = new URLSearchParams({ session: state.sessionKey });
        if (selectedSessionArchived) {
          search.set("showArchived", "1");
        }
        this.context.navigate("sessions", { search: `?${search.toString()}` });
      },
      onToggleRealtimeTalk: () => void state.toggleRealtimeTalk(),
      onDismissError: () => {
        dismissChatError(state as never);
        state.requestUpdate?.();
      },
      onDismissRealtimeTalkError: () => {
        dismissRealtimeTalkError(state as never);
        state.requestUpdate?.();
      },
      onAbort: () => void state.handleAbortChat({ preserveDraft: true }),
      onQueueRemove: state.removeQueuedMessage,
      onQueueRetry: (id) => void state.retryQueuedChatMessage(id),
      onQueueSteer: (id) => {
        if (!this.queueSteer?.steer(id)) {
          void state.steerQueuedChatMessage(id);
        }
      },
      followUp: queueSteerView,
      onGoalCommand: (command) => void state.handleSendChat(command),
      onDismissSideResult: () => {
        state.chatSideResult = null;
        state.requestUpdate?.();
      },
      replyTarget: state.chatReplyTarget ?? null,
      onClearReply: () => {
        state.chatReplyTarget = null;
        state.requestUpdate?.();
      },
      onSetReply: (target) => {
        state.chatReplyTarget = target;
        state.requestUpdate?.();
      },
      isPaneBusy: isChatPaneBusy({
        chatRunId: state.chatRunId,
        chatSending: state.chatSending,
        chatStream: state.chatStream,
      }),
      onEditMessage: (detail) => handleEditChatMessage(state, detail),
      sideBySidePanel:
        sideBySideSnapshot?.view && sideBySideSnapshot.sessionKey
          ? ({
              key: sideBySideSnapshot.sessionKey,
              metre: document.documentElement.getAttribute("data-laolao-mode") === "metre",
              busy: sideBySideSnapshot.busy,
              question: sideBySideSnapshot.question,
              view: sideBySideSnapshot.view,
              texts: sideBySideSnapshot.texts,
              words: sideBySideWords(document.documentElement.getAttribute("data-laolao-mode")),
              modelNames: sideBySideModelNames,
            } satisfies SideBySidePanelView)
          : null,
      sideBySidePanelHandlers: {
        onStopAll: () => void this.sideBySideController?.abort(state.sessionKey),
        onStopSide: (side) => void this.sideBySideController?.abort(state.sessionKey, side),
        onAdopt: (side) => void this.sideBySideController?.adopt(state.sessionKey, side),
        onDiscard: () => void this.sideBySideController?.discard(state.sessionKey),
        onDismissLost: () => this.sideBySideController?.dismissLost(state.sessionKey),
      } satisfies SideBySidePanelHandlers,
      onNewSession: () => void this.createSession(),
      onClearHistory: () => void clearChatHistory(state),
      agentsList: state.agentsList,
      currentAgentId,
      fullMessageAgentId: scopedAgentParamsForSession(state, state.sessionKey).agentId,
      onAgentChange: (agentId) => {
        const nextSessionKey = buildAgentMainSessionKey({ agentId });
        this.onPaneSessionChange?.(this.paneId, nextSessionKey);
      },
      onSessionSelect: (next) => {
        this.onPaneSessionChange?.(this.paneId, next);
      },
      onLoadSidebarFullMessage: async (
        request: SidebarFullMessageRequest,
      ): Promise<DetailFullMessageResult | null> => {
        if (!state.client || !state.connected) {
          return null;
        }
        return state.client.request<DetailFullMessageResult>("chat.message.get", {
          sessionKey: request.sessionKey,
          ...(request.agentId ? { agentId: request.agentId } : {}),
          messageId: request.messageId,
          maxChars: CHAT_DETAIL_FULL_MESSAGE_MAX_CHARS,
        });
      },
      sidebarOpen: state.sidebarOpen,
      sidebarContent: state.sidebarContent,
      splitRatio: state.splitRatio,
      canvasPluginSurfaceUrl: state.hello?.pluginSurfaceUrls?.canvas ?? null,
      onOpenSidebar: state.handleOpenSidebar,
      onCloseSidebar: state.handleCloseSidebar,
      onSplitRatioChange: state.handleSplitRatioChange,
      assistantName: state.assistantName,
      assistantAvatar: state.assistantAvatar,
      userName: state.userName,
      userAvatar: state.userAvatar,
      localMediaPreviewRoots: state.localMediaPreviewRoots,
      embedSandboxMode: state.embedSandboxMode,
      allowExternalEmbedUrls: state.allowExternalEmbedUrls,
      chatMessageMaxWidth: state.chatMessageMaxWidth,
      assistantAttachmentAuthToken: resolveAssistantAttachmentAuthToken(state as never),
      onAssistantAttachmentLoaded: () => state.scrollToBottom(),
      basePath: state.basePath,
    };
    const askCard = this.askUserCard;
    return html`
      ${this.renderPaneHeader(state)}${renderChat(props)}
      ${askCard
        ? html`<laolao-ask-card
            .view=${askCard}
            .handlers=${{
              onPick: (labels: string[], other?: string) =>
                this.askUserController?.submit(labels, other),
              onLater: () => this.askUserController?.close("dismiss"),
            }}
          ></laolao-ask-card>`
        : nothing}
      ${this.runNotifyAskOpen ? this.renderRunNotifyAsk() : nothing}
    `;
  }

  // Injection `showPrompt()`: fixed above the composer, left-aligned with it.
  private renderRunNotifyAsk() {
    const rect = this.querySelector(".agent-chat__input")?.getBoundingClientRect();
    if (!rect?.width) {
      return nothing;
    }
    const answer = (yes: boolean) => {
      answerRunNotify(yes);
      this.runNotifyAsk?.close();
    };
    return html`<div
      class="pk-notify-ask"
      role="dialog"
      aria-label=${RUN_NOTIFY_ASK.text}
      style=${styleMap({
        left: `${Math.round(rect.left)}px`,
        bottom: `${Math.round(window.innerHeight - rect.top + 46)}px`,
      })}
    >
      <img src="laolao-pinkie-status-asking.png" alt="" />
      <span>${RUN_NOTIFY_ASK.text}</span>
      <button type="button" class="pk-run__btn" data-act="answer" @click=${() => answer(true)}>
        ${RUN_NOTIFY_ASK.yes}
      </button>
      <button type="button" class="pk-run__btn" @click=${() => answer(false)}>
        ${RUN_NOTIFY_ASK.no}
      </button>
    </div>`;
  }
}

function readRunNotifyStorage(): RunNotifyStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readNotificationApi(): RunNotifyPermissionApi | null {
  const api = (globalThis as unknown as { Notification?: unknown }).Notification;
  return typeof api === "function" ? (api as RunNotifyPermissionApi) : null;
}

guardChatPaneRender(ChatPane);

if (!customElements.get("openclaw-chat-pane")) {
  customElements.define("openclaw-chat-pane", ChatPane);
}

declare global {
  interface HTMLElementTagNameMap {
    "openclaw-chat-pane": ChatPane;
  }
}
