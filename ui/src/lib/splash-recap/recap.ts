/**
 * 月度回顾（从 laolao-recap.js 移植到 C.le. 内核仓库）。
 *
 * 每月 1–7 日在首页「继续之前的工作」上面放一张回顾卡，说上个月：
 * 聊了多少、常用的模式、项目模式里忙过哪几件、学习书桌的分钟 / 作答 / 错题 / 复习 / 生词 / 连续天数。
 * 设置弹层里有一张「月度回顾」卡片：回顾卡开关、「无限制模式的会话也算进去」（默认不算）、「现在看看」。
 *
 * 数据只取本机：会话列表走 sessions.list，学习数走只读的 pinkie.recap.month。
 * 不调模型、不往外发；文案按数拼。只用 textContent。数据很少的月份只给一句短话。
 *
 * 本模块加载时不做任何事：网关调用、偏好读写、DOM 访问和重绘节奏全部通过
 * createRecapController 的依赖注入完成，由调用方决定何时创建/销毁控制器。
 */

export type AgentMode = "chat" | "project" | "thinking" | "learning" | "unrestricted" | "metre";

const AGENT_MODE: Record<string, AgentMode> = {
  main: "chat",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
};

const LABEL: Record<AgentMode, string> = {
  chat: "唠嗑",
  project: "项目",
  thinking: "想法",
  learning: "学习",
  unrestricted: "无限制",
  metre: "Metre",
};

const SETTINGS_PREFIX = "pinkie-user-settings__";
const HOME_CONTAINER_SELECTOR = ".chat-main";
const RECAP_CARD_SELECTOR = ":scope > .laolao-startup-home__recap";
const RECENT_SELECTOR = ":scope > .laolao-startup-home__recent";
const SETTINGS_SCROLL_SELECTOR = "#laolao-user-settings .pinkie-user-settings__scroll";
const SETTINGS_FOOTER_SELECTOR = `.${SETTINGS_PREFIX}footer`;
const SETTINGS_CARD_MARK_SELECTOR = ".laolao-recap-settings";
const SVG_NS = "http://www.w3.org/2000/svg";
const RECAP_ICON_PATH = "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11ZM17 3v6m-3-3h6";

function putRecapIcon(doc: Document, host: Element): void {
  const putIcon = (
    doc.defaultView as {
      Pinkie?: { pageTools?: { putIcon?: (target: Element, name: string) => void } };
    } | null
  )?.Pinkie?.pageTools?.putIcon;
  if (typeof putIcon === "function") {
    putIcon(host, "recap");
    return;
  }
  const svg = doc.createElementNS(SVG_NS, "svg");
  const path = doc.createElementNS(SVG_NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "pinkie-page-mark");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", RECAP_ICON_PATH);
  svg.append(path);
  host.append(svg);
}

