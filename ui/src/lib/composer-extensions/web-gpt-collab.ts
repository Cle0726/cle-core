// web-gpt-collab.ts — PART 1
//
// Ported from super-pinkie/ui/injections/laolao-web-gpt-collab.js.
// Covers: DI contracts, storage helpers, session/workspace resolution, and
// connection / pairing / auto-auth status logic (the K6-1 bridge contract —
// RPC method names and storage key prefix are unchanged from the source).
//
// Part 2 (panel UI, activity log rendering/pagination, lifecycle wiring) is
// appended below the marker at the end of this file.

/** Storage key prefix shared by every value this module reads or writes. Exact match with the source. */
export const WEB_GPT_COLLAB_STORAGE_PREFIX = "laolao:web-gpt-collab:";

/** Matches a session key bound to one of the supported agent modes. */
export const SESSION_KEY_PATTERN = /^agent:(main|project|thinking|learning|unrestricted):/;

/** RPC method names for the gateway bridge. Exact strings from the source — the schemas are unchanged. */
export const WEB_GPT_RPC_METHODS = {
  connectionGet: "pinkie.webGpt.connection.get",
  connectionStart: "pinkie.webGpt.connection.start",
  connectionUseTailscale: "pinkie.webGpt.connection.useTailscale",
  connectionPair: "pinkie.webGpt.connection.pair",
  connectionClearConversation: "pinkie.webGpt.connection.clearConversation",
  connectionUnpair: "pinkie.webGpt.connection.unpair",
  chatStatus: "pinkie.webGpt.chatStatus",
  activityGet: "pinkie.webGpt.activity.get",
  activityAppend: "pinkie.webGpt.activity.append",
} as const;

export type WebGptRpcMethod = (typeof WEB_GPT_RPC_METHODS)[keyof typeof WEB_GPT_RPC_METHODS];

/** Storage DI — replaces direct `localStorage` access. */
export interface CollabStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Gateway RPC DI — replaces direct access to the in-page sidebar's RPC bridge. */
export interface CollabGateway {
  request(method: WebGptRpcMethod | string, params: unknown, timeoutMs: number): Promise<unknown>;
}

