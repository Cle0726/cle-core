import {
  buildControlMessage,
  currentConnectorName,
  loadProjectContext,
  parseFileRequest,
  pluginSelected,
  sameConversation,
  selectPluginForNewChat,
} from "./web-gpt-collab-protocol.ts";
import {
  appendActivity,
  browserControl,
  ensureCollaborationConnection,
  isCollabEnabled,
  resolveSelectedWorkspace,
  resolveSessionKey,
  wait,
  type CollabActivityStage,
  type CollabEnv,
  type WebGptActivityState,
  type WebGptCollabState,
} from "./web-gpt-collab.ts";

export type WebGptTurnResult = "native" | "web-direct" | "blocked" | "cancelled";

export interface WebGptCollabTurnDeps {
  env: CollabEnv;
  state: WebGptCollabState;
  activity: WebGptActivityState;
  onSync(): void;
}

export interface WebGptCollabTurn {
  prepare(preview?: string, isCurrent?: () => boolean): Promise<WebGptTurnResult>;
  isArming(): boolean;
  isBrowserBusy(): boolean;
  runBrowserManagement(operation: () => void): Promise<void>;
  openChatGpt(isCurrent: () => boolean): Promise<{ recoveredFromStaleConversation?: boolean }>;
}

type Snapshot = Record<string, unknown> & {
  ready?: boolean;
  url?: string;
  chatMode?: string;
  pluginLabel?: string;
  conversationUrl?: string;
  latestAssistant?: string;
  assistantId?: string;
  assistantCount?: number;
  assistantCountRole?: number;
  assistantCountTurns?: number;
  turnCount?: number;
  generating?: boolean;
  sent?: boolean;
  selected?: boolean;
  recoveredFromStaleConversation?: boolean;
};

type ProjectContextResult = {
  files?: Array<{ path: string }>;
  manifest?: unknown[];
  errors?: string[];
};

type Rpc = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>;

const HOME = "https://chatgpt.com/";
const EMPTY_REPLY = "EMPTY_WEB_GPT_REPLY";
const SWITCHED = "会话已切换，本轮已停止发送";
const COMPOSER_SELECTOR = ".agent-chat__composer-combobox textarea";

class TurnError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

const truncateUtf8 = (text: string, maxBytes: number): string => {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= maxBytes) {
    return text;
  }
  return `${new TextDecoder().decode(bytes.slice(0, maxBytes)).replace(/�+$/, "")}…`;
};

const countOf = (value: unknown): number | "?" =>
  Number.isFinite(Number(value)) ? Number(value) : "?";

const str = (value: unknown): string => (typeof value === "string" ? value : "");

