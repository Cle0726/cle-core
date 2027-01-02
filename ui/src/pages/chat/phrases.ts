// K6-14 phrases: pure UI-localization engine ported from super-pinkie
// `ui/injections/laolao-phrases.js`. This module contains no DOM access, no
// observers, no window globals and no CSS: native components feed it strings
// and optional scope elements, then render the returned text themselves.
//
// The injection used a whole-page DOM rewriter because it loaded after the
// upstream Control UI; native cle-core code can call these functions at render
// time instead, with the same exact-phrase table and context scoping rules.

import { i18n, type Locale } from "../../i18n/index.ts";
import { localizeToolDetailZh } from "../../lib/cle-signature/tool-detail-zh.ts";

/**
 * Localize a fixed chrome label when the active locale is Chinese, matching the
 * injected rewriter's zh-CN-only surface. English (and all other locales) keep
 * the original upstream string so no existing locale is disturbed.
 */
export function localizedChromeLabel(
  value: string,
  element?: ScopeElement | null,
  locale: Locale = i18n.getLocale(),
): string {
  // The retained Metre shell folds these exact footer aria labels. Localize
  // just this integration surface even when the upstream locale is English.
  const metreFooter =
    (value === "Settings" || value === "Pair mobile device") &&
    Boolean(element?.closest?.('html[data-laolao-mode="metre"] .sidebar-footer-bar'));
  if (locale !== "zh-CN" && locale !== "zh-TW" && !metreFooter) {
    return value;
  }
  return localizedChromeValue(value, element);
}

/**
 * The tool row's detail (`.chat-tool-msg-summary__names`) comes from the English
 * shared display layer: `for "q" (top 3)`, `from …`, `in …`. In Chinese locales
 * rewrite those fixed sentence shapes; Pinkie's step line reads this same text, so
 * it stops mixing 「搜了 2 次网页」 with `for "…"`. Unrecognized text (paths,
 * commands, tool names) and the `output` placeholder keep their original form.
 */
export function localizedToolDetail(value: string): string {
  const locale = i18n.getLocale();
  if (locale !== "zh-CN" && locale !== "zh-TW") {
    return value;
  }
  return localizeToolDetailZh(value) || value;
}

export const FAILURE_SENTINEL = "The agent run failed before producing a reply.";
const FAILURE_NOTICE = "这次模型调用失败，碧琪暂时没能完成回复。";
const WATCHDOG_SENTINEL = "⁣";
const WATCHDOG_CONTROL_PREFIX = "[pinkie-watchdog]";
const TIER_CONTROL_PREFIX = "[pinkie-tier-control]";
const OVERSIZED_HISTORY_PLACEHOLDER = "[chat.history omitted: message too large]";
const RESTART_RECOVERY_NOTICE =
  "[System] Your previous turn was interrupted by a gateway restart while OpenClaw was waiting on tool/model work. Continue from the existing transcript and finish the interrupted response.";
const SESSION_FENCE_RECOVERY =
  /^(?:⚠️\s*)?Agent failed before reply:\s*(?:EmbeddedAttemptSessionTakeoverError:\s*)?session file changed while embedded prompt lock was released:/i;