/** Timer DI — replaces direct `setTimeout` / `clearTimeout` access. */
export interface CollabTimers {
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

/** Toast DI — replaces the direct toast-callback / custom-event fallback. */
export interface CollabToast {
  show(message: string): void;
}

/** DOM query DI — replaces direct `document.querySelector` access. */
export interface CollabDomQuery {
  querySelector(selector: string): HTMLElement | null;
}

/** Element creation DI — replaces direct `document.createElement` access. Used by the panel UI appended in part 2. */
export interface CollabDomFactory {
  createElement<TagName extends keyof HTMLElementTagNameMap>(
    tagName: TagName,
  ): HTMLElementTagNameMap[TagName];
}

/** Location DI — replaces direct `location.search` access. */
export interface CollabLocation {
  search: string;
}

/** Shape of the in-page sidebar state used to resolve a session's bound project workspace. */
export interface CollabSidebarState {
  projects?: Record<string, string[] | undefined>;
  projectFolders?: Record<string, string | undefined>;
}

/** DI for the embedded browser bridge that controls the hidden ChatGPT page (`webkit.messageHandlers.laolaoBrowserWorkspace`). */
export interface CollabBrowserBridge {
  postMessage(payload: Record<string, unknown>): void;
}

/** Result delivered asynchronously for a `browserControl` request, replacing the direct global result-delivery callback. */
export interface CollabBrowserControlResult {
  requestId: string;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
}

/** Aggregates every environment dependency this module needs. Nothing in this file touches a global directly. */
export interface CollabEnv {
  storage: CollabStorage;
  timers: CollabTimers;
  toast: CollabToast;
  domQuery: CollabDomQuery;
  dom: CollabDomFactory;
  location: CollabLocation;
  gateway(): CollabGateway | undefined;
  browserBridge(): CollabBrowserBridge | undefined;
  sidebarState(): CollabSidebarState | undefined;
  clipboardWriteText(value: string): Promise<void>;
}

/** One pending `browserControl` call, tracked while it waits for a `CollabBrowserControlResult`. */
export interface PendingBrowserControl {
  resolve(result: Record<string, unknown>): void;
  reject(error: Error): void;
  timerId: number;
}

/** Pairing details surfaced while a connector authorization is awaiting the user's pairing code. */
export interface CollabPairingInfo {
  pairingCode?: string;
  pairingExpiresAt?: number | string;
}

/** Health of the local bridge process that exposes the embedded ChatGPT page over a tunnel. */
export interface CollabBridgeInfo {
  running?: boolean | null;
  state?: string;
  tunnel?: { running?: boolean; provider?: string; detail?: string };
  publicUrl?: string;
  publicReady?: boolean | null;
  tokenCount?: number;
  connectorName?: string;
  error?: string;
}

/** Diagnostics surfaced by the gateway when it had to repair a broken ChatGPT connector pairing. */
export interface CollabChatgptRepairDiagnostics {
  connectorName?: string;
}

/** Connection/pairing status returned by the `connection.*` and `chatStatus` RPCs. */
export interface CollabConnectionState {
  bridge?: CollabBridgeInfo;
  projectRequired?: boolean;
  workspace?: string;
  conversation?: { connectorName?: string };
  diagnostics?: { chatgptRepair?: CollabChatgptRepairDiagnostics };
  accountIdentity?: string;
  pairing?: CollabPairingInfo;
  started?: { mcpUrl?: string; connectorName?: string };
  error?: string;
}

/** Mutable collaboration state held across calls. Created once per panel instance via `createWebGptCollabState`. */
export interface WebGptCollabState {
  connection: CollabConnectionState | null;
  connectionBusy: boolean;
  connectionRevision: number;
  pendingBrowserControls: Map<string, PendingBrowserControl>;
}

export const createWebGptCollabState = (): WebGptCollabState => ({
  connection: null,
  connectionBusy: false,
  connectionRevision: 0,
  pendingBrowserControls: new Map(),
});

// ---- Session / workspace resolution -----------------------------------------------------

export const resolveSessionKey = (env: CollabEnv): string => {
  const routed = new URLSearchParams(env.location.search).get("session") ?? "";
  if (routed) {
    // An explicit unsupported session (e.g. Metre) must not inherit a stale
    // active sidebar session's opt-in.
    return SESSION_KEY_PATTERN.test(routed) ? routed : "";
  }
  const active = env.domQuery.querySelector("[data-session-key].sidebar-recent-session--active");
  const key = active?.dataset.sessionKey ?? "";
  return SESSION_KEY_PATTERN.test(key) ? key : "";
};

export const collabStorageKey = (env: CollabEnv): string =>
  WEB_GPT_COLLAB_STORAGE_PREFIX + (resolveSessionKey(env) || "default");

export const resolveSelectedWorkspace = (env: CollabEnv): string => {
  const key = resolveSessionKey(env);
  if (!key) {
    return "";
  }
  const projectStatus = env.domQuery.querySelector("#laolao-project-scope");
  const label = String(
    projectStatus?.getAttribute("title") ?? projectStatus?.textContent ?? "",
  ).trim();
  const marker = "当前项目 · ";
  if (label.startsWith(marker)) {
    return label.slice(marker.length).trim();
  }
  const state = env.sidebarState();
  const projects = state?.projects;
  const projectFolders = state?.projectFolders;
  if (!projects || !projectFolders) {
    return "";
  }
  const project = Object.keys(projects).find((name) => projects[name]?.includes(key));
  return project ? String(projectFolders[project] ?? "") : "";
};

export const projectAutoStorageKey = (env: CollabEnv): string => {
  const key = resolveSessionKey(env);
  const workspace = resolveSelectedWorkspace(env).trim();
  return key && workspace
    ? `${WEB_GPT_COLLAB_STORAGE_PREFIX}project:auto:${encodeURIComponent(workspace)}`
    : "";
};

export const isProjectAutoEnabled = (env: CollabEnv): boolean => {
  const key = projectAutoStorageKey(env);
  if (!key) {
    return false;
  }
  try {
    return env.storage.getItem(key) === "1";
  } catch {
    return false;
  }
};

export const setProjectAutoEnabled = (env: CollabEnv, next: boolean): boolean => {
  const key = projectAutoStorageKey(env);
  if (!key) {
    return false;
  }
  if (next) {
    env.storage.setItem(key, "1");
  } else {
    env.storage.removeItem(key);
  }
  return true;
};

export const isCollabEnabled = (env: CollabEnv): boolean => {
  if (!resolveSessionKey(env)) {
    return false;
  }
  try {
    const preference = env.storage.getItem(collabStorageKey(env));
    if (preference === "1") {
      return true;
    }
    if (preference === "0") {
      return false;
    }
    return isProjectAutoEnabled(env);
  } catch {
    return false;
  }
};

/** Flips the per-session collaboration toggle, persists it, and reports the result exactly as the source did. */
export const toggleCollabEnabled = (env: CollabEnv): boolean => {
  const next = !isCollabEnabled(env);
  const key = collabStorageKey(env);
  try {
    if (next) {
      env.storage.setItem(key, "1");
    } else if (isProjectAutoEnabled(env)) {
      env.storage.setItem(key, "0");
    } else {
      env.storage.removeItem(key);
    }
  } catch {
    // Storage write failures are non-fatal: the in-memory toggle result below still applies this turn.
  }
  env.toast.show(next ? "这个会话的网页 GPT 协作已开启" : "网页 GPT 协作已关闭，恢复普通聊天");
  return next;
};

export const buildConnectionParams = (
  env: CollabEnv,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  sessionKey: resolveSessionKey(env),
  workspace: resolveSelectedWorkspace(env),
  ...extra,
});

// ---- Timers -------------------------------------------------------------------------------

export const wait = (env: CollabEnv, ms: number): Promise<void> =>
  new Promise((resolve) => {
    env.timers.setTimeout(resolve, ms);
  });

// ---- Embedded browser control (hidden ChatGPT page) ----------------------------------------

/** Routes a `CollabBrowserControlResult` to its waiting `browserControl` promise. Replaces the direct global result-delivery callback. */
export const deliverBrowserControlResult = (
  state: WebGptCollabState,
  env: CollabEnv,
  payload: CollabBrowserControlResult,
): void => {
  const requestId = String(payload.requestId || "");
  const pending = state.pendingBrowserControls.get(requestId);
  if (!pending) {
    return;
  }
  state.pendingBrowserControls.delete(requestId);
  env.timers.clearTimeout(pending.timerId);
  if (payload.ok) {
    pending.resolve(payload.result ?? {});
  } else {
    pending.reject(new Error(payload.error || "内置 ChatGPT 页面操作失败"));
  }
};