function modeOfKey(key: string | null | undefined): AgentMode | "" {
  const match = /^agent:([^:]+):/.exec(String(key ?? ""));
  const rawMode = match?.[1] ?? "";
  return AGENT_MODE[rawMode] || "";
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function monthOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

export function lastMonth(date: Date = new Date()): string {
  return monthOf(new Date(date.getFullYear(), date.getMonth() - 1, 1));
}

export function inWindow(date: Date = new Date()): boolean {
  return date.getDate() <= 7;
}

export function monthName(month: string): string {
  return `${Number(month.slice(5))} 月`;
}

export interface RpcClient {
  call<TResult = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<TResult>;
}

export interface RecapPrefs {
  off?: boolean;
  unrestricted?: boolean;
  dismissed?: string;
}

export interface PrefsStore {
  get(): RecapPrefs;
  patch(patch: Partial<RecapPrefs>): void;
}

export interface SessionRow {
  key?: string;
  label?: string;
  displayName?: string;
  derivedTitle?: string;
  lastActivityAt?: number;
  updatedAt?: number;
}

interface SessionsListResponse {
  sessions?: SessionRow[];
}

export interface ChatsSummary {
  total: number;
  top: Array<[AgentMode, number]>;
  projects: string[];
}

// 会话：这个月有动静的（lastActivityAt / updatedAt 落在这个月，按本机时间），子任务不算；无限制默认不算。
export async function sessionsFor(
  rpc: RpcClient,
  month: string,
  withUnrestricted: boolean,
): Promise<ChatsSummary> {
  const listed = await rpc.call<SessionsListResponse>("sessions.list", { limit: 1000 });
  const rows = (listed.sessions ?? []).filter((row) => {
    if (!row.key || /:subagent:/i.test(row.key)) {
      return false;
    }
    const mode = modeOfKey(row.key);
    if (!mode || (mode === "unrestricted" && !withUnrestricted)) {
      return false;
    }
    const at = Number(row.lastActivityAt || row.updatedAt) || 0;
    return at > 0 && monthOf(new Date(at)) === month;
  });
  const byMode: Partial<Record<AgentMode, number>> = {};
  for (const row of rows) {
    const mode = modeOfKey(row.key);
    if (!mode) {
      continue;
    }
    byMode[mode] = (byMode[mode] ?? 0) + 1;
  }
  const top = Object.entries(byMode)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 2) as Array<[AgentMode, number]>;
  const projects = rows
    .filter((row) => modeOfKey(row.key) === "project")
    .map((row) => String(row.label || row.displayName || row.derivedTitle || "").trim())
    .filter(Boolean)
    .slice(0, 3);
  return { total: rows.length, top, projects };
}

export interface StudyStats {
  minutes?: number;
  answered?: number;
  wrong?: number;
  reviews?: number;
  activeDays?: number;
}

export interface VocabStats {
  added?: number;
  reviewed?: number;
}

export interface StreakStats {
  current?: number;
  best?: number;
}

export interface MonthlyStudyResult {
  study?: StudyStats;
  vocab?: VocabStats;
  streak?: StreakStats;
}

export interface RecapData {
  month: string;
  short: boolean;
  lines: string[];
}

// 按数拼几句；数很少就一句。
export function buildRecapLines(
  month: string,
  chats: ChatsSummary,
  study: MonthlyStudyResult | null,
): RecapData {
  const name = monthName(month);
  const s = study?.study || ({} as StudyStats);
  const v = study?.vocab || ({} as VocabStats);
  const streak = study?.streak || ({} as StreakStats);
  if (chats.total < 3 && !s.minutes && !s.answered) {
    return { month, short: true, lines: [`${name}没怎么见面。这个月想到什么，随时来说。`] };
  }
  const out: string[] = [];
  if (chats.total) {
    const fav = chats.top.map(([mode, count]) => `${LABEL[mode] || mode} ${count} 个`).join("、");
    out.push(`${name}一起聊了 ${chats.total} 个会话，最常在${fav ? `：${fav}` : "一处"}。`);
  }
  if (chats.projects.length) {
    const titles = chats.projects.map(
      (title) => `「${title.length > 18 ? `${title.slice(0, 18)}…` : title}」`,
    );
    out.push(`项目模式里忙过：${titles.join("、")}。`);
  }
  if (s.minutes || s.answered || s.reviews) {
    const bits = [
      s.minutes ? `学了 ${s.minutes} 分钟` : "",
      s.answered ? `做了 ${s.answered} 道题` : "",
      s.wrong ? `其中 ${s.wrong} 道进了错题` : "",
      s.reviews ? `复习 ${s.reviews} 次` : "",
    ].filter(Boolean);
    out.push(`学习书桌上，${s.activeDays ? `${s.activeDays} 天有动静，` : ""}${bits.join("，")}。`);
  }
  if (v.added || v.reviewed) {
    const addedPart = v.added ? `新添 ${v.added} 个词` : "";
    const sep = v.added && v.reviewed ? "，" : "";
    const reviewedPart = v.reviewed ? `背过 ${v.reviewed} 个` : "";
    out.push(`词汇本${addedPart}${sep}${reviewedPart}。`);
  }
  if ((streak.current || 0) >= 2) {
    out.push(`现在已经连着学了 ${streak.current} 天，别断。`);
  } else if ((streak.best || 0) >= 3) {
    out.push(`最长连着学过 ${streak.best} 天，这个月再来一次？`);
  }
  out.push(chats.total >= 20 ? "一个月下来挺充实的，这个月也慢慢来。" : "这个月也一起好好过。");
  return { month, short: false, lines: out };
}

