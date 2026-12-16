/**
 * Metre 后台会话做完时的提醒：Metre 侧栏完成标记 + 系统通知；点通知回到那个会话。
 * 由 /Users/Admin/pinkie-mac/tmp-src/metre-notify.js 迁移而来：显式依赖注入，零全局，
 * 模块加载零副作用（不在 import 时挂监听器）。只在 Metre 模式下起作用。
 *
 * main 上已有的，这里不重做：
 *   - laolao-run-notify.js：做完提醒（标题前缀 / 任务栏 / 系统通知，设置里的开关）。但它的会话正则
 *     只认五个碧琪模式，没有 metre，Metre 会话做完什么都不提醒。
 *   - laolao-metre-list.js：Metre 侧栏把后台的 unread 画成会话名加粗；打开会话时原生 markSessionRead 和
 *     laolao-session-list.js 的 readCurrent 会把 unread 清掉；laolao-metre-workspace.js 的「未读」筛选也认它。
 */

export type MetreNotifyOutcome = "done" | "error";

/** `plan()` 的返回结构：这一轮做完后要做的四件事。 */
export interface MetreNotifyPlan {
  list: "unread" | null;
  title: string | null;
  attention: boolean;
  system: boolean;
}

/** 当前位置；与 `deps.win.location` 分开注入，便于单测里单独覆盖 href。 */
export interface MetreNotifyLocation {
  href: string;
}

/** WKWebView 消息桥：系统通知与窗口「吸引注意力」两个通道。 */
export interface MetreNotifyWebkitBridge {
  messageHandlers?: {
    pinkieNotify?: { postMessage: (message: unknown) => void };
    laolaoWindowControl?: { postMessage: (message: unknown) => void };
  };
}

/** pywebview 桌面桥：同上两个通道。 */
export interface MetreNotifyPywebviewBridge {
  api?: {
    notify?: (message: unknown) => unknown;
    request_attention?: (kind: string) => unknown;
  };
}

/** 两条桌面桥各自可选；任一缺失或抛异常都必须静默，不能影响其它逻辑。 */
export interface MetreNotifyDesktop {
  webkit?: MetreNotifyWebkitBridge;
  pywebview?: MetreNotifyPywebviewBridge;
}

/** `window.__pinkieRunNotify`：main 上已有的做完提醒单例，`settle()` 优先把决策转发给它。 */
export interface MetreNotifyRunNotify {
  decide?: (input: {
    outcome: MetreNotifyOutcome;
    isVisible: boolean;
    isCurrent: boolean;
    durationMs: number;
    prefs?: unknown;
    notify?: unknown;
  }) => MetreNotifyPlan;
  prefs?: unknown;
  notify?: unknown;
}

export interface MetreNotifyDeps {
  doc: Document;
  win: Window;
  location?: MetreNotifyLocation;
  gwRequest?: (method: string, params?: unknown) => Promise<unknown>;
  runNotify?: unknown;
  desktop?: MetreNotifyDesktop;
  createEvent?: (type: string, detail?: unknown) => Event;
  now?: () => number;
}

export interface MetreNotifyApi {
  start: (key: string, runId: string) => void;
  settle: (
    key: string,
    runId: string,
    outcome: MetreNotifyOutcome,
    text?: string,
    carriedStart?: number,
  ) => MetreNotifyPlan | null;
  plan: (
    outcome: MetreNotifyOutcome,
    isVisible: boolean,
    isCurrent: boolean,
    durationMs: number,
  ) => MetreNotifyPlan;
  markUnread: (key: string) => void;
  setTitle: (prefix: string) => void;
  clearTitle: () => void;
  attention: (kind: string) => void;
  openSession: (key: string) => void;
  systemNotify: (key: string, body: string) => void;
  attach: () => void;
  detach: () => void;
}

export const LONG_RUN_MS = 60_000;
export const PREFIX: Record<string, string> = { done: "✓ ", error: "! " };
export const BODY: Record<string, string> = {
  done: "Metre 这一轮做完了",
  error: "Metre 这一轮没做完，回来看看",
};

const METRE_KEY = /^agent:metre:/;