export const browserControl = (
  state: WebGptCollabState,
  env: CollabEnv,
  operation: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 20_000,
): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    const bridge = env.browserBridge();
    if (bridge) {
      const requestId = `web-gpt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timerId = env.timers.setTimeout(() => {
        state.pendingBrowserControls.delete(requestId);
        reject(new Error("等待内置 ChatGPT 页面超时"));
      }, timeoutMs);
      state.pendingBrowserControls.set(requestId, { resolve, reject, timerId });
      // Not window.postMessage: this is the WKWebView script message handler bridge
      // (a single-argument native callback), which has no targetOrigin parameter.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      bridge.postMessage({ action: "chatgpt-control", operation, requestId, ...payload });
    } else {
      reject(new Error("当前版本没有内置浏览器控制桥"));
    }
  });

// ---- Connection / pairing status -------------------------------------------------------------

export const loadConnection = async (
  state: WebGptCollabState,
  env: CollabEnv,
): Promise<CollabConnectionState | null> => {
  const gateway = env.gateway();
  const key = resolveSessionKey(env);
  if (!key || !gateway) {
    return null;
  }
  const params = buildConnectionParams(env);
  const revision = ++state.connectionRevision;
  const current = () =>
    revision === state.connectionRevision &&
    resolveSessionKey(env) === key &&
    resolveSelectedWorkspace(env) === params.workspace;
  state.connectionBusy = true;
  try {
    const result = (await gateway.request(
      WEB_GPT_RPC_METHODS.connectionGet,
      params,
      35_000,
    )) as CollabConnectionState;
    if (current()) {
      state.connection = result;
    }
  } catch (error) {
    if (current()) {
      state.connection = {
        ...state.connection,
        error: error instanceof Error ? error.message : "连接状态暂时不可用",
      };
    }
  } finally {
    if (current()) {
      state.connectionBusy = false;
    }
  }
  return current() ? state.connection : null;
};

// Sending a Chat message needs only the local project binding, never a
// Tailscale/MCP health check. The diagnostics remain in the management panel.
export const ensureCollaborationConnection = async (
  state: WebGptCollabState,
  env: CollabEnv,
): Promise<false> => {
  const gateway = env.gateway();
  if (!resolveSessionKey(env) || !gateway) {
    throw new Error("网页 GPT 协作服务还没连接好");
  }
  const key = resolveSessionKey(env);
  const result = await gateway.request(
    WEB_GPT_RPC_METHODS.chatStatus,
    buildConnectionParams(env),
    12_000,
  );
  if (resolveSessionKey(env) !== key) {
    throw new Error("会话已切换，本轮已停止发送");
  }
  state.connection = result as CollabConnectionState;
  return false;
};

export const connectionAction = async (
  state: WebGptCollabState,
  env: CollabEnv,
  method: WebGptRpcMethod | string,
  params: Record<string, unknown> = {},
  successMessage = "操作完成",
): Promise<void> => {
  const gateway = env.gateway();
  if (!gateway || state.connectionBusy) {
    return;
  }
  state.connectionBusy = true;
  state.connection = { ...state.connection, error: "" };
  try {
    state.connection = (await gateway.request(
      method,
      buildConnectionParams(env, params),
      125_000,
    )) as CollabConnectionState;
    env.toast.show(successMessage);
  } catch (error) {
    const message = error instanceof Error ? error.message : "操作失败";
    state.connection = { ...state.connection, error: message };
    env.toast.show(message || "网页 GPT 连接操作失败");
  } finally {
    state.connectionBusy = false;
  }
};

export const copyPairingCode = async (env: CollabEnv, value: string | undefined): Promise<void> => {
  try {
    await env.clipboardWriteText(String(value ?? ""));
    env.toast.show("配对码已复制");
  } catch {
    env.toast.show("复制失败，请手动选择配对码");
  }
};

// ---- Activity log (event list) -------------------------------------------------------------

/** Stage of one collaboration activity-log entry. Matches the CSS `[data-stage]` selectors on `.laolao-web-gpt-event` and the toggle button's status dot, and the `appendActivity(stage, ...)` call shape from the source. */
export type CollabActivityStage = "queued" | "note" | "sent" | "received" | "failed";

/** One entry in the collaboration activity log, as appended via `activity.append` and read back via `activity.get`. */
export interface CollabActivityEntry {
  stage: CollabActivityStage;
  title: string;
  detail: string;
  sessionKey: string;
  at: number;
}

/** One page of the activity log, as returned by `activity.get`. */
export interface CollabActivityPage {
  entries: CollabActivityEntry[];
  page: number;
  pageSize: number;
  total: number;
  latestStage: CollabActivityStage | "";
}

const ACTIVITY_PAGE_SIZE = 1;

/** Mutable activity-log view state held across calls. Created once per panel instance via `createWebGptActivityState`. */
export interface WebGptActivityState {
  page: number;
  data: CollabActivityPage | null;
  loading: boolean;
  error: string;
  requestRevision: number;
}

export const createWebGptActivityState = (): WebGptActivityState => ({
  page: 0,
  data: null,
  loading: false,
  error: "",
  requestRevision: 0,
});

/** Records one activity-log entry. Logging failures are swallowed: they must never block the collaboration flow that triggered them (matches the source's best-effort `appendActivity`). */
export const appendActivity = async (
  env: CollabEnv,
  stage: CollabActivityStage,
  title: string,
  detail: string,
  sessionKey: string,
): Promise<void> => {
  const gateway = env.gateway();
  if (!gateway || !sessionKey) {
    return;
  }
  const entry = { stage, label: title, text: detail, sessionKey };
  try {
    await gateway.request(WEB_GPT_RPC_METHODS.activityAppend, entry, 12_000);
  } catch {
    // Best-effort logging: a failed write here must not surface as a collaboration error.
  }
};

/** Loads one page of the activity log for the current session and stores it on `activity`. */
export const loadActivityPage = async (
  activity: WebGptActivityState,
  env: CollabEnv,
  page = activity.page,
): Promise<CollabActivityPage | null> => {
  const gateway = env.gateway();
  const sessionKey = resolveSessionKey(env);
  if (!gateway || !sessionKey) {
    return null;
  }
  const revision = ++activity.requestRevision;
  const isCurrent = () =>
    revision === activity.requestRevision && resolveSessionKey(env) === sessionKey;
  activity.loading = true;
  activity.error = "";
  try {
    const result = (await gateway.request(
      WEB_GPT_RPC_METHODS.activityGet,
      { sessionKey, limit: ACTIVITY_PAGE_SIZE, offset: page },
      8_000,
    )) as {
      sessionKey?: unknown;
      events?: Array<{ stage?: unknown; label?: unknown; text?: unknown; at?: unknown }>;
      totalEvents?: unknown;
      latestStage?: unknown;
    };
    if (!isCurrent()) {
      return null;
    }
    // Older hosts can return an empty acknowledgement for an unconfigured,
    // disabled collaboration session. Never accept unscoped activity entries
    // or an explicit foreign session, even when collaboration is disabled.
    if (
      !isCollabEnabled(env) &&
      result &&
      typeof result === "object" &&
      (Object.keys(result).length === 0 ||
        (Object.keys(result).length === 1 && "ok" in result && result.ok === true))
    ) {
      activity.page = 0;
      activity.data = {
        page: 0,
        pageSize: ACTIVITY_PAGE_SIZE,
        entries: [],
        total: 0,
        latestStage: "",
      };
      return activity.data;
    }
    if (result?.sessionKey !== sessionKey || !Array.isArray(result.events)) {
      activity.data = null;
      activity.error = "协作记录暂时不可用";
      return null;
    }
    const stages = ["queued", "note", "sent", "received", "failed"] as const;
    const validStage = (stage: unknown): stage is CollabActivityStage =>
      stages.some((value) => value === stage);
    const entries = result.events
      .filter((entry) => entry && validStage(entry.stage))
      .map(
        (entry): CollabActivityEntry => ({
          stage: entry.stage as CollabActivityStage,
          title: typeof entry.label === "string" ? entry.label : "",
          detail: typeof entry.text === "string" ? entry.text : "",
          sessionKey,
          at: Number(entry.at) || Date.now(),
        }),
      )
      .toReversed();
    const total = Math.max(entries.length, Number(result.totalEvents) || 0);
    activity.page = Math.max(0, Math.min(total - 1, page));
    activity.data = {
      page: activity.page,
      pageSize: ACTIVITY_PAGE_SIZE,
      entries,
      total,
      latestStage: validStage(result.latestStage) ? result.latestStage : "",
    };
  } catch (error) {
    if (isCurrent()) {
      activity.error = error instanceof Error ? error.message : "活动记录加载失败";
    }
  } finally {
    if (isCurrent()) {
      activity.loading = false;
    }
  }
  return isCurrent() ? activity.data : null;
};

export const canGoToPreviousActivityPage = (activity: WebGptActivityState): boolean =>
  (activity.data?.page ?? 0) > 0;

export const canGoToNextActivityPage = (activity: WebGptActivityState): boolean => {
  const data = activity.data;
  return data ? (data.page + 1) * data.pageSize < data.total : false;
};

// ---- Panel UI (toggle button + activity panel) -----------------------------------------------
//
// Exact CSS class names below are the K6-1 bridge contract and must not change:
// `.laolao-web-gpt-collab` (toggle button) and `.laolao-web-gpt-panel` (panel root).
// Styling itself lives in composer-extensions.css, not here.

/** Toggle-button stage, mirrors `CollabActivityStage` for the status-dot `[data-stage]` attribute. */
export type CollabButtonStage = CollabActivityStage | "";

/** Elements composing the toggle button rendered into the composer actions row. */
export interface WebGptToggleButtonElements {
  root: HTMLButtonElement;
}

/** Creates the composer toggle button. Caller is responsible for appending `root` and wiring click/dblclick handlers (single click toggles, double click opens the panel — see the source's `click`/`dblclick` listeners). */
export const createWebGptToggleButton = (env: CollabEnv): WebGptToggleButtonElements => {
  const root = env.dom.createElement("button");
  root.type = "button";
  root.className = "laolao-web-gpt-collab";
  root.setAttribute("aria-label", "单击开启网页 GPT 协作，双击管理");
  root.setAttribute("aria-haspopup", "true");
  root.setAttribute("aria-expanded", "false");
  root.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.2" y="4.2" width="17.6" height="14.6" rx="4.2"/>
      <path d="M7.2 8.1h.01M10.1 8.1h.01M13 8.1h.01M6.8 12.2h6.7M6.8 15.2h4.1"/>
      <path class="laolao-web-gpt-collab__spark" d="M17.2 10.2l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/>
    </svg><span>网页 GPT 协作</span>`;
  return { root };
};