export async function buildRecap(
  rpc: RpcClient,
  month: string,
  withUnrestricted: boolean,
): Promise<RecapData> {
  const [chats, study] = await Promise.all([
    sessionsFor(rpc, month, withUnrestricted).catch(
      (): ChatsSummary => ({ total: 0, top: [], projects: [] }),
    ),
    rpc
      .call<MonthlyStudyResult>("pinkie.recap.month", { month })
      .catch((): MonthlyStudyResult | null => null),
  ]);
  return buildRecapLines(month, chats, study);
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text != null) {
    el.textContent = text;
  }
  return el;
}

export interface RecapCardOptions {
  onClose?: () => void;
}

export function createRecapCardElement(
  doc: Document,
  data: RecapData,
  options: RecapCardOptions = {},
): HTMLElement {
  const card = createElement(doc, "section", "laolao-startup-home__recap");
  const title = `${monthName(data.month)}回顾`;
  card.setAttribute("aria-label", title);
  card.dataset.month = data.month;
  if (data.short) {
    card.dataset.short = "1";
  }
  const multiline = data.lines.length > 1;
  if (multiline) {
    card.dataset.multiline = "1";
  }
  const head = createElement(doc, "div", "laolao-startup-home__recap-head");
  const heading = createElement(doc, "h3", "laolao-startup-home__recap-title", title);
  heading.setAttribute("aria-label", title);
  head.append(heading);

  if (options.onClose) {
    const actions = createElement(doc, "div", "laolao-startup-home__recap-actions");
    if (multiline) {
      const more = createElement(doc, "button", "laolao-startup-home__recap-more", "展开");
      more.type = "button";
      more.setAttribute("aria-expanded", "false");
      more.setAttribute("aria-label", `展开${monthName(data.month)}回顾全文`);
      const setOpen = (open: boolean): void => {
        if (open) {
          card.dataset.expanded = "1";
        } else {
          delete card.dataset.expanded;
        }
        more.textContent = open ? "收拢" : "展开";
        more.setAttribute("aria-expanded", String(open));
        more.setAttribute(
          "aria-label",
          `${open ? "收拢" : "展开"}${monthName(data.month)}回顾全文`,
        );
      };
      more.addEventListener("click", () => setOpen(card.dataset.expanded !== "1"));
      card.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && card.dataset.expanded === "1") {
          setOpen(false);
          more.focus();
        }
      });
      actions.append(more);
    }
    const close = createElement(doc, "button", "laolao-startup-home__recap-close", "收起");
    close.type = "button";
    close.setAttribute("aria-label", `收起${monthName(data.month)}回顾，这个月不再出现`);
    close.addEventListener("click", options.onClose);
    actions.append(close);
    head.append(actions);
  }

  const body = createElement(doc, "div", "laolao-startup-home__recap-body");
  for (const line of data.lines) {
    body.append(createElement(doc, "p", "laolao-startup-home__recap-line", line));
  }
  card.append(head, body);
  return card;
}

function createToggleRow(
  doc: Document,
  id: string,
  label: string,
  hint: string,
  get: () => boolean,
  set: (value: boolean) => void,
): HTMLElement {
  const row = createElement(doc, "div", `${SETTINGS_PREFIX}row`);
  const copy = createElement(doc, "div", `${SETTINGS_PREFIX}row-copy`);
  const title = createElement(doc, "span", `${SETTINGS_PREFIX}row-title`, label);
  title.id = id;
  copy.append(title, createElement(doc, "span", `${SETTINGS_PREFIX}hint`, hint));

  const control = createElement(doc, "div", `${SETTINGS_PREFIX}row-control`);
  const group = createElement(doc, "div", `${SETTINGS_PREFIX}segments`);
  group.setAttribute("role", "group");
  group.setAttribute("aria-labelledby", id);

  const entries: Array<[boolean, string]> = [
    [true, "开"],
    [false, "关"],
  ];
  const buttons = entries.map(([value, text]): [boolean, HTMLButtonElement] => {
    const button = createElement(doc, "button", `${SETTINGS_PREFIX}choice`, text);
    button.type = "button";
    button.addEventListener("click", () => {
      set(value);
      paint();
    });
    group.append(button);
    return [value, button];
  });
  const paint = (): void => {
    for (const [value, button] of buttons) {
      const on = value === get();
      button.setAttribute("aria-pressed", String(on));
      button.classList.toggle("is-selected", on);
    }
  };

  control.append(group);
  row.append(copy, control);
  paint();
  return row;
}