/**
 * 纯函数：这一轮做完后要做什么。不依赖任何 DOM / 全局，可直接单测。
 * 三个分支各自的四个字段与源逐字一致。
 */
export function plan(
  outcome: MetreNotifyOutcome,
  isVisible: boolean,
  isCurrent: boolean,
  durationMs: number,
): MetreNotifyPlan {
  if (isVisible && isCurrent) {
    return { list: null, title: null, attention: false, system: false };
  }
  if (isVisible) {
    return { list: "unread", title: null, attention: false, system: false };
  }
  return {
    list: "unread",
    title: PREFIX[outcome] || PREFIX.done,
    attention: true,
    system: durationMs >= LONG_RUN_MS,
  };
}

/** `firstSentence()` 之外，`settle()` 的 `text` 入参共享的消息形状：content 可能是字符串或分片数组。 */
export interface MetreNotifyMessageLike {
  content?: string | Array<{ text?: unknown } | null | undefined> | null;
}

function truncateNotificationText(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  // Reserve the ellipsis without leaving half a UTF-16 pair at the cut.
  const end = limit - 1;
  const splitsPair = (text.codePointAt(end - 1) ?? 0) > 0xffff;
  return text.slice(0, splitsPair ? end - 1 : end) + "…";
}

/** 纯函数：剥 markdown 字符、折叠空白、取第一句，超长截断。不依赖 DOM / 全局，可直接单测。 */
export function firstSentence(text: string | null | undefined): string {
  const clean = String(text || "")
    .replace(/[`*_#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const match = /^(.+?[。！？!?](?=\s|[^。！？!?]|$))/.exec(clean);
  const sentence = (match ? match[1] : clean).trim();
  return truncateNotificationText(sentence, 60);
}

/** 纯函数：从消息对象取出纯文本；content 是字符串直返，是数组则拼接各分片的 text。 */
export function textOf(message: MetreNotifyMessageLike | null | undefined): string {
  const content = message?.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
  }
  return "";
}

/** 当前正在看的会话 key：先问 chat-pane 的内部状态，再退回 URL 的 `session` 查询参数。 */
export function currentKeyOf(deps: MetreNotifyDeps): string {
  const pane = deps.doc.querySelector("openclaw-chat-pane") as
    | (Element & { state?: { sessionKey?: unknown } })
    | null;
  const key = pane?.state?.sessionKey;
  if (key) {
    return String(key);
  }
  try {
    const href = deps.location?.href ?? deps.win.location?.href ?? "";
    return new URL(href).searchParams.get("session") || "";
  } catch {
    return "";
  }
}

/** 侧栏里某个会话行展示的名字；找不到行或没有文字时回落到 "Metre"，超长截断。 */
export function sessionNameOf(deps: MetreNotifyDeps, key: string): string {
  const rows = Array.from(deps.doc.querySelectorAll("[data-session-key]")) as HTMLElement[];
  const row = rows.find((node) => node.dataset?.sessionKey === key);
  const text = String(
    row?.querySelector(".sidebar-recent-session__name")?.textContent || "",
  ).trim();
  const truncated = truncateNotificationText(text, 30);
  return truncated || "Metre";
}

/** `attach()` 内部解析 `pinkie:gateway-event` detail 时用的最小形状，不对外导出。 */
interface MetreNotifyGatewayPayload {
  sessionKey?: unknown;
  data?: unknown;
  runId?: unknown;
  stream?: unknown;
  state?: unknown;
  message?: unknown;
}

interface MetreNotifyGatewayDetail {
  event?: string;
  payload?: MetreNotifyGatewayPayload;
}

/** `attach()` 内部解析 `pinkie:run-recovered` detail 时用的最小形状，不对外导出。 */
interface MetreNotifyRunRecoveredDetail {
  sessionKey?: unknown;
  runId?: string;
  outcome?: MetreNotifyOutcome;
  text?: string;
  startedAt?: number;
}

/**
 * 工厂：Metre 后台会话做完时的提醒——侧栏完成标记 + 系统通知；点通知回到那个会话。
 * 零全局：所有依赖显式走 `deps` 注入；每个工厂实例的内部状态互相独立。
 */
export function createMetreNotify(deps: MetreNotifyDeps): MetreNotifyApi {
  const runs = new Map<string, { runId: string; startedAt: number }>();
  const told = new Set<string>();
  const pendingEnd = new Map<string, number>();
  let titled = "";

  const now = (): number => deps.now?.() ?? Date.now();

  function isMetre(): boolean {
    return deps.doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  }

  function start(key: string, runId: string): void {
    const run = runs.get(key);
    if (!run || (runId && run.runId && run.runId !== runId)) {
      runs.set(key, { runId: runId || "", startedAt: now() });
    } else if (runId && !run.runId) {
      run.runId = runId;
    }
  }

  function settle(
    key: string,
    runId: string,
    outcome: MetreNotifyOutcome,
    text = "",
    carriedStart = 0,
  ): MetreNotifyPlan | null {
    const run = runs.get(key);
    const token = key + "|" + (runId || run?.runId || "");
    runs.delete(key);
    if (told.has(token) || !isMetre()) {
      return null;
    }
    const visible = !deps.doc.hidden;
    const current = key === currentKeyOf(deps);
    if (visible && current) {
      return null;
    }
    told.add(token);
    if (told.size > 200) {
      told.delete(told.values().next().value as string);
    }
    const startedAt = run?.startedAt || Number(carriedStart) || 0;
    const durationMs = startedAt ? Math.max(0, now() - startedAt) : 0;
    const rn = deps.runNotify as MetreNotifyRunNotify | undefined;
    const p =
      typeof rn?.decide === "function"
        ? rn.decide({
            outcome,
            isVisible: visible,
            isCurrent: current,
            durationMs,
            prefs: rn.prefs,
            notify: rn.notify,
          })
        : plan(outcome, visible, current, durationMs);
    if (p.list) {
      markUnread(key);
    }
    if (p.title) {
      setTitle(PREFIX[outcome] || PREFIX.done);
    }
    if (p.attention) {
      attention(outcome);
    }
    if (p.system) {
      systemNotify(key, outcome === "error" ? BODY.error : firstSentence(text) || BODY.done);
    }
    return p;
  }

  function markUnread(key: string): void {
    const rpc = deps.gwRequest;
    if (typeof rpc !== "function") {
      return;
    }
    Promise.resolve()
      .then(() => rpc("sessions.patch", { key, agentId: "metre", unread: true }))
      .then(
        () => {
          const event =
            deps.createEvent?.("laolao:sessions-changed") ??
            new CustomEvent("laolao:sessions-changed");
          deps.win.dispatchEvent(event);
        },
        () => {},
      );
  }

  function setTitle(prefix: string): void {
    const base = String(deps.doc.title || "").replace(/^[✓!?]\s*/, "");
    deps.doc.title = prefix + base;
    titled = prefix;
  }

  function clearTitle(): void {
    const cur = String(deps.doc.title || "");
    const mark = titled.trim();
    if (mark && cur.startsWith(mark)) {
      deps.doc.title = cur.slice(mark.length).trimStart();
    }
    titled = "";
  }

  function attention(kind: string): void {
    try {
      deps.desktop?.webkit?.messageHandlers?.laolaoWindowControl?.postMessage({
        action: "attention",
        kind,
      });
    } catch {}
    try {
      deps.desktop?.pywebview?.api?.request_attention?.(kind);
    } catch {}
  }

  function openSession(key: string): void {
    try {
      deps.win.focus?.();
    } catch {}
    deps.win.dispatchEvent(
      new CustomEvent("pinkie:open-session-in-mode", { detail: { sessionKey: key } }),
    );
  }

  function systemNotify(key: string, body: string): void {
    const title = sessionNameOf(deps, key);
    const webkitHandler = deps.desktop?.webkit?.messageHandlers?.pinkieNotify;
    const pywebviewApi = deps.desktop?.pywebview?.api;
    const native =
      webkitHandler ??
      (typeof pywebviewApi?.notify === "function"
        ? { postMessage: (m: unknown) => pywebviewApi.notify?.(m) }
        : null);
    if (native) {
      try {
        // eslint-disable-next-line unicorn/require-post-message-target-origin -- webkit/pywebview host bridge takes a single payload
        native.postMessage({ title, body, sessionKey: key });
      } catch {}
      return;
    }
    const Web = (deps.win as Window & { Notification?: typeof Notification }).Notification;
    if (typeof Web !== "function" || Web.permission !== "granted") {
      return;
    }
    try {
      const note = new Web(title, { body, tag: "pinkie-metre-done-" + key });
      note.addEventListener("click", () => {
        openSession(key);
        try {
          note.close?.();
        } catch {}
      });
    } catch {}
  }

  let onGatewayEvent: ((event: Event) => void) | null = null;
  let onRunRecovered: ((event: Event) => void) | null = null;
  let onVisibilityChange: (() => void) | null = null;

  function attach(): void {
    if (onGatewayEvent) {
      return;
    }
    onGatewayEvent = (event: Event) => {
      const detail = (event as CustomEvent<MetreNotifyGatewayDetail>).detail || {};
      const { event: name, payload } = detail;
      const key = String(payload?.sessionKey || "");
      if (!METRE_KEY.test(key) || /:subagent:/.test(key)) {
        return;
      }
      const data =
        (payload?.data as { phase?: string; aborted?: boolean; stopReason?: string }) || {};
      const runId = String(payload?.runId || "");
      if (name === "agent" || name === "session.tool") {
        if (payload?.stream === "lifecycle") {
          if (data.phase === "start") {
            start(key, runId);
          } else if (data.phase === "error") {
            settle(key, runId, "error");
          } else if (data.phase === "end") {
            deps.win.clearTimeout(pendingEnd.get(key));
            const aborted =
              data.aborted === true || /abort|error/i.test(String(data.stopReason || ""));
            pendingEnd.set(
              key,
              deps.win.setTimeout(() => {
                pendingEnd.delete(key);
                if (runs.has(key)) {
                  settle(key, runId, aborted ? "error" : "done");
                }
              }, 2500),
            );
          }
        } else if (
          !runs.has(key) &&
          ["thinking", "assistant", "tool"].includes(String(payload?.stream))
        ) {
          start(key, runId);
        }
        return;
      }
      if (name === "chat" && ["final", "error", "aborted"].includes(String(payload?.state))) {
        deps.win.clearTimeout(pendingEnd.get(key));
        pendingEnd.delete(key);
        settle(
          key,
          runId,
          payload?.state === "final" ? "done" : "error",
          payload?.state === "final" ? textOf(payload?.message as MetreNotifyMessageLike) : "",
        );
      }
    };
    onRunRecovered = (event: Event) => {
      const detail = (event as CustomEvent<MetreNotifyRunRecoveredDetail>).detail || {};
      const { sessionKey, runId, outcome, text, startedAt } = detail;
      if (!METRE_KEY.test(String(sessionKey || ""))) {
        return;
      }
      settle(
        String(sessionKey),
        runId || "",
        outcome === "error" ? "error" : "done",
        text || "",
        startedAt,
      );
    };
    onVisibilityChange = () => {
      if (!deps.doc.hidden) {
        clearTitle();
      }
    };
    deps.win.addEventListener("pinkie:gateway-event", onGatewayEvent);
    deps.win.addEventListener("pinkie:run-recovered", onRunRecovered);
    deps.doc.addEventListener("visibilitychange", onVisibilityChange);
  }

  function detach(): void {
    if (onGatewayEvent) {
      deps.win.removeEventListener("pinkie:gateway-event", onGatewayEvent);
    }
    if (onRunRecovered) {
      deps.win.removeEventListener("pinkie:run-recovered", onRunRecovered);
    }
    if (onVisibilityChange) {
      deps.doc.removeEventListener("visibilitychange", onVisibilityChange);
    }
    onGatewayEvent = null;
    onRunRecovered = null;
    onVisibilityChange = null;
    for (const id of pendingEnd.values()) {
      deps.win.clearTimeout(id);
    }
    pendingEnd.clear();
    clearTitle();
  }

  return {
    start,
    settle,
    plan,
    markUnread,
    setTitle,
    clearTitle,
    attention,
    openSession,
    systemNotify,
    attach,
    detach,
  };
}