/** Reflects enabled/stage state onto the toggle button, matching the source's `sync()` of the button's `is-active` class and `data-stage` dot. */
export const syncWebGptToggleButton = (
  elements: WebGptToggleButtonElements,
  enabled: boolean,
  stage: CollabButtonStage = "",
): void => {
  elements.root.classList.toggle("is-active", enabled);
  elements.root.setAttribute("aria-expanded", String(enabled));
  if (stage) {
    elements.root.setAttribute("data-stage", stage);
  } else {
    elements.root.removeAttribute("data-stage");
  }
};

/** Elements composing the activity panel, returned so the controller can wire data without re-querying the DOM. */
export interface WebGptPanelElements {
  root: HTMLElement;
  closeButton: HTMLButtonElement;
  statusEl: HTMLElement;
  enableToggle: HTMLButtonElement;
  connectionBody: HTMLElement;
  list: HTMLElement;
  pager: HTMLElement;
  pagerPrev: HTMLButtonElement;
  pagerNext: HTMLButtonElement;
  pagerLabel: HTMLElement;
}

/** Creates the panel DOM tree. Caller appends `root` to the document and wires listeners (close, toggle, pager, connection actions) and calls `renderActivityPage` / `renderConnectionSection` to populate it. */
export const createWebGptPanel = (env: CollabEnv): WebGptPanelElements => {
  const root = env.dom.createElement("aside");
  root.className = "laolao-web-gpt-panel";
  root.setAttribute("aria-label", "网页 GPT 协作记录");
  root.hidden = true;

  const head = env.dom.createElement("header");
  head.className = "laolao-web-gpt-panel__head";

  const title = env.dom.createElement("div");
  title.className = "laolao-web-gpt-panel__title";
  const titleStrong = env.dom.createElement("strong");
  titleStrong.textContent = "网页 GPT";
  const statusEl = env.dom.createElement("span");
  statusEl.className = "laolao-web-gpt-panel__status";
  title.append(titleStrong, statusEl);

  const headActions = env.dom.createElement("div");
  headActions.className = "laolao-web-gpt-panel__head-actions";
  const enableToggle = env.dom.createElement("button");
  enableToggle.type = "button";
  enableToggle.className = "laolao-web-gpt-panel__toggle";
  enableToggle.setAttribute("aria-label", "本会话网页协作");
  enableToggle.setAttribute("role", "switch");
  enableToggle.setAttribute("aria-checked", "false");
  const toggleKnob = env.dom.createElement("i");
  enableToggle.append(toggleKnob);
  const closeButton = env.dom.createElement("button");
  closeButton.type = "button";
  closeButton.className = "laolao-web-gpt-panel__close";
  closeButton.setAttribute("aria-label", "关闭协作记录");
  closeButton.textContent = "×";
  headActions.append(enableToggle, closeButton);
  head.append(title, headActions);

  const connection = env.dom.createElement("details");
  connection.className = "laolao-web-gpt-connection";
  const connectionSummary = env.dom.createElement("summary");
  const connectionSummarySpan = env.dom.createElement("span");
  connectionSummarySpan.textContent = "连接与账号";
  const connectionState = env.dom.createElement("em");
  connectionState.className = "laolao-web-gpt-connection__state";
  connectionState.textContent = "尚未检查";
  connectionSummary.append(connectionSummarySpan, connectionState);
  const connectionBody = env.dom.createElement("div");
  connectionBody.className = "laolao-web-gpt-connection__body";
  const auto = env.dom.createElement("div");
  auto.className = "laolao-web-gpt-connection__auto";
  auto.hidden = true;
  const autoLabel = env.dom.createElement("div");
  const autoTitle = env.dom.createElement("strong");
  autoTitle.textContent = "本项目新会话自动开启";
  const autoHint = env.dom.createElement("span");
  autoHint.textContent = "只继承开关；每个会话的网页对话仍独立";
  autoLabel.append(autoTitle, autoHint);
  const autoButton = env.dom.createElement("button");
  autoButton.type = "button";
  autoButton.disabled = true;
  autoButton.dataset.action = "project-auto";
  autoButton.setAttribute("role", "switch");
  autoButton.setAttribute("aria-label", "本项目新会话自动开启网页 GPT 协作");
  autoButton.setAttribute("aria-checked", "false");
  autoButton.append(env.dom.createElement("i"));
  auto.append(autoLabel, autoButton);
  const fields = env.dom.createElement("dl");
  for (const [key, label, placeholder] of [
    ["workspace", "工作区", "未绑定用户项目"],
    ["connector", "高级连接器（聊天无需）", "尚未配对"],
    ["account", "ChatGPT 账号", "由右侧 ChatGPT 页面显示"],
  ]) {
    const row = env.dom.createElement("div");
    const dt = env.dom.createElement("dt");
    dt.textContent = label;
    const dd = env.dom.createElement("dd");
    dd.dataset.field = key;
    dd.textContent = placeholder;
    row.append(dt, dd);
    fields.append(row);
  }
  const scopeNotice = env.dom.createElement("p");
  scopeNotice.textContent =
    "聊天模式会把当前绑定项目中相关文本文件的正文只读发送给 ChatGPT，并记录实际文件路径；无需连接器配对。图片和视频尚未接入这条聊天路径。";
  const error = env.dom.createElement("p");
  error.className = "laolao-web-gpt-connection__error";
  error.hidden = true;
  const actions = env.dom.createElement("div");
  actions.className = "laolao-web-gpt-connection__actions";
  const refresh = env.dom.createElement("button");
  refresh.type = "button";
  refresh.dataset.action = "refresh";
  refresh.textContent = "检查连接";
  actions.append(refresh);
  connectionBody.append(auto, fields, scopeNotice, actions, error);
  connection.append(connectionSummary, connectionBody);

  const list = env.dom.createElement("main");
  list.className = "laolao-web-gpt-panel__list";

  const pager = env.dom.createElement("nav");
  pager.className = "laolao-web-gpt-panel__pager";
  const pagerPrev = env.dom.createElement("button");
  pagerPrev.type = "button";
  pagerPrev.textContent = "较早";
  pagerPrev.dataset.page = "older";
  const pagerLabel = env.dom.createElement("span");
  const pagerNext = env.dom.createElement("button");
  pagerNext.type = "button";
  pagerNext.textContent = "较新";
  pagerNext.dataset.page = "newer";
  pager.append(pagerPrev, pagerLabel, pagerNext);

  root.append(head, connection, list);

  return {
    root,
    closeButton,
    statusEl,
    enableToggle,
    connectionBody,
    list,
    pager,
    pagerPrev,
    pagerNext,
    pagerLabel,
  };
};