/** Exact phrases from the injected localization layer. */
export const EXACT_PHRASES: ReadonlyMap<string, string> = new Map<string, string>([
  ["网关仪表盘", "C.le. 本地工作台"],
  ["WebSocket URL", "C.le. 连接地址"],
  ["Gateway 令牌", "C.le. 访问令牌"],
  ["需要认证", "需要连接验证"],
  [
    "Gateway 可以访问，但此浏览器连接前需要匹配的令牌或密码。",
    "C.le. 已启动，这个窗口需要匹配的访问令牌或密码。",
  ],
  ["粘贴来自", "粘贴 C.le. 的访问令牌；需要时可复制"],
  ["如果未配置令牌，请在 Gateway 主机上运行", "还没有访问令牌时，可在本机终端运行"],
  ["更新凭据后再次点击 Connect。", "填好后再次点击“连接”。"],
  ["Loading…", "稍等，碧琪在找派对用品…"],
  ["Loading...", "稍等，碧琪在找派对用品…"],
  ["Loading config schema…", "碧琪正在整理配置小卡片…"],
  ["Loading schema…", "碧琪正在翻找说明小卡…"],
  ["Loading runtime tool catalog…", "碧琪正在清点工具小帮手…"],
  ["Loading microphones…", "碧琪正在听听麦克风有没有打喷嚏…"],
  ["Thinking", "碧琪在转着卷卷鬃毛想呀想…"],
  ["Thinking…", "碧琪在转着卷卷鬃毛想呀想…"],
  ["Thinking...", "碧琪在转着卷卷鬃毛想呀想…"],
  ["Running", "碧琪正在忙活中…"],
  ["Waiting…", "碧琪在门口踮脚等着呢…"],
  ["Waiting...", "碧琪在门口踮脚等着呢…"],
  ["Calling tool", "碧琪正在请工具小帮手出场…"],
  ["Running tool", "工具小帮手正在开工…"],
  ["Tool call", "工具小帮手出场"],
  ["Tool result", "工具小帮手回信"],
  ["Tool input", "碧琪收到的小任务"],
  ["New file", "新建文件"],
  ["Deleted file", "删除文件"],
  ["Whole file written", "写入整个文件"],
  ["Applied to every match", "所有对得上的地方都这样改"],
  ["Tool output", "工具结果"],
  ["Tool error", "这一步碰到一点彩带小状况"],
  ["Tool Access", "工具小帮手通行证"],
  ["Retry", "再试一次"],
  ["Retrying…", "碧琪再试一次，别急别急…"],
  ["Retrying...", "碧琪再试一次，别急别急…"],
  ["Interrupted", "碧琪先把小蹄子收回来啦"],
  ["Stopped", "碧琪已经乖乖停下啦"],
  ["Cancelled", "这件小事先不做啦"],
  ["Aborted", "碧琪先停在这里等你"],
  ["Error rendering content", "这块内容被奶油糊住啦"],
  ["An error occurred:", "哎呀，碧琪碰到一点小意外："],
  [FAILURE_SENTINEL, FAILURE_NOTICE],
  ["No agents found.", "碧琪暂时没找到小伙伴。"],
  ["Nothing waiting today", "今天没有待办派对啦。"],
  ["Delete message", "删除消息"],
  ["New messages", "有新消息"],
  ["Search messages", "搜索消息"],
  ["Search messages...", "搜索消息…"],
  ["No output — tool failed.", "工具运行失败，没有输出。"],
  ["No output — tool completed successfully.", "运行完成，没有输出。"],
  ["Open in the side panel", "在侧栏中打开"],
  ["Open tool details in side panel", "在侧栏中打开工具详情"],
  ["Delete this message?", "删除这条消息吗？"],
  ["Don't ask again", "不再询问"],
  ["Cancel", "取消"],
  ["Delete", "删除"],
  ["Compacted history", "已整理的历史记录"],
  ["Open checkpoints", "打开检查点"],
  ["Open in canvas", "在画布中打开"],
  ["Copy as markdown", "复制为 Markdown"],
  ["Copied", "已复制"],
  ["Copied!", "已复制"],
  ["Copy failed", "复制失败"],
  ["Overview", "概览"],
  ["More", "更多"],
  ["New session", "新会话"],
  ["Settings view", "设置视图"],
  ["Your local chat identity", "你在本机的聊天身份"],
  ["Assistant identity", "助手身份"],
  ["Worktrees", "工作树"],
  ["Gateway 状态：在线", "网关状态：在线"],
  ["Close navigation", "收起导航"],
  ["Open session menu", "打开会话菜单"],
  ["Color mode: System", "配色：跟随系统"],
  ["颜色模式：系统", "配色：跟随系统"],
  ["Color mode: Light", "配色：浅色"],
  ["颜色模式：浅睡", "配色：浅色"],
  ["顏色模式：淺層", "顏色模式：淺色"],
  ["Color mode: Dark", "配色：深色"],
  ["颜色模式：深色", "配色：深色"],
  ["Other models", "其他模型"],
  ["Mm models", "Mm 模型"],
  ["Use default reasoning (Off)", "使用默认思考强度（关闭）"],
  ["Speed", "速度"],
  ["Attached image", "附件图片"],
  ["Chat", "聊天"],
  ["system", "系统"],
  ["unrestricted", "无限制模式"],
  ["Cron", "定时任务"],
  ["Usage", "使用情况"],
  ["Context window", "上下文窗口"],
  ["Latest run tokens", "本轮用量"],
  ["Cost by Type", "分类费用"],
  ["Cache read", "缓存读取"],
  ["Cache write", "缓存写入"],
  ["Provider:", "服务商："],
  ["Model:", "模型："],
  ["Try again", "再试一次"],
  ["Keep waiting", "继续等待"],
  ["Open command palette", "打开命令面板"],
  ["Collapse sidebar", "收起侧边栏"],
  ["Activity", "活动"],
  ["Instances", "实例"],
  ["Sessions", "会话"],
  ["SESSIONS", "会话"],
  ["Cron Jobs", "定时任务"],
  ["Tasks", "任务"],
  ["Agents", "代理"],
  ["Skills", "技能"],
  ["Skill Workshop", "技能工坊"],
  ["Nodes", "节点"],
  ["General", "常规"],
  ["Channels", "频道"],
  ["Debug", "调试"],
  ["Logs", "日志"],
  ["Communications", "通信"],
  ["Appearance", "外观"],
  ["Automation", "自动化"],
  ["Infrastructure", "基础"],
  ["AI & Agents", "AI 代理"],
  ["Dreaming", "梦境"],
  ["Sort sessions", "排序会话"],
  ["All sessions", "全部会话"],
  ["Edit pinned items", "自定义侧边栏"],
  ["Settings", "设置"],
  ["Docs", "文档"],
  ["Pair mobile device", "配对移动设备"],
  ["Gateway status: Online", "网关状态：在线"],
  ["Session filters", "会话筛选"],
  ["Token", "词元"],
  ["direct", "单聊"],
  ["Agent", "智能体"],
  ["Previous", "上一页"],
  ["Mark as unread", "标记为未读"],
  ["Fork", "分叉会话"],
  ["Steer queued message", "立即追加这条消息"],
  ["Remove queued message", "移除待发送消息"],
  ["Waiting for model", "等待模型准备好"],
  ["Waiting for reconnect", "等待重新连接"],
  ["Failed", "发送失败"],
  ["The active run ended before the steer message was accepted.", "这轮刚结束，这轮结束后发送。"],
  ["Steer failed before it reached the run; try again.", "追加没有送达，这轮结束后发送。"],
  ["No scheduled jobs yet.", "还没有定时任务。"],
  [
    "Create one from a plain-language prompt; advanced fields can wait.",
    "用一句话说清要做什么就能建一个，高级选项以后再填。",
  ],
  ["Clear or change filters to see scheduled jobs.", "清除或修改筛选条件，就能看到定时任务。"],
  ["Browser enabled", "启用浏览器"],
  ["Tool profile", "工具档位"],
]);

