/* chat-usage.ts -- standalone TS port of laolao-chat-usage.js.
 * Per-reply usage line + session total in the context panel, for all modes except Metre (Metre has its own).
 *
 * Pure functions (usageLine / sessionTotals / sessionTotalLine) have zero side effects and are unit
 * tested directly. DOM wiring lives behind `initChatUsage`, which must be called explicitly by a
 * caller -- importing this module never touches the DOM or any global by itself. Reuses the host
 * app's existing polling helper for re-paint instead of adding a new observer. */

import { matchHistoryItem } from "../../pages/chat/message-actions-helpers.ts";

export interface ChatUsage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface ChatUsageMessage {
  role?: string;
  usage?: ChatUsage;
  id?: string;
  messageId?: string;
  timestamp?: number;
}

export interface SessionTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  rate: number | null;
}

interface TokenFormat {
  tokens: (n: number | null | undefined) => string | null;
  percent: (ratio: number | null | undefined) => string | null;
}

const trimZero = (s: string): string => s.replace(/\.0$/, "");

function localTokens(n: number | null | undefined): string | null {
  if (n === null || n === undefined) {
    return null;
  }
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) {
    return null;
  }
  if (v >= 1e6) {
    return trimZero((v / 1e6).toFixed(1)) + "M";
  }
  if (v >= 1e3) {
    return trimZero((v / 1e3).toFixed(1)) + "k";
  }
  return String(Math.round(v));
}

function localPercent(ratio: number | null | undefined): string | null {
  if (ratio === null || ratio === undefined) {
    return null;
  }
  const v = Number(ratio);
  if (!Number.isFinite(v)) {
    return null;
  }
  return Math.round(v * 100) + "%";
}

interface PinkieDomWatch {
  poll?: (fn: () => void, intervalMs: number) => void;
  watch?: (selector: string, fn: () => void) => void;
}

export interface ChatUsageApi {
  usageLine: typeof usageLine;
  sessionTotals: typeof sessionTotals;
  sessionTotalLine: typeof sessionTotalLine;
  paint: () => void;
  openUsagePage: () => void;
}

interface PinkieGlobal {
  tokenFormat?: TokenFormat;
  domWatch?: PinkieDomWatch;
  chatUsage?: ChatUsageApi;
}

interface ChatUsageWindow {
  Pinkie?: PinkieGlobal;
}

function readPinkie(): PinkieGlobal | null {
  if (typeof window === "undefined") {
    return null;
  }
  return (window as unknown as ChatUsageWindow).Pinkie || null;
}

function getFormat(): TokenFormat {
  const pinkie = readPinkie();
  return (pinkie && pinkie.tokenFormat) || { tokens: localTokens, percent: localPercent };
}

function has(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

// 一条回复的 usage 行：有缺省字段就跳过，不补 0、不显示「—」。缓存读有总输入时才算命中率。
export function usageLine(usage: ChatUsage | null | undefined): string | null {
  if (!usage || typeof usage !== "object") {
    return null;
  }
  const fmt = getFormat();
  const input = has(usage.input) ? usage.input : null;
  const output = has(usage.output) ? usage.output : null;
  const cacheRead = has(usage.cacheRead) ? usage.cacheRead : null;
  const cacheWrite = has(usage.cacheWrite) ? usage.cacheWrite : null;
  const totalInput =
    input !== null && cacheRead !== null && cacheWrite !== null
      ? input + cacheRead + cacheWrite
      : null;
  const parts: string[] = [];
  if (input !== null) {
    parts.push(`输入 ${fmt.tokens(input)}`);
  }
  if (output !== null) {
    parts.push(`输出 ${fmt.tokens(output)}`);
  }
  if (cacheRead !== null) {
    const rate = totalInput !== null && totalInput > 0 ? fmt.percent(cacheRead / totalInput) : null;
    parts.push(`缓存读 ${fmt.tokens(cacheRead)}` + (rate ? ` (${rate})` : ""));
  }
  if (cacheWrite !== null) {
    parts.push(`缓存写 ${fmt.tokens(cacheWrite)}`);
  }
  return parts.length ? parts.join(" · ") : null;
}

type TotalsKey = "input" | "output" | "cacheRead" | "cacheWrite";
const TOTALS_KEYS: readonly TotalsKey[] = ["input", "output", "cacheRead", "cacheWrite"];

// 本会话合计：只累加 assistant 角色消息自带的 usage。命中率只在真的见过缓存字段时才算，从没见过就是 null，不是 0%。
export function sessionTotals(
  messages: readonly ChatUsageMessage[] | null | undefined,
): SessionTotals | null {
  if (!Array.isArray(messages)) {
    return null;
  }
  const totals: Record<TotalsKey, number> = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let seen = false;
  let cacheSeen = false;
  for (const msg of messages) {
    if (!msg || msg.role !== "assistant" || !msg.usage || typeof msg.usage !== "object") {
      continue;
    }
    for (const key of TOTALS_KEYS) {
      const v = msg.usage[key];
      if (has(v)) {
        totals[key] += v;
        seen = true;
        if (key === "cacheRead" || key === "cacheWrite") {
          cacheSeen = true;
        }
      }
    }
  }
  if (!seen) {
    return null;
  }
  const denom = totals.input + totals.cacheRead + totals.cacheWrite;
  const rate = cacheSeen && denom > 0 ? totals.cacheRead / denom : null;
  return { ...totals, rate };
}

export function sessionTotalLine(
  messages: readonly ChatUsageMessage[] | null | undefined,
): string | null {
  const totals = sessionTotals(messages);
  if (!totals) {
    return null;
  }
  const fmt = getFormat();
  const parts = [`输入 ${fmt.tokens(totals.input)}`, `输出 ${fmt.tokens(totals.output)}`];
  if (totals.rate !== null) {
    parts.push(`缓存命中 ${fmt.percent(totals.rate)}`);
  }
  return "本会话 " + parts.join(" · ");
}

// ---------- DOM：以下仅在浏览器里跑，且只在 initChatUsage() 被显式调用之后才会生效 ----------

interface ChatPaneState {
  chatMessages?: unknown;
}

interface ChatPaneElement extends Element {
  active?: boolean;
  state?: ChatPaneState;
}

interface ContextViewerElement extends HTMLElement {
  open?: boolean;
  __lcvPanel?: Element | null;
}

interface AppShellNavigable {
  navigate?: (route: string) => void;
}

interface AppShellElement extends Element {
  context?: AppShellNavigable;
  navigate?: (route: string) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined && text !== null) {
    node.textContent = text;
  }
  return node;
}