const STAGE_LABELS: Record<CollabActivityStage, string> = {
  queued: "本轮请求已排队",
  note: "提示",
  sent: "发往网页 GPT",
  received: "网页 GPT 返回",
  failed: "协作失败",
};

/** Formats one activity entry's timestamp the way the source's event list did: locale time, no date (entries are always same-session/recent). */
export const formatActivityTime = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** Builds one collapsed `<details class="laolao-web-gpt-event">` row for an activity entry; `open` state and animation are left to the caller. */
export const renderActivityEntry = (env: CollabEnv, entry: CollabActivityEntry): HTMLElement => {
  const details = env.dom.createElement("details");
  details.className = "laolao-web-gpt-event";
  details.dataset.stage = entry.stage;

  const summary = env.dom.createElement("summary");
  const strong = env.dom.createElement("strong");
  strong.textContent = entry.title || STAGE_LABELS[entry.stage];
  const preview = env.dom.createElement("span");
  preview.className = "laolao-web-gpt-event__preview";
  const retired =
    entry.stage === "sent" &&
    /Codex with ChatGPT · workspace(?:-project|-thinking|-learning|-unrestricted)?/i.test(
      entry.detail,
    );
  if (retired) {
    details.dataset.retired = "true";
    strong.textContent = "历史记录";
  }
  let compact = entry.detail.trim();
  if (entry.stage === "sent") {
    compact = /(?:^|\n)GOAL:\s*\n?([\s\S]*?)(?:\n\nINSTRUCTION:|$)/i.exec(compact)?.[1] || compact;
  } else if (entry.stage === "received") {
    compact = compact
      .replace(/^\s*\[C2C\]\s*/i, "")
      .replace(/^(?:STATE|TASK_ID|ITERATION)\s*:[^\n]*\n?/gim, "")
      .replace(/^\s*PLAN\s*:\s*/i, "");
  }
  compact = compact.replace(/\s+/g, " ").trim();
  preview.textContent = retired
    ? "修复前记录，内部工作区连接现已停用"
    : compact.length > 72
      ? `${compact.slice(0, 72).trim()}…`
      : compact || "没有内容摘要";
  const time = env.dom.createElement("time");
  time.textContent = formatActivityTime(entry.at);
  summary.append(strong, preview, time);

  const pre = env.dom.createElement("pre");
  pre.textContent = retired
    ? `【修复前历史记录】现在已经禁止读取碧琪记忆和内部工作区。\n\n${entry.detail}`
    : entry.detail || "没有可显示的文字";

  details.append(summary, pre);
  return details;
};