export function createWebGptCollabTurn(deps: WebGptCollabTurnDeps): WebGptCollabTurn {
  const { env, state, onSync } = deps;
  let arming: Promise<WebGptTurnResult> | null = null;
  let browserOwner: "turn" | "management" | null = null;
  const browserBusyMessage = "网页 GPT 正在协作或打开管理页面，请等待当前操作结束";
  const acquireManagement = () => {
    if (browserOwner !== null) {
      throw new TurnError(browserBusyMessage);
    }
    browserOwner = "management";
    onSync();
  };
  const releaseManagement = () => {
    browserOwner = null;
    onSync();
  };
  const runBrowserManagement = async (operation: () => void): Promise<void> => {
    acquireManagement();
    try {
      operation();
    } finally {
      // These existing host navigation/reset messages are fire-and-forget.
      // Hold ownership across the dispatch, without inventing a completion ACK.
      releaseManagement();
    }
  };
  const sessionKey = () => resolveSessionKey(env);
  const log = (stage: CollabActivityStage, title: string, detail: string, key: string) =>
    appendActivity(env, stage, title, detail, key);
  const control = async (action: string, args?: Record<string, unknown>, timeoutMs?: number) =>
    (await browserControl(state, env, action, args, timeoutMs)) as Snapshot;
  const peek = async (): Promise<Snapshot | null> => {
    try {
      return await control("snapshot");
    } catch {
      return null;
    }
  };
  const conversation = () => state.connection?.conversation as Record<string, unknown> | undefined;
  const assertKey = (key: string, message = SWITCHED) => {
    if (sessionKey() !== key) {
      throw new TurnError(message);
    }
  };
  const pageInfo = (s: Snapshot | null) => ({
    url: String(s?.url || "未打开").slice(0, 180),
    ready: s?.ready ? "可用" : "未就绪",
    mode: s?.chatMode || "未知",
  });

  const ensureChatGPTReady = async (
    useProject: boolean,
    assertCurrent: () => void = () => {},
  ): Promise<Snapshot> => {
    assertCurrent();
    const bridge = env.browserBridge();
    if (!bridge) {
      throw new TurnError("请使用碧琪 App 的内置浏览器运行网页协作");
    }
    if (!state.connection) {
      await ensureCollaborationConnection(state, env, () => {
        assertCurrent();
        return true;
      });
      assertCurrent();
    }
    const conv = conversation();
    const saved = useProject
      ? str(conv?.projectChatUrl)
      : conv?.webChatSurface === "chat"
        ? str(conv?.webChatUrl)
        : "";
    const target = saved || HOME;
    const hasSaved = target !== HOME;
    const connectorName = currentConnectorName(state);
    let chatSwitchClicked = false;
    const verifyChatMode = async (s: Snapshot, atHome: boolean): Promise<boolean> => {
      assertCurrent();
      if (s.chatMode === "work" && !atHome) {
        throw new TurnError("当前网页会话属于工作模式；已阻止发送，请新建聊天模式会话");
      }
      if (atHome && s.chatMode === "unknown" && chatSwitchClicked) {
        return true;
      }
      if (atHome && s.chatMode !== "chat") {
        // The composer can render before the Chat/Work switch; wait instead of failing.
        const selection = await control("selectChat");
        assertCurrent();
        if (!selection.selected) {
          return false;
        }
        chatSwitchClicked = true;
        return false;
      }
      return true;
    };
    let snapshot = await peek();
    assertCurrent();
    if (!snapshot?.ready || !sameConversation(snapshot.url ?? "", target)) {
      // Browser bridge, not a Window: its postMessage takes no targetOrigin.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      bridge.postMessage({ action: "open", url: target });
    }
    for (let attempt = 0; attempt < 90; attempt += 1) {
      await wait(env, attempt ? 400 : 120);
      assertCurrent();
      snapshot = await peek();
      assertCurrent();
      if (!snapshot?.ready || !sameConversation(snapshot.url ?? "", target)) {
        continue;
      }
      if (!(await verifyChatMode(snapshot, !hasSaved))) {
        continue;
      }
      assertCurrent();
      if (!useProject) {
        if (!snapshot.pluginLabel) {
          return snapshot;
        }
        break;
      }
      if (!hasSaved) {
        if (pluginSelected(snapshot, connectorName)) {
          return snapshot;
        }
        if (!(await selectPluginForNewChat(env, state, connectorName))) {
          throw new TurnError("新网页会话没能选中当前项目插件，已阻止发送；请检查 ChatGPT 连接器");
        }
        return (await peek()) ?? snapshot;
      }
      if (!pluginSelected(snapshot, connectorName)) {
        throw new TurnError(
          "原网页会话没有选中当前项目插件，已阻止错误发送；请检查 ChatGPT 连接器",
        );
      }
      return snapshot;
    }
    // A slow saved chat is not a lost chat: never silently split this session's web context.
    if (hasSaved) {
      const p = pageInfo(snapshot);
      throw new TurnError(
        `原 ChatGPT 会话暂时没有加载完成，已保留会话绑定和原消息。网页当前 ${p.url}；输入框 ${p.ready}；模式 ${p.mode}`,
      );
    }
    if (!useProject) {
      assertCurrent();
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      bridge.postMessage({ action: "open", url: HOME });
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await wait(env, attempt ? 400 : 120);
        assertCurrent();
        snapshot = await peek();
        assertCurrent();
        if (!snapshot?.ready || !sameConversation(snapshot.url ?? "", HOME)) {
          continue;
        }
        if (!(await verifyChatMode(snapshot, true))) {
          continue;
        }
        assertCurrent();
        if (!snapshot.pluginLabel) {
          return { ...snapshot, recoveredFromStaleConversation: hasSaved };
        }
      }
    }
    const p = pageInfo(snapshot);
    throw new TurnError(
      `ChatGPT 聊天模式或输入框没有就绪（保存会话：${hasSaved ? "有" : "无"}，网页：${p.url}，输入框：${p.ready}，模式：${p.mode}）；消息已保留`,
    );
  };

  const bindConversation = async (
    url: string,
    useProject: boolean,
    key: string,
    workspace: string,
  ) => {
    assertKey(key, "会话已切换，停止绑定网页对话");
    const conv = conversation();
    if (!url || (useProject ? conv?.projectChatUrl : conv?.webChatUrl) === url) {
      return;
    }
    const gateway = env.gateway();
    if (!gateway) {
      return;
    }
    try {
      const mode = useProject ? "project" : "web";
      const saved = await gateway.request(
        "pinkie.webGpt.connection.bindConversation",
        { sessionKey: key, workspace, url, mode },
        20_000,
      );
      if (sessionKey() === key) {
        state.connection = saved as WebGptCollabState["connection"];
        onSync();
      }
    } catch (error) {
      await log(
        "note",
        "网页会话未保存",
        error instanceof Error ? error.message : "保存网页会话地址失败",
        key,
      );
    }
  };

  const waitForChatGPTReply = async (
    baseline: Snapshot,
    useProject: boolean,
    key: string,
  ): Promise<string> => {
    const workspace = resolveSelectedWorkspace(env);
    const baselineCount = Number(baseline.assistantCount) || 0;
    const baselineId = String(baseline.assistantId || "");
    let lastText = "";
    let stable = 0;
    let blankStable = 0;
    let boundUrl = "";
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await wait(env, attempt < 8 ? 500 : 1_000);
      assertKey(key, "会话已切换，停止接收旧网页对话");
      const s = await control("snapshot");
      if (s.conversationUrl) {
        boundUrl = s.conversationUrl;
      }
      const text = String(s.latestAssistant || "").trim();
      const assistantId = String(s.assistantId || "");
      const hasNew =
        Number(s.assistantCount || 0) > baselineCount ||
        (Boolean(assistantId) && assistantId !== baselineId);
      if (!hasNew && attempt >= 60 && !s.generating) {
        const [role, turns, total] = [s.assistantCountRole, s.assistantCountTurns, s.turnCount].map(
          countOf,
        );
        throw new TurnError(
          `ChatGPT 网页回复未被识别（角色 ${role}、回合 ${turns}、总回合 ${total}、发送前 ${baselineCount}）`,
        );
      }
      if (!hasNew) {
        continue;
      }
      blankStable = !text && !s.generating ? blankStable + 1 : 0;
      if (blankStable >= 6) {
        throw new TurnError("ChatGPT 网页生成了空白回复", EMPTY_REPLY);
      }
      if (!text) {
        continue;
      }
      stable = !s.generating && text === lastText ? stable + 1 : 0;
      lastText = text;
      if (!s.generating && stable >= 1) {
        if (boundUrl) {
          await bindConversation(boundUrl, useProject, key, workspace);
        }
        return text;
      }
    }
    throw new TurnError("等待网页 ChatGPT 回复超时");
  };

  const sendAndWaitForReply = async (
    message: string,
    key: string,
    onSent?: () => Promise<void>,
  ) => {
    const sent = await control("send", { text: message }, 45_000);
    if (!sent.sent) {
      throw new TurnError("网页 ChatGPT 没有确认发送");
    }
    if (onSent) {
      await onSent();
    }
    return waitForChatGPTReply(sent, false, key);
  };

  const runTurn = async (
    preview: string,
    key: string,
    isCurrent: () => boolean,
    rpc: Rpc,
  ): Promise<WebGptTurnResult> => {
    try {
      const useProject = await ensureCollaborationConnection(state, env);
      if (!isCurrent()) {
        return "cancelled";
      }
      assertKey(key);
      const initial = (await loadProjectContext(env, preview)) as ProjectContextResult | null;
      const shared = new Set((initial?.files || []).map((file) => file.path));
      const sharedList = () => [...shared].join("、");
      await log(
        "note",
        "聊天模式",
        shared.size
          ? `本轮将提供项目文件正文：${sharedList()}`
          : "本轮只发送用户文字；没有项目文件正文。",
        key,
      );
      if ((await ensureChatGPTReady(useProject)).recoveredFromStaleConversation) {
        await log(
          "note",
          "网页会话已恢复",
          "原来保存的 ChatGPT 会话已失效，已自动回到首页；本轮发送后会绑定新的网页会话。",
          key,
        );
      }
      const controlMessage = buildControlMessage(
        preview,
        false,
        initial?.files?.length || initial?.manifest?.length ? initial : null,
      );
      assertKey(key);
      if (!isCurrent()) {
        return "cancelled";
      }
      let reply = await sendAndWaitForReply(controlMessage, key, async () => {
        await log(
          "sent",
          "发往网页 GPT",
          `用户任务：${truncateUtf8(preview, 1_000)}${shared.size ? `\n已附项目文件：${sharedList()}` : ""}`,
          key,
        );
        env.toast.show("已发往右侧 ChatGPT，正在等网页回复");
      });
      const requested = new Set<string>();
      for (let round = 0; round < 3; round += 1) {
        if (!isCurrent()) {
          return "cancelled";
        }
        const paths = parseFileRequest(reply);
        if (!paths.length) {
          break;
        }
        if (!state.connection?.workspace) {
          throw new TurnError("网页请求读取项目文件，但当前会话没有绑定用户项目");
        }
        const newPaths = paths.filter((item) => !requested.has(item));
        if (!newPaths.length) {
          throw new TurnError("网页重复请求同一批文件，已停止自动读取");
        }
        newPaths.forEach((item) => requested.add(item));
        const more = (await loadProjectContext(
          env,
          preview,
          newPaths,
        )) as ProjectContextResult | null;
        const files = more?.files || [];
        const errors = (more?.errors || []).join("；");
        files.forEach((file) => shared.add(file.path));
        await log(
          "note",
          "补充项目文件",
          files.length
            ? `已只读补充：${files.map((file) => file.path).join("、")}`
            : `所请求的文件无法读取：${errors}`,
          key,
        );
        const followup = files.length
          ? buildControlMessage(preview, false, more)
          : `碧琪未能读取这些路径：${errors || newPaths.join("、")}。请不要声称读过它们，基于已给出的正文回答。`;
        assertKey(key);
        await ensureChatGPTReady(false);
        if (!isCurrent()) {
          return "cancelled";
        }
        reply = await sendAndWaitForReply(followup, key);
      }
      if (parseFileRequest(reply).length) {
        throw new TurnError("网页仍要求更多文件，已达到三轮只读上限；请缩小问题范围");
      }
      await log("received", "网页 GPT 返回", reply, key);
      if (!isCurrent()) {
        return "cancelled";
      }
      assertKey(key, "会话已切换，网页回复未写入别的会话");
      const transcript = [
        `你问：${preview.trim().slice(0, 4_000)}`,
        shared.size ? `本轮提供的项目文件：${sharedList()}` : "本轮未提供项目文件",
        "",
        "ChatGPT 回复：",
        reply,
      ].join("\n");
      const displayed = (await rpc(
        "chat.inject",
        { sessionKey: key, message: transcript, label: "网页 ChatGPT" },
        12_000,
      )) as { ok?: boolean } | null;
      if (!displayed?.ok) {
        throw new TurnError("网页回复没有写入当前碧琪会话");
      }
      env.toast.show("网页 ChatGPT 已回复，本轮未调用本地模型");
      return "web-direct";
    } catch (error) {
      const message = (error instanceof Error && error.message) || "网页 GPT 协作失败";
      try {
        await log("failed", "协作失败", message, key);
      } catch {}
      if (error instanceof TurnError && error.code === EMPTY_REPLY && sessionKey() === key) {
        try {
          const notice =
            "ChatGPT 网页收到了消息，但这一轮实际生成的是空白回复。碧琪没有可回写的答案，已停止等待；原消息仍在输入框，本轮未调用本地模型。请先在右侧网页手动测试账号或网络状态。";
          await rpc(
            "chat.inject",
            { sessionKey: key, label: "网页 GPT 异常", message: notice },
            12_000,
          );
        } catch {}
      }
      env.toast.show(`${message}；消息仍在输入框，未调用本地模型`);
      return "blocked";
    }
  };

  const prepare = async (
    preview = "",
    isCurrent: () => boolean = () => true,
  ): Promise<WebGptTurnResult> => {
    if (!isCurrent()) {
      return "cancelled";
    }
    if (!isCollabEnabled(env)) {
      return "native";
    }
    if (browserOwner === "management") {
      env.toast.show(`${browserBusyMessage}；消息仍在输入框，未调用本地模型`);
      return "blocked";
    }
    const composer =
      (env.domQuery.querySelector(COMPOSER_SELECTOR) as HTMLTextAreaElement | null)?.value ?? "";
    const text = preview.trim() ? preview : composer;
    const key = sessionKey();
    const gateway = env.gateway();
    if (!key || !gateway) {
      throw new TurnError("网页 GPT 协作服务还没连接好");
    }
    const rpc: Rpc = (method, params, timeoutMs) => gateway.request(method, params, timeoutMs);
    if (!arming) {
      // Reserve before the first synchronous RPC/bridge call, including reentrant
      // callbacks. Management and collaboration must never own the browser together.
      if (browserOwner === "turn") {
        return "blocked";
      }
      browserOwner = "turn";
      const pending = runTurn(text, key, isCurrent, rpc);
      arming = pending;
      onSync();
      void pending.finally(() => {
        if (arming === pending) {
          arming = null;
          browserOwner = null;
          onSync();
        }
      });
    }
    return arming;
  };

  const openChatGpt = async (isCurrent: () => boolean) => {
    const key = sessionKey();
    const workspace = resolveSelectedWorkspace(env);
    const revision = state.connectionRevision;
    const assertCurrent = () => {
      if (
        !key ||
        !isCurrent() ||
        sessionKey() !== key ||
        resolveSelectedWorkspace(env) !== workspace ||
        state.connectionRevision !== revision
      ) {
        throw new TurnError("会话或管理面板已切换，已停止打开网页 GPT");
      }
    };
    acquireManagement();
    try {
      return await ensureChatGPTReady(false, assertCurrent);
    } finally {
      releaseManagement();
    }
  };
  return {
    prepare,
    isArming: () => browserOwner === "turn",
    isBrowserBusy: () => browserOwner !== null,
    runBrowserManagement,
    openChatGpt,
  };
}