const STATUS_EXACT_PHRASES = new Set([
  "Thinking",
  "Thinking…",
  "Thinking...",
  "Running",
  "Waiting…",
  "Waiting...",
  "Retry",
  "Retrying…",
  "Retrying...",
  "Interrupted",
  "Stopped",
  "Cancelled",
  "Aborted",
  "Error rendering content",
  "An error occurred:",
]);
const TOOL_EXACT_PHRASES = new Set([
  "Calling tool",
  "Running tool",
  "Tool call",
  "Tool result",
  "Tool input",
  "Tool output",
  "Tool error",
  "Tool Access",
]);
const QUEUE_EXACT_PHRASES = new Set([
  "Steer queued message",
  "Remove queued message",
  "Waiting for model",
  "Waiting for reconnect",
  "Failed",
  "The active run ended before the steer message was accepted.",
  "Steer failed before it reached the run; try again.",
]);

type ScopeElement = {
  matches?(selector: string): boolean;
  closest?(selector: string): ScopeElement | null;
  getAttribute?(name: string): string | null;
};

const matches = (element: ScopeElement | null | undefined, selector: string): boolean =>
  Boolean(element?.matches?.(selector));

const closest = (element: ScopeElement | null | undefined, selector: string): ScopeElement | null =>
  element?.closest?.(selector) ?? null;