/** Replaces the panel list body with the given activity page's entries (newest first, matching `activity.get`'s ordering) and updates the pager controls. */
export const renderActivityPage = (
  env: CollabEnv,
  elements: WebGptPanelElements,
  activity: WebGptActivityState,
): void => {
  elements.list.innerHTML = "";
  const data = activity.data;
  const entries = data?.entries ?? [];
  if (!entries.length) {
    const empty = env.dom.createElement("div");
    empty.className = "laolao-web-gpt-panel__empty";
    const strong = env.dom.createElement("strong");
    strong.textContent = activity.error ? "活动记录加载失败" : "还没有协作记录";
    const span = env.dom.createElement("span");
    span.textContent = activity.error || "发送后会在这里显示结果。";
    empty.append(strong, span);
    elements.list.append(empty);
  } else {
    for (const entry of entries) {
      elements.list.append(renderActivityEntry(env, entry));
    }
    elements.list.append(elements.pager);
  }
  const page = data?.page ?? 0;
  const pageSize = data?.pageSize ?? ACTIVITY_PAGE_SIZE;
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  elements.pagerLabel.textContent = `${page + 1} / ${totalPages}`;
  elements.pagerPrev.disabled = !canGoToNextActivityPage(activity);
  elements.pagerNext.disabled = !canGoToPreviousActivityPage(activity);
};