export interface SettingsCardDeps {
  rpc: RpcClient;
  store: PrefsStore;
  onRecapChanged?: () => void;
  onUnrestrictedChanged?: () => void;
  now?: () => Date;
}

export function createSettingsCardElement(doc: Document, deps: SettingsCardDeps): HTMLElement {
  const { rpc, store, onRecapChanged, onUnrestrictedChanged } = deps;
  const now = deps.now ?? (() => new Date());

  const card = createElement(doc, "section", `${SETTINGS_PREFIX}card laolao-recap-settings`);
  const head = createElement(doc, "header", `${SETTINGS_PREFIX}card-header`);
  const icon = createElement(doc, "span", `${SETTINGS_PREFIX}icon`);
  putRecapIcon(doc, icon);
  icon.setAttribute("aria-hidden", "true");
  head.append(icon, createElement(doc, "h3", `${SETTINGS_PREFIX}card-title`, "月度回顾"));
  card.append(
    head,
    createElement(
      doc,
      "p",
      `${SETTINGS_PREFIX}card-hint`,
      "每月头一周，首页放一张上个月的回顾。数都在这台电脑上算，不往外发。",
    ),
  );

  const open = createElement(
    doc,
    "button",
    `${SETTINGS_PREFIX}button laolao-recap-open`,
    "看上个月",
  );
  open.type = "button";
  const slot = createElement(doc, "div", "laolao-recap-preview");
  slot.setAttribute("aria-live", "polite");
  let previewRevision = 0;

  async function showPreview(): Promise<void> {
    const revision = ++previewRevision;
    open.disabled = true;
    slot.replaceChildren(createElement(doc, "p", `${SETTINGS_PREFIX}hint`, "在算…"));
    try {
      const data = await buildRecap(rpc, lastMonth(now()), Boolean(store.get().unrestricted));
      if (revision === previewRevision) {
        slot.replaceChildren(createRecapCardElement(doc, data));
      }
    } catch {
      if (revision === previewRevision) {
        slot.replaceChildren(
          createElement(doc, "p", `${SETTINGS_PREFIX}hint`, "这会儿读不到，过一会儿再试。"),
        );
      }
    } finally {
      if (revision === previewRevision) {
        open.disabled = false;
      }
    }
  }

  card.append(
    createToggleRow(
      doc,
      "laolao-recap-on",
      "回顾卡",
      "关掉以后首页不再出现。",
      () => !store.get().off,
      (value) => {
        store.patch({ off: !value });
        onRecapChanged?.();
      },
    ),
  );
  card.append(
    createToggleRow(
      doc,
      "laolao-recap-unrestricted",
      "算上无限制模式",
      "默认不算无限制模式里的会话。",
      () => Boolean(store.get().unrestricted),
      (value) => {
        if (value === Boolean(store.get().unrestricted)) {
          return;
        }
        store.patch({ unrestricted: value });
        if (onUnrestrictedChanged) {
          onUnrestrictedChanged();
        } else {
          onRecapChanged?.();
        }
        if (slot.hasChildNodes()) {
          void showPreview();
        }
      },
    ),
  );

  const row = createElement(doc, "div", `${SETTINGS_PREFIX}row`);
  const copy = createElement(doc, "div", `${SETTINGS_PREFIX}row-copy`);
  copy.append(
    createElement(doc, "span", `${SETTINGS_PREFIX}row-title`, "现在看看"),
    createElement(doc, "span", `${SETTINGS_PREFIX}hint`, "不用等到月初，随时看上个月。"),
  );
  const control = createElement(doc, "div", `${SETTINGS_PREFIX}row-control`);
  open.addEventListener("click", () => {
    void showPreview();
  });
  control.append(open);
  row.append(copy, control);
  card.append(row, slot);
  return card;
}