const isStatusContext = (element: ScopeElement | null | undefined) =>
  Boolean(
    closest(
      element,
      '[role="status"], [aria-live="polite"], [aria-live="assertive"], .chat-activity-group__summary, .chat-tool-card__status, .pinkie-reasoning-progress__text, .laolao-deep-think-status__retry, #laolao-deep-think-status',
    ),
  );

const isToolContext = (element: ScopeElement | null | undefined) =>
  Boolean(
    closest(
      element,
      ".chat-activity-group, .chat-tool-card, .chat-tool-msg-summary, .chat-group--timeline-tools",
    ),
  );

const isQueueContext = (element: ScopeElement | null | undefined) =>
  Boolean(closest(element, ".chat-queue"));

const isOverviewHint = (element: ScopeElement | null | undefined) =>
  Boolean(closest(element, ".ov-card__hint"));

function exactPhraseAllowed(phrase: string, element: ScopeElement | null | undefined): boolean {
  if (STATUS_EXACT_PHRASES.has(phrase)) {
    return isStatusContext(element);
  }
  if (TOOL_EXACT_PHRASES.has(phrase)) {
    return isToolContext(element);
  }
  if (QUEUE_EXACT_PHRASES.has(phrase)) {
    return isQueueContext(element);
  }
  if (/^(?:颜色|顏色)模式：/.test(phrase)) {
    return Boolean(closest(element, ".theme-mode-toggle"));
  }
  return true;
}