// ---- Controller factory (mount/dispose lifecycle) --------------------------------------------
//
// No MutationObserver, no `window.__` globals, no module-load side effects: the caller
// (the composer-extension host) owns polling/scheduling and passes it in via `deps.schedule`;
// this module only reacts to explicit `mount()` calls and DOM events it attaches itself.

/** Host-provided scheduling hook. Replaces the source's own `requestAnimationFrame` + session poll: the host decides when to re-check the composer DOM and session identity (e.g. on its own render tick), and calls back into `sync()`. */
export interface CollabScheduler {
  /** Registers `callback` to run on the host's own cadence; returns an unsubscribe function. No polling or RAF loop is started here. */
  onTick(callback: () => void): () => void;
}

/** Dependencies for `createWebGptCollab`, composing `CollabEnv` with the DOM root to render the toggle button into and the scheduler hook. */
export interface WebGptCollabDeps {
  env: CollabEnv;
  scheduler: CollabScheduler;
  /** Returns the composer actions row to append the toggle button into, or null if not currently mounted in the DOM. Called on each `sync()`, matching the source's `$(".agent-chat__composer-actions")` re-lookup. */
  composerActions(): HTMLElement | null;
  /** Where to append the panel root (e.g. `document.body`). Called once on `mount()`. */
  panelContainer(): HTMLElement;
}

/** Everything one mounted panel instance holds: PART 1 connection state, activity-log state, and the rendered DOM. Returned so a host can inspect state for tests without reaching into closures. */
export interface WebGptCollabController {
  state: WebGptCollabState;
  activity: WebGptActivityState;
  button: WebGptToggleButtonElements;
  panel: WebGptPanelElements;
  /** Attaches the button/panel to the DOM and wires all listeners. Safe to call once; a second call is a no-op until `dispose()`. */
  mount(): void;
  /** Opens the activity panel and loads its first page. */
  openPanel(): Promise<void>;
  /** Closes the activity panel without unmounting. */
  closePanel(): void;
  /** Removes all DOM nodes this controller created and detaches every listener. Safe to call multiple times. */
  dispose(): void;
}