function activePane(): ChatPaneElement | null {
  const panes = Array.from(
    document.querySelectorAll("openclaw-chat-pane"),
  ) as unknown as ChatPaneElement[];
  const active = panes.find((p) => p.active === true);
  return active || panes[0] || null;
}

function isMetre(): boolean {
  return document.documentElement.getAttribute("data-laolao-mode") === "metre";
}

const CONTROLS = "aside.sidebar .laolao-session-controls";

// 本会话合计那一行，点它跳 /usage（原生路由优先，老版本退回 history + popstate）。
export function openUsagePage(): void {
  const shell = document.querySelector("openclaw-app-shell") as AppShellElement | null;
  if (typeof shell?.navigate === "function") {
    shell.navigate("usage");
    return;
  }
  const context = shell?.context;
  if (typeof context?.navigate === "function") {
    context.navigate("usage");
    return;
  }
  window.history.pushState({}, "", "/usage");
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function usageIcon(): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const makeSvgElement = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string>,
  ): SVGElementTagNameMap[K] => {
    const node = document.createElementNS(NS, tag) as SVGElementTagNameMap[K];
    for (const [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, value);
    }
    return node;
  };
  const svg = makeSvgElement("svg", {
    class: "pinkie-ic",
    "data-pinkie-ic": "usage",
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
  });
  svg.append(
    makeSvgElement("path", {
      d: "M4 19.5h16M6.5 16.5v-4M10.2 16.5v-8M13.8 16.5v-5.5M17.5 16.5v-11",
    }),
  );
  return svg;
}

// 侧栏「用量」入口：Metre 已有自己那颗，这里不碰、不重复。
function ensureSidebarEntry(): void {
  if (isMetre()) {
    return;
  }
  const controls = document.querySelector(CONTROLS);
  if (!controls) {
    return;
  }
  if (controls.querySelector(".pk-chat-usage-nav")) {
    return;
  }
  const btn = el("button", "pinkie-sidebar-entry pinkie-sidebar-entry--usage pk-chat-usage-nav");
  btn.type = "button";
  btn.setAttribute("aria-label", "打开用量页：按天、按模型看令牌和估算花费");
  btn.append(usageIcon(), el("span", "", "用量"));
  btn.addEventListener("click", openUsagePage);
  controls.append(btn);
}