export interface RecapControllerDeps {
  document: Document;
  rpc: RpcClient;
  store: PrefsStore;
  /** 由调用方决定如何周期性地重新评估首页卡片（例如页面结构变化后的轮询）。返回取消函数。 */
  schedulePoll: (callback: () => void, intervalMs: number) => () => void;
  /** 由调用方决定何时触发设置弹层挂载（例如设置弹层就绪事件）。返回取消订阅函数。 */
  onSettingsReady: (handler: (target: Element | null) => void) => () => void;
  pollIntervalMs?: number;
  now?: () => Date;
  isRpcReady?: () => boolean;
}

export interface RecapController {
  dispose(): void;
}

export function createRecapController(deps: RecapControllerDeps): RecapController {
  const { document: doc, rpc, store, schedulePoll, onSettingsReady } = deps;
  const pollIntervalMs = deps.pollIntervalMs ?? 1500;
  const now = deps.now ?? (() => new Date());

  let cache: { sig: string; data: RecapData } | null = null;
  let loadingSig = "";
  let disposed = false;

  function onHome(): void {
    if (disposed) {
      return;
    }
    const main = doc.querySelector(HOME_CONTAINER_SELECTOR);
    const old = main?.querySelector<HTMLElement>(RECAP_CARD_SELECTOR) ?? null;
    const month = lastMonth(now());
    const want =
      Boolean(main) &&
      doc.documentElement.getAttribute("data-laolao-startup-home") === "1" &&
      inWindow(now()) &&
      !store.get().off &&
      store.get().dismissed !== month;
    if (!want || !main) {
      old?.remove();
      return;
    }
    const sig = JSON.stringify([month, Boolean(store.get().unrestricted)]);
    if (cache?.sig === sig) {
      if (old?.dataset.sig === sig) {
        return;
      }
      old?.remove();
      const card = createRecapCardElement(doc, cache.data, {
        onClose: () => {
          store.patch({ dismissed: month });
          onHome();
        },
      });
      card.dataset.sig = sig;
      const recent = main.querySelector(RECENT_SELECTOR);
      if (recent) {
        recent.before(card);
      } else {
        main.append(card);
      }
      return;
    }
    if (deps.isRpcReady && !deps.isRpcReady()) {
      return;
    }
    if (loadingSig === sig) {
      return;
    }
    loadingSig = sig;
    buildRecap(rpc, month, Boolean(store.get().unrestricted))
      .then((data) => {
        cache = { sig, data };
      })
      .catch(() => {})
      .finally(() => {
        loadingSig = "";
        onHome();
      });
  }

  function mountSettings(target: Element | null): void {
    if (disposed || !target || target.querySelector(SETTINGS_CARD_MARK_SELECTOR)) {
      return;
    }
    const card = createSettingsCardElement(doc, {
      rpc,
      store,
      onRecapChanged: onHome,
      onUnrestrictedChanged: () => {
        cache = null;
        onHome();
      },
      now,
    });
    const footer = target.querySelector(SETTINGS_FOOTER_SELECTOR);
    if (footer) {
      footer.before(card);
    } else {
      target.append(card);
    }
  }

  function start(): void {
    mountSettings(doc.querySelector(SETTINGS_SCROLL_SELECTOR));
    onHome();
  }

  let cancelReadyListener: (() => void) | null = null;
  if (doc.readyState === "loading") {
    const onDomReady = () => start();
    doc.addEventListener("DOMContentLoaded", onDomReady, { once: true });
    cancelReadyListener = () => doc.removeEventListener("DOMContentLoaded", onDomReady);
  } else {
    start();
  }

  const cancelPoll = schedulePoll(onHome, pollIntervalMs);
  const unsubscribeSettingsReady = onSettingsReady((target) => mountSettings(target));

  return {
    dispose(): void {
      disposed = true;
      cancelReadyListener?.();
      cancelPoll();
      unsubscribeSettingsReady();
    },
  };
}