/** Builds one collaboration panel instance: toggle button, activity panel, and the wiring between them and the PART 1 connection/pairing logic. Nothing runs until `mount()` is called. */
export const createWebGptCollab = (deps: WebGptCollabDeps): WebGptCollabController => {
  const { env, scheduler } = deps;
  const state = createWebGptCollabState();
  const activity = createWebGptActivityState();
  const button = createWebGptToggleButton(env);
  const panel = createWebGptPanel(env);

  let mounted = false;
  let panelOpen = false;
  let lastSessionKey = "";
  let lastWorkspace = "";
  let lastActivityLoad = 0;
  const unsubscribers: Array<() => void> = [];
  const on = <K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
  ): void => {
    target.addEventListener(type, listener);
    unsubscribers.push(() => target.removeEventListener(type, listener));
  };

  const currentStage = (): CollabButtonStage => {
    const entries = activity.data?.entries ?? [];
    return activity.data?.latestStage || entries[0]?.stage || "";
  };

  const syncButton = (): void => {
    syncWebGptToggleButton(button, isCollabEnabled(env), currentStage());
  };

  const renderConnectionStatus = (): void => {
    const connection = state.connection;
    const busy = state.connectionBusy;
    const active = isCollabEnabled(env);
    const stage = currentStage();
    const stageStatus = (
      {
        queued: ["等待发送", "waiting"],
        sent: ["已发送，等待回复", "sending"],
        received: ["已收到回复", "received"],
        failed: ["发送失败", "failed"],
        note: ["协作进行中", "note"],
        "": ["尚未向网页 GPT 发送", "idle"],
      } as const
    )[stage];
    panel.statusEl.textContent = !active ? "已关闭" : activity.error || stageStatus[0];
    panel.statusEl.dataset.tone = !active ? "off" : activity.error ? "failed" : stageStatus[1];
    const workspace = resolveSelectedWorkspace(env).trim();
    const stateEl = panel.root.querySelector<HTMLElement>(".laolao-web-gpt-connection__state");
    if (stateEl) {
      stateEl.textContent = busy
        ? "正在检查…"
        : connection?.error
          ? "连接状态不可用"
          : connection?.projectRequired
            ? "未绑定项目 · 仅网页对话"
            : "聊天模式可只读发送项目文本";
      stateEl.dataset.tone = connection?.error
        ? "failed"
        : connection?.projectRequired
          ? "waiting"
          : "received";
    }
    const field = (name: string, value: string): void => {
      const node = panel.root.querySelector(`[data-field="${name}"]`);
      if (node) {
        node.textContent = value;
      }
    };
    field(
      "workspace",
      connection?.projectRequired
        ? "未绑定用户项目（内部记忆不会共享）"
        : connection?.workspace || workspace || "未绑定用户项目",
    );
    field(
      "connector",
      connection?.projectRequired
        ? "绑定项目后建立只读连接器"
        : connection?.conversation?.connectorName ||
            connection?.diagnostics?.chatgptRepair?.connectorName ||
            connection?.bridge?.connectorName ||
            connection?.started?.connectorName ||
            "尚未配对",
    );
    field("account", connection?.accountIdentity || "由右侧 ChatGPT 页面显示");
    const auto = panel.root.querySelector<HTMLElement>(".laolao-web-gpt-connection__auto");
    if (auto) {
      auto.hidden = !workspace || !resolveSessionKey(env);
      const control = auto.querySelector("button");
      control?.setAttribute("aria-checked", String(isProjectAutoEnabled(env)));
      control?.classList.toggle("is-active", isProjectAutoEnabled(env));
    }
    const refresh = panel.root.querySelector<HTMLButtonElement>('[data-action="refresh"]');
    if (refresh) {
      refresh.disabled = busy || !resolveSessionKey(env);
    }
    const error = panel.root.querySelector<HTMLElement>(".laolao-web-gpt-connection__error");
    if (error) {
      error.hidden = !connection?.error;
      error.textContent = connection?.error || "";
    }
  };

  const refreshActivity = async (page = 0): Promise<void> => {
    lastActivityLoad = Date.now();
    await loadActivityPage(activity, env, page);
    renderActivityPage(env, panel, activity);
    syncButton();
    renderConnectionStatus();
  };

  const sync = (): void => {
    syncButton();
    renderConnectionStatus();
    panel.enableToggle.classList.toggle("is-active", isCollabEnabled(env));
    panel.enableToggle.setAttribute("aria-checked", String(isCollabEnabled(env)));
  };

  /** Mirrors the source's composer-level session-change detection: re-renders when the routed/active session key changes, without any MutationObserver. */
  const syncSession = (): void => {
    const key = resolveSessionKey(env);
    const workspace = resolveSelectedWorkspace(env).trim();
    if (key === lastSessionKey && workspace === lastWorkspace) {
      sync();
      return;
    }
    lastSessionKey = key;
    lastWorkspace = workspace;
    state.connectionRevision += 1;
    state.connection = null;
    state.connectionBusy = false;
    activity.requestRevision += 1;
    activity.data = null;
    activity.page = 0;
    activity.error = "";
    activity.loading = false;
    renderActivityPage(env, panel, activity);
    sync();
    if (panelOpen) {
      void refreshActivity();
      void loadConnection(state, env).then(() => {
        renderConnectionStatus();
      });
    }
  };

  const attachButtonToComposer = (): void => {
    const actions = deps.composerActions();
    if (actions && !actions.contains(button.root)) {
      actions.appendChild(button.root);
    }
  };

  const openPanel = async (): Promise<void> => {
    panelOpen = true;
    panel.root.hidden = false;
    sync();
    await Promise.all([
      refreshActivity(),
      loadConnection(state, env).then(() => {
        renderConnectionStatus();
      }),
    ]);
  };

  const closePanel = (): void => {
    panelOpen = false;
    panel.root.hidden = true;
  };

  const mount = (): void => {
    if (mounted) {
      return;
    }
    mounted = true;
    lastSessionKey = resolveSessionKey(env);
    lastWorkspace = resolveSelectedWorkspace(env).trim();
    attachButtonToComposer();
    deps.panelContainer().appendChild(panel.root);

    let clickTimer: number | null = null;
    on(button.root, "click", () => {
      if (clickTimer !== null) {
        env.timers.clearTimeout(clickTimer);
      }
      clickTimer = env.timers.setTimeout(() => {
        clickTimer = null;
        toggleCollabEnabled(env);
        sync();
      }, 230);
    });
    on(button.root, "dblclick", (event) => {
      event.preventDefault();
      if (clickTimer !== null) {
        env.timers.clearTimeout(clickTimer);
        clickTimer = null;
      }
      void openPanel();
    });
    on(panel.closeButton, "click", closePanel);
    on(panel.enableToggle, "click", () => {
      toggleCollabEnabled(env);
      sync();
    });
    const refresh = panel.root.querySelector<HTMLButtonElement>('[data-action="refresh"]');
    if (refresh) {
      on(refresh, "click", () => {
        const pending = loadConnection(state, env);
        renderConnectionStatus();
        void pending.then(renderConnectionStatus);
      });
    }
    on(panel.pagerPrev, "click", () => {
      if (canGoToNextActivityPage(activity)) {
        void loadActivityPage(activity, env, activity.page + 1).then(() => {
          renderActivityPage(env, panel, activity);
        });
      }
    });
    on(panel.pagerNext, "click", () => {
      if (canGoToPreviousActivityPage(activity)) {
        void loadActivityPage(activity, env, activity.page - 1).then(() => {
          renderActivityPage(env, panel, activity);
        });
      }
    });

    const unsubscribeTick = scheduler.onTick(() => {
      attachButtonToComposer();
      syncSession();
      if (panelOpen && !activity.loading && Date.now() - lastActivityLoad >= 1500) {
        void refreshActivity(activity.page);
      }
    });
    unsubscribers.push(unsubscribeTick);

    sync();
  };

  const dispose = (): void => {
    for (const unsubscribe of unsubscribers.splice(0)) {
      unsubscribe();
    }
    activity.requestRevision += 1;
    state.connectionRevision += 1;
    button.root.remove();
    panel.root.remove();
    mounted = false;
    panelOpen = false;
  };

  return { state, activity, button, panel, mount, openPanel, closePanel, dispose };
};