/** Replace standalone brand tokens in user-visible chrome, matching the injection. */
export function scrubBrand(value: string): string {
  return value
    .replace(/(?:编辑|Edit)\s*openclaw\.json[.。]?/gi, "编辑本地高级配置文件。")
    .replace(/\bOPENCLAW_DISCORD_/g, "CLE_DISCORD_")
    .replace(/\bOPENCLAW_STATE_DIR\b/g, "CLE_STATE_DIR")
    .replace(/\bOPENCLAW_HANDSHAKE_TIMEOUT_MS\b/g, "CLE_HANDSHAKE_TIMEOUT_MS")
    .replace(/\bopenclaw mcp /g, "cle mcp ")
    .replace(/\bopenclaw security audit\b/g, "cle security audit")
    .replace(/\bopenclaw-slack-router\b/gi, "cle-slack-router")
    .replace(/\bparty-openclaw\b/gi, "party-cle")
    .replace(/\bsvc:openclaw\b/g, "svc:cle")
    .replace(/\/__openclaw__\/(canvas|a2ui)\b/g, "/__cle__/$1")
    .replace(/(^|[\s("'`])\/openclaw(?=$|[\s)"'`,.;:])/g, "$1/cle")
    .replace(/\bOpenClaw\.(?=\s|$|[)"'`,;:])/g, "C.le.")
    .replace(/\bOpenClaw\b/g, "C.le.");
}

/** Localize a chrome value, honoring the narrow context scopes of the injection. */
export function localizedChromeValue(value: string, element?: ScopeElement | null): string {
  if (
    /^just now$/i.test(value) &&
    closest(element, ".stat-value, .ov-recent__time, .sessions-table td")
  ) {
    return "刚刚";
  }
  if (/^(?:just now|now)$/i.test(value) && closest(element, ".sidebar-recent-session")) {
    return "刚刚";
  }
  if (/^per page$/i.test(value) && closest(element, ".data-table-pagination__size")) {
    return "条/页";
  }
  const mapped = EXACT_PHRASES.get(value);
  if (mapped && exactPhraseAllowed(value, element)) {
    return mapped;
  }
  const duplicateCount = value.match(/^(\d+) consecutive identical messages collapsed$/i);
  if (duplicateCount) {
    return `连续 ${duplicateCount[1]} 条相同消息已折叠`;
  }
  // The line count beside a whole-file write; the step's own label already says it wrote.
  const lineCount = value.match(/^(\d+) written lines$/);
  if (lineCount) {
    return `${lineCount[1]} 行`;
  }
  const linesHidden = value.match(/^(\d+) more lines not shown$/);
  if (linesHidden) {
    return `还有 ${linesHidden[1]} 行没显示`;
  }
  const messageContext = value.match(/^Message context for (.+)$/i);
  if (messageContext) {
    return `消息信息：${messageContext[1]}`;
  }
  const reply =
    closest(element, ".chat-reply-pill__label, .chat-reply-preview__label") &&
    value.match(/^Replying to(?: (.+))?$/i);
  if (reply) {
    return reply[1] === "current message" ? "回复当前消息" : reply[1] ? `回复 ${reply[1]}` : "回复";
  }
  if (value === "% ctx" && closest(element, ".msg-meta__ctx")) {
    return "% 上下文";
  }
  const rowSummary = value.match(/^(\d+)\s*-\s*(\d+)\s+of\s+(\d+)\s+rows?$/i);
  if (rowSummary && closest(element, ".data-table-wrapper")) {
    return `显示第 ${rowSummary[1]}–${rowSummary[2]} 条，共 ${rowSummary[3]} 条`;
  }
  return value;
}

/**
 * Localize a text-node value with leading/trailing whitespace preserved.
 * Context-dependent dynamic phrases live here; the caller decides whether the
 * node is protected message content (code, textarea, chat bubble, etc.).
 */
export function translateTextNode(value: string, element?: ScopeElement | null): string {
  const leading = value.match(/^\s*/)?.[0] ?? "";
  const trailing = value.match(/\s*$/)?.[0] ?? "";
  const core = value.slice(leading.length, value.length - trailing.length);
  const localized = localizedChromeValue(core, element);
  if (localized !== core) {
    return `${leading}${localized}${trailing}`;
  }

  if (closest(element, ".data-table-pagination__info")) {
    if (core === "-") {
      return `${leading}–${trailing}`;
    }
    if (/^of$/i.test(core)) {
      return `${leading}条，共${trailing}`;
    }
    if (/^rows?$/i.test(core)) {
      return `${leading}条${trailing}`;
    }
  }
  const historySummary = core.match(/^Showing last\s+(\d+)\s+messages?\s+\((\d+)\s+hidden\)\.?$/i);
  if (historySummary) {
    return `${leading}显示最近 ${historySummary[1]} 条消息（已隐藏 ${historySummary[2]} 条）${trailing}`;
  }
  if (isOverviewHint(element)) {
    const usageCount = core.match(
      /^([\d,.]+(?:\s?[KMGT])?)\s+tokens?\s*[·•]\s*([\d,.]+(?:\s?[KMGT])?)\s+msgs?$/i,
    );
    if (usageCount) {
      return `${leading}${usageCount[1]} 词元 · ${usageCount[2]} 条消息${trailing}`;
    }
    const activeCount = core.match(/^(\d+)\s+active$/i);
    if (activeCount) {
      return `${leading}${activeCount[1]} 项运行中${trailing}`;
    }
  }
  const queuedTitle = isQueueContext(element) && core.match(/^Queued\s*\((\d+)\)$/);
  if (queuedTitle) {
    return `${leading}待发送（${queuedTitle[1]}）${trailing}`;
  }
  if (isStatusContext(element) && /^.+\s+is responding[.…]*$/i.test(core)) {
    return `${leading}碧琪正鼓着腮帮子认真回话呢…${trailing}`;
  }
  if (isStatusContext(element) && /^.+\s+is thinking[.…]*$/i.test(core)) {
    return `${leading}碧琪转着卷卷鬃毛想呀想…${trailing}`;
  }
  if (isStatusContext(element) && /^.+\s+is working[.…]*$/i.test(core)) {
    return `${leading}碧琪正忙着把这件事办好呢…${trailing}`;
  }
  if (/^(?:Ask|询问|问问)\s*(?:OpenClaw|CLE\s*Kk|C\.le\.)$/i.test(core)) {
    return `${leading}问问碧琪${trailing}`;
  }
  const activity = isStatusContext(element) && core.match(/^Activity:\s*(\d+)\s*tools?$/i);
  if (activity) {
    return `${leading}碧琪请了 ${activity[1]} 位工具小帮手${trailing}`;
  }
  const toolCount = isToolContext(element) && core.match(/^(\d+)\s*(Enabled |Live )?Tools?$/i);
  if (toolCount) {
    return `${leading}${toolCount[1]} 位工具小帮手${trailing}`;
  }
  if (closest(element, ".context-usage__popover")) {
    if (core === "Input") {
      return `${leading}输入${trailing}`;
    }
    if (core === "Output") {
      return `${leading}输出${trailing}`;
    }
  }
  if (
    /\bOpenClaw\b|\bOPENCLAW_(?:DISCORD_|STATE_DIR|HANDSHAKE_TIMEOUT_MS)|\bopenclaw (?:mcp |security audit\b)|(?:编辑|Edit)\s*openclaw\.json|\b(?:openclaw-slack-router|party-openclaw|svc:openclaw)\b|\/__openclaw__\/(?:canvas|a2ui)\b|(?:^|[\s("'`])\/openclaw(?=$|[\s)"'`,.;:])/i.test(
      core,
    )
  ) {
    return `${leading}${scrubBrand(core)}${trailing}`;
  }
  return value;
}

/** Tool-id → Chinese label table including native and Pinkie-registered tools. */
export const TOOL_LABELS: Readonly<Record<string, string>> = {
  read: "读取文件",
  write: "写入文件",
  edit: "编辑文件",
  exec: "执行命令",
  process: "查看进程",
  web_search: "搜索网页",
  web_fetch: "看网页",
  browser: "操作浏览器",
  apply_patch: "应用补丁",
  image: "看图片",
  image_generate: "生成图片",
  cron: "定时任务",
  memory_search: "翻记忆",
  memory_get: "翻记忆",
  sessions_spawn: "开子会话",
  sessions_send: "给子会话发消息",
  pinkie_search: "搜索网页",
  app_browser: "用浏览器看网页",
  plan_update: "更新计划",
  update_plan: "更新计划",
  ask_user: "问你",
  pinkie_mode_ask: "问你",
  code_edit: "修改代码",
  code_search: "查代码",
  code_refs: "查代码引用",
  code_check: "检查代码",
  run_tests: "跑测试",
  computer: "操作电脑",
  computer_flow: "操作电脑",
  workbench_read: "读取项目资料",
  workbench_show: "在工作台打开",
  learning_activity: "学习小练习",
  learning_desk: "记进手账",
  learning_library: "查学习资料",
  learning_material: "看学习资料",
  clekk_memory: "长期记忆",
  pinkie_session_start: "开子会话",
  pinkie_session_message: "给子会话发消息",
  pinkie_session_list: "查看子会话",
  pinkie_session_title: "给会话起名",
  pinkie_model_capability: "设置模型能力",
  web_gpt_activity: "网页 GPT 协作",
  web_gpt: "请网页 GPT 帮忙",
  pinkie_sessions: "整理会话",
  pinkie_models: "看可用模型",
  pinkie_critique: "挑成品的毛病",
  metre_memory: "项目记忆",
};

/** Resolve a tool id to its Chinese label, preserving the injection's normalization. */
export function resolveToolLabel(toolId: string): string | null {
  const key = toolId.toLowerCase();
  return TOOL_LABELS[key] ?? TOOL_LABELS[key.replace(/[\s.-]+/g, "_")] ?? null;
}

/** Localize a single Lit text binding, without deleting sibling marker nodes. */
export function localizeLitLabel(core: string, parent: ScopeElement): string | null {
  if (matches(parent, ".chat-activity-group__label")) {
    if (core === "Activity:") {
      return "工具进度 · ";
    }
    if (/^tools?$/.test(core)) {
      return " 项";
    }
    return core === "s" ? "" : null;
  }
  if (matches(parent, ".chat-tool-msg-summary__label")) {
    if (/^ask[_ ]user$/i.test(core)) {
      return "向你提问";
    }
    return resolveToolLabel(core);
  }
  if (matches(parent, ".chat-queue__title")) {
    if (core === "Queued (") {
      return "待发送（";
    }
    if (core === ")") {
      return "）";
    }
    return null;
  }
  if (matches(parent, ".chat-queue__badge")) {
    switch (core) {
      case "Steered":
        // Acceptance does not guarantee the model has consumed the message.
        return "正在确认追加";
      case "Waiting for model":
        return "等待模型准备好";
      case "Waiting for reconnect":
        return "等待重新连接";
      case "Failed":
        return "发送失败";
      default:
        return null;
    }
  }
  if (closest(parent, ".chat-queue__steer") && core === "Steer") {
    return "立即追加";
  }
  if (closest(parent, ".chat-queue__retry") && core === "Retry") {
    return "重试";
  }
  if (matches(parent, ".chat-sender-name")) {
    if (core === "You" && closest(parent, ".chat-group.user")) {
      return "你";
    }
    if (core === "Activity" && closest(parent, ".chat-group--activity")) {
      return "碧琪的行动小记录";
    }
    if (core === "Tool" && closest(parent, ".chat-group.tool")) {
      return "工具";
    }
  }
  return null;
}

const LEADING_RECOVERY_TIMESTAMP_RE =
  /^(?:\[(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+)?\d{4}-\d{2}-\d{2}[^\]\n]*\]\s*)+/u;

const INTERNAL_RECOVERY_PREFIX_RE =
  /^(?:\[pinkie-(?:watchdog|tier-control|tier|integrity|marathon|session-wake|session-message)\]|(?:\[System\]\s*)?Your previous turn was interrupted by a gateway restart|【接着做】刚才电脑或碧琪重启了|【自动续接保护】|【压缩续工恢复】|【全局交付真实性门禁】|【档位控制器】|【计划续跑】|Pre-compaction memory flush\b|Before accepting the previous final answer, apply this revision request|Read HEARTBEAT\.md if it exists)/iu;

/** True for internal system turns that the injection hides from chat. */
export function isInternalRecoveryTurn(raw: string | null | undefined): boolean {
  const value = raw ?? "";
  const trimmed = value.trim().replace(LEADING_RECOVERY_TIMESTAMP_RE, "").trimStart();
  return (
    value === WATCHDOG_SENTINEL ||
    value === RESTART_RECOVERY_NOTICE ||
    value === OVERSIZED_HISTORY_PLACEHOLDER ||
    value.startsWith(WATCHDOG_CONTROL_PREFIX) ||
    value.startsWith(TIER_CONTROL_PREFIX) ||
    INTERNAL_RECOVERY_PREFIX_RE.test(trimmed) ||
    SESSION_FENCE_RECOVERY.test(value)
  );
}