function findMessageForBubble(
  bubble: HTMLElement,
  history: readonly ChatUsageMessage[],
): ChatUsageMessage | undefined {
  const id = String(bubble.dataset.messageId || "");
  const matched = matchHistoryItem(id, history);
  if (matched) {
    return matched as ChatUsageMessage;
  }
  // The legacy renderer also emitted a suffixed direct id; accept only an
  // unambiguous match so two historical messages cannot share a usage line.
  const matches = history.filter((message) => {
    const directId = message?.id || message?.messageId;
    return directId && id.startsWith(`msg:${directId}:`);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

// 每条助手回复底下一行：和 chat-group-footer__meta 里的时间戳同一排。
function paintReplies(pane: ChatPaneElement, history: unknown): void {
  if (!Array.isArray(history)) {
    pane.querySelectorAll(".pk-chat-usage-line").forEach((node) => node.remove());
    return;
  }
  const messages = history as ChatUsageMessage[];
  const thread = pane.querySelector(".chat-thread-inner") || pane;
  for (const group of thread.querySelectorAll(".chat-group.assistant")) {
    if (
      group.closest(".pinkie-session-cards") ||
      group.classList.contains("chat-group--timeline-step")
    ) {
      continue;
    }
    const meta = group.querySelector(".chat-group-footer__meta, .chat-group-footer");
    if (!meta) {
      continue;
    }
    const bubbles = Array.from(
      group.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]"),
    );
    let usage: ChatUsage | undefined;
    for (const bubble of bubbles) {
      const item = findMessageForBubble(bubble, messages);
      if (item?.role === "assistant" && item.usage) {
        usage = item.usage;
      }
    }
    const line = usageLine(usage ?? null);
    let node = meta.querySelector(":scope > .pk-chat-usage-line");
    if (!line) {
      if (node) {
        node.remove();
      }
      continue;
    }
    if (!node) {
      node = el("span", "pk-chat-usage-line");
      meta.append(node);
    }
    if (node.textContent !== line) {
      node.textContent = line;
    }
  }
}

// 本会话合计放在右边圆环点开的「上下文」面板里：单独占一行会把输入框顶高，
// 而项目模式的按钮行本来就排满了。
function paintTotal(pane: ChatPaneElement, history: unknown): void {
  const viewer = pane.querySelector<ContextViewerElement>(
    ".agent-chat__composer-meta .laolao-context-viewer",
  );
  // 面板展开时会被挪到 body 上，所以要靠圆环自己记着的引用去找。
  const panel =
    viewer?.["__lcvPanel"] ?? viewer?.querySelector(".laolao-context-viewer__popover") ?? null;
  // The document can hold two chat panes. Keep the active pane's existing
  // chip in place (focus/selection), and never paint its totals into a sibling.
  for (const chip of document.querySelectorAll(".pk-chat-usage-total")) {
    if (chip.parentElement !== panel) {
      chip.remove();
    }
  }
  let chip = panel?.querySelector<HTMLButtonElement>(":scope > .pk-chat-usage-total") ?? null;
  const line = sessionTotalLine(Array.isArray(history) ? (history as ChatUsageMessage[]) : null);
  if (!viewer || !panel || !line) {
    chip?.remove();
    return;
  }
  if (!chip) {
    chip = el("button", "pk-chat-usage-total");
    chip.type = "button";
    chip.addEventListener("click", () => {
      viewer.open = false;
      openUsagePage();
    });
    panel.insertBefore(chip, panel.querySelector(":scope > .lcv-actions"));
  }
  if (chip.textContent !== line) {
    chip.textContent = line;
  }
  const label = `${line}，点开用量页看明细`;
  if (chip.getAttribute("aria-label") !== label) {
    chip.setAttribute("aria-label", label);
  }
}

export function paint(): void {
  if (isMetre()) {
    document
      .querySelectorAll(".pk-chat-usage-nav, .pk-chat-usage-total, .pk-chat-usage-line")
      .forEach((node) => node.remove());
    return;
  }
  ensureSidebarEntry();
  const pane = activePane();
  if (!pane) {
    document.querySelectorAll(".pk-chat-usage-total").forEach((node) => node.remove());
    return;
  }
  const history = pane.state?.chatMessages;
  paintReplies(pane, history);
  paintTotal(pane, history);
}

interface GatewayEventDetail {
  event?: string;
  payload?: { state?: string };
}

// 显式初始化入口：绑定事件、复用宿主已有的轮询/候补重画钩子重新挂载「用量」入口，并挂一次 window.Pinkie.chatUsage。
// 不新增变化观察器：有现成的轮询钩子就用它，没有就只靠事件触发重画。
export function initChatUsage(): ChatUsageApi | null {
  if (typeof window === "undefined") {
    return null;
  }
  const globalWindow = window as unknown as ChatUsageWindow;
  const ns: PinkieGlobal = globalWindow.Pinkie || (globalWindow.Pinkie = {});
  if (ns.chatUsage) {
    return ns.chatUsage;
  }

  const domWatch = ns.domWatch;
  if (domWatch?.poll) {
    domWatch.poll(paint, 1200);
  }
  if (domWatch?.watch) {
    domWatch.watch(CONTROLS, ensureSidebarEntry);
  }

  window.addEventListener("pinkie:session-selected", paint);
  window.addEventListener("laolao:modechange", paint);
  window.addEventListener("pinkie:gateway-event", (event) => {
    const detail = (event as CustomEvent<GatewayEventDetail>).detail || {};
    if (detail.event === "chat" && detail.payload?.state === "final") {
      setTimeout(paint, 300);
    }
  });
  paint();

  const api: ChatUsageApi = Object.freeze({
    usageLine,
    sessionTotals,
    sessionTotalLine,
    paint,
    openUsagePage,
  });
  ns.chatUsage = api;
  return api;
}
