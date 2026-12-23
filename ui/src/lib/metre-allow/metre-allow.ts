/**
 * K6: Metre 设置弹层里的「允许的命令」卡片，迁移自 super-pinkie
 * `ui/injections/laolao-metre-allow.js`（「以后」S 级 P3 允许清单，ui5 11-25）。
 * 只在 Metre 模式显示，其他模式一字不变。
 *
 * 行为、文案照搬源文件：
 * - 挂在碧琪设置弹层（`pinkie:settings-ready` 带来的 `.pinkie-user-settings__scroll`），
 *   放在 footer 前；列出 metre 代理的 allowlist，能加、能移除。
 * - 数据全走原生网关已有的 `exec.approvals.get` / `set`：set 带 baseHash、整份写回，
 *   只改 `agents.metre.allowlist`，别的字段（defaults、其他代理、security / ask）原样带回去；
 *   baseHash 对不上就重新 get、在新文件上再改一次，最多 3 次。
 * - security / ask 归「放手程度」（metre-perm），这里只读来显示一句说明。
 * - 去重按去掉首尾空白后的字面比较（不把 GIT 当成已有的 git）；单独一个 `*` 且没有
 *   argPattern 才是「全部命令」，加它要再点一次「确认放行全部」。
 * - 报错只把像样的中文原文放上界面，英文 / 堆栈 / JSON / undefined 换成兜底句，原文进日志。
 * - 弹层每次重新露出来（或切回 Metre）就重读一遍；看不见的时候什么都不做。
 *
 * 与源文件的差别只在接线：DOM、网关、轮询、日志都经 `createMetreAllow(deps)` 注入，
 * 不新建观察器、不自开定时器（轮询由宿主的 `Pinkie.domWatch.poll` 提供）、不写 `window.__*`。
 * import 本模块零副作用；真正挂监听要调用 `attach()`。
 */

/** 设置弹层卡片用的类名前缀，与碧琪设置弹层共用。 */
export const S = "pinkie-user-settings__";
/** 只管这个代理的清单。 */
export const AGENT = "metre";
/** 一条 pattern 最多多少个字。 */
export const MAX = 200;
/** 占位字依次挑第一个清单里还没有的。 */
export const EXAMPLES = ["pnpm", "node", "python", "cargo", "go", "git", "npm"] as const;
/** 卡片根节点类名（也用来判断是否已挂过）。 */
export const CARD_CLASS = "pk-metre-allow";
/** 两次轮询检查之间的间隔，和源文件一致。 */
export const POLL_MS = 1500;

const SVG_NS = "http://www.w3.org/2000/svg";
const SHIELD_ICON_PATH = "m12 2 8 3v6q0 7-8 11-8-4-8-11V5l8-3Zm-4 10 3 3 5-6";

function putShieldIcon(doc: Document, win: Window, host: Element): void {
  const putIcon = (
    win as unknown as {
      Pinkie?: { pageTools?: { putIcon?: (target: Element, name: string) => void } };
    }
  )?.Pinkie?.pageTools?.putIcon;
  if (typeof putIcon === "function") {
    putIcon(host, "shield");
    return;
  }
  const svg = doc.createElementNS(SVG_NS, "svg");
  const path = doc.createElementNS(SVG_NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "pinkie-page-mark");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", SHIELD_ICON_PATH);
  svg.append(path);
  host.append(svg);
}

export interface AllowEntry {
  id?: string;
  pattern: string;
  argPattern?: string;
  [key: string]: unknown;
}

export interface AgentPolicy {
  security?: string;
  ask?: string;
  allowlist?: unknown;
  [key: string]: unknown;
}

export interface ApprovalsFile {
  version?: number;
  defaults?: { security?: string; ask?: string; [key: string]: unknown };
  agents?: Record<string, AgentPolicy>;
  [key: string]: unknown;
}

export interface ApprovalsSnapshot {
  file?: ApprovalsFile;
  hash?: string;
}

export type GwRequest = (method: string, params: unknown, timeout?: number) => Promise<unknown>;

export interface MetreAllowDeps {
  doc: Document;
  win: Window;
  /** 网关请求；没连上时应返回一个被拒绝的 Promise。 */
  gwRequest: GwRequest;
  /** 宿主提供的共享轮询（`Pinkie.domWatch.poll`），返回停止函数。 */
  poll?: (handler: () => void, ms: number) => (() => void) | void;
  /** 报错原文进日志。 */
  warn?: (...args: unknown[]) => void;
}

export interface MetreAllowState {
  file: ApprovalsFile | null;
  loaded: boolean;
  busy: boolean;
  error: string;
  note: string;
  confirmAll: boolean;
}

export interface MetreAllow {
  attach(): void;
  detach(): void;
  mount(target: Element | null | undefined): void;
  /** 重读 `exec.approvals.get`（源文件的 `Pinkie.metreAllow.reload`）。 */
  reload(): Promise<void>;
  readonly state: Readonly<MetreAllowState> & { card: HTMLElement | null };
}

export function norm(pattern: unknown): string {
  return String(pattern || "").trim();
}

export function isAll(pattern: unknown): boolean {
  return norm(pattern) === "*";
}

/** 清单里的条目：过滤掉没有有效 pattern 字符串的脏数据。 */
export function entriesOf(file: ApprovalsFile | null | undefined): AllowEntry[] {
  const list = file?.agents?.[AGENT]?.allowlist;
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter(
    (entry): entry is AllowEntry =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as AllowEntry).pattern === "string" &&
      (entry as AllowEntry).pattern.trim() !== "",
  );
}

/** 档位解析和「放手程度」同一套：代理自己的值优先，没有才用 defaults。 */
export function policyOf(file: ApprovalsFile | null | undefined): {
  security: string;
  ask: string;
} {
  const agent = file?.agents?.[AGENT] ?? {};
  const defaults = file?.defaults ?? {};
  return {
    security: agent.security ?? defaults.security ?? "full",
    ask: agent.ask ?? defaults.ask ?? "off",
  };
}

/** 清单真正参与放行：security 是 allowlist，而且不是「每条都问」。 */
export function listIsLive(file: ApprovalsFile | null | undefined): boolean {
  const { security, ask } = policyOf(file);
  return security === "allowlist" && ask !== "always";
}

/** 单独一个 * 且没有 argPattern 才是内核的 bare wildcard。 */
export function bareStar(file: ApprovalsFile | null | undefined): boolean {
  return entriesOf(file).some((entry) => isAll(entry.pattern) && !entry.argPattern);
}

/** 一句话说明清单眼下起不起作用（只读 security / ask，不改）。 */
export function levelNote(file: ApprovalsFile | null | undefined): string {
  const { security, ask } = policyOf(file);
  if (security === "deny") {
    return "放手程度现在是「不跑命令」，这份清单暂时不起作用。";
  }
  if (ask === "always") {
    return "放手程度现在是每条命令都先问你，清单暂时不起作用。";
  }
  if (!listIsLive(file)) {
    return "放手程度现在是「自动」：命令都直接跑，这份清单暂时不起作用；换到「问我」才按它放行。";
  }
  if (bareStar(file)) {
    return "清单里有「全部命令」，所以都会直接跑，不再问你。";
  }
  return ask === "off"
    ? "清单里的命令直接跑，清单外的不跑。"
    : "清单里的命令直接跑，清单外的先问你。";
}

/**
 * levelNote 落在最后一句（清单照常起作用）时只是在复述规则，不是状态；
 * Metre 设置页据此把它当说明文字藏掉（styles/boot/750-metre-settings-plain.css）。
 */
export function levelIsRuleOnly(file: ApprovalsFile | null | undefined): boolean {
  return listIsLive(file) && !bareStar(file);
}

/** 新加一条之前的检查；空字符串表示可以加。 */
export function problem(pattern: string, list: readonly AllowEntry[]): string {
  if (!pattern) {
    return "先写一个命令名或路径。";
  }
  if (/[\r\n]/.test(pattern)) {
    return "一次只写一条，不要换行。";
  }
  if ([...pattern].length > MAX) {
    return `太长了（最多 ${MAX} 个字）。`;
  }
  if (list.some((entry) => norm(entry.pattern) === norm(pattern))) {
    return "清单里已经有这一条了。";
  }
  return "";
}

/**
 * 报错文案：英文原文 / 堆栈 / JSON / undefined / [object Object] 不上界面，换成兜底句；
 * 是像样的中文就原样显示。同一规则在 metre-perm / metre-lock 的源注入里另有两份。
 */
export function friendlyError(error: unknown, fallback: string): string {
  const message =
    error !== null && typeof error === "object"
      ? (error as { message?: unknown }).message
      : undefined;
  const raw = String(message ?? error ?? "");
  return /[㐀-鿿]/.test(raw) &&
    !/[A-Za-z]{3,}\s+[A-Za-z]{3,}|\n\s+at\s|[{}]|undefined|\[object/.test(raw)
    ? raw
    : fallback;
}

function isBaseHashConflict(error: unknown): boolean {
  const message =
    error !== null && typeof error === "object"
      ? (error as { message?: unknown }).message
      : undefined;
  return /changed since last load|base hash/i.test(String(message || error));
}

function isElement(value: unknown): value is Element {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as Element).querySelector === "function"
  );
}

export function createMetreAllow(deps: MetreAllowDeps): MetreAllow {
  const { doc, win } = deps;
  const warn = (error: unknown): void => {
    deps.warn?.("[pinkie-metre-allow]", error);
  };
  const zh = (error: unknown, fallback: string): string => {
    warn(error);
    return friendlyError(error, fallback);
  };
  const isMetre = (): boolean => doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  const rpc = (method: string, params: unknown, ms = 10000): Promise<unknown> =>
    deps.gwRequest(method, params ?? {}, ms);

  function node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag);
    if (cls) {
      el.className = cls;
    }
    if (text != null) {
      el.textContent = text;
    }
    return el;
  }

  const state: MetreAllowState = {
    file: null,
    loaded: false,
    busy: false,
    error: "",
    note: "",
    confirmAll: false,
  };
  let card: HTMLElement | null = null;
  let listEl: HTMLElement | null = null;
  let statusEl: HTMLElement | null = null;
  let input: HTMLInputElement | null = null;
  let addBtn: HTMLButtonElement | null = null;
  let wasShown = false;
  // 重读和写入会重叠：慢的 get 不能把后写成功的清单盖掉。
  let viewGen = 0;

  async function load(): Promise<void> {
    const gen = ++viewGen;
    try {
      const snap = (await rpc("exec.approvals.get", {})) as ApprovalsSnapshot | null | undefined;
      const file = snap?.file || { version: 1 };
      if (gen !== viewGen) {
        return;
      }
      state.file = file;
      state.error = "";
    } catch (error) {
      if (gen !== viewGen) {
        return;
      }
      state.file = null;
      state.error = "读不到审批设置：" + zh(error, "网关暂时没有回应，请稍后再试。");
    }
    if (gen !== viewGen) {
      return;
    }
    state.loaded = true;
    paint();
  }

  // 在网关最新的那份文件上只改 agents.metre.allowlist，带 baseHash 写回；对不上就重读再来，最多 3 次。
  async function mutate(change: (list: AllowEntry[]) => AllowEntry[]): Promise<void> {
    let last: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const snap = (await rpc("exec.approvals.get", {})) as ApprovalsSnapshot | null | undefined;
      const file = structuredClone(snap?.file || { version: 1 }) as ApprovalsFile;
      file.agents = file.agents && typeof file.agents === "object" ? file.agents : {};
      const agent: AgentPolicy = { ...file.agents[AGENT] };
      const next = change(entriesOf(file));
      if (next.length) {
        agent.allowlist = next;
      } else {
        delete agent.allowlist;
      }
      file.agents[AGENT] = agent;
      try {
        const res = (await rpc("exec.approvals.set", {
          file,
          ...(snap?.hash ? { baseHash: snap.hash } : {}),
        })) as ApprovalsSnapshot | null | undefined;
        state.file = res?.file || file;
        viewGen++;
        return;
      } catch (error) {
        last = error;
        if (!isBaseHashConflict(error)) {
          break;
        }
      }
    }
    throw last || new Error("没写进去");
  }

  async function run(
    change: (list: AllowEntry[]) => AllowEntry[],
    done?: () => void,
  ): Promise<void> {
    if (state.busy) {
      return;
    }
    state.busy = true;
    state.error = "";
    paint();
    try {
      await mutate(change);
      done?.();
    } catch (error) {
      state.error = "没存上：" + zh(error, "网关没有完成这次保存，请稍后再试。");
    }
    state.busy = false;
    paint();
  }

  function add(): void {
    if (!input) {
      return;
    }
    const pattern = String(input.value || "").trim();
    const why = problem(pattern, entriesOf(state.file));
    if (why) {
      state.note = why;
      state.confirmAll = false;
      paint();
      input.focus();
      return;
    }
    // 单独一个 *：清单正在生效时等于不再询问；档位不用清单时先说清楚，再点一次才加。
    if (isAll(pattern) && !state.confirmAll) {
      state.confirmAll = true;
      state.note = listIsLive(state.file)
        ? "单独一个 * 会放行所有命令，以后不再问你。确定的话再点一次「确认放行全部」。"
        : "单独一个 * 只有换到「问我」并且按允许清单放行时才会放行全部；现在的档位下清单不起作用。确定的话再点一次「确认放行全部」。";
      paint();
      return;
    }
    state.note = "";
    state.confirmAll = false;
    const field = input;
    void run(
      (list) =>
        list.some((entry) => norm(entry.pattern) === norm(pattern)) ? list : [...list, { pattern }],
      () => {
        field.value = "";
      },
    );
  }

  function remove(entry: AllowEntry): void {
    state.note = "";
    void run((list) =>
      list.filter((item) =>
        entry.id ? item.id !== entry.id : norm(item.pattern) !== norm(entry.pattern),
      ),
    );
  }

  function syncAdd(): void {
    if (!input || !addBtn) {
      return;
    }
    const list = entriesOf(state.file);
    const typed = String(input.value || "").trim();
    if (state.confirmAll && !isAll(typed)) {
      state.confirmAll = false;
      if (state.note.startsWith("单独一个")) {
        state.note = "";
      }
    }
    input.placeholder =
      "例如 " +
      (EXAMPLES.find((example) => !list.some((entry) => norm(entry.pattern) === example)) ||
        "pnpm");
    input.disabled = state.busy || !state.file;
    addBtn.disabled = input.disabled || !typed;
    addBtn.textContent = state.confirmAll ? "确认放行全部" : "加进清单";
  }

  // 命令名 / 路径：按 / 或 \ 切成段，每段一个 inline-block，长路径只在段与段之间换行；
  // 复制出来的文字不多任何字符。
  function pathTitle(pattern: string): HTMLElement {
    const span = node("span", S + "row-title");
    for (const part of String(pattern).split(/(?<=[/\\])/)) {
      span.append(node("span", "pk-metre-allow__seg", part));
    }
    return span;
  }

  function paint(): void {
    if (!card || !listEl || !statusEl) {
      return;
    }
    card.hidden = !isMetre();
    if (card.hidden) {
      return;
    }
    const list = entriesOf(state.file);
    listEl.replaceChildren();
    if (state.loaded && state.file) {
      if (!list.length) {
        listEl.append(node("p", S + "soft-note", "清单是空的。"));
      }
      for (const entry of list) {
        const all = isAll(entry.pattern) && !entry.argPattern;
        const live = all && listIsLive(state.file);
        const row = node(
          "div",
          S + "row pk-metre-allow__item" + (all ? " pk-metre-allow__item--all" : ""),
        );
        const copy = node("div", S + "row-copy");
        copy.append(
          all
            ? node("span", S + "row-title", live ? "全部命令（不再询问）" : "全部命令")
            : pathTitle(entry.pattern),
        );
        if (live) {
          copy.append(node("span", S + "hint", "清单里有单独一个 *：所有命令都直接跑。"));
        }
        if (entry.argPattern) {
          copy.append(node("span", S + "hint", "参数：" + entry.argPattern));
        }
        const control = node("div", S + "row-control");
        const btn = node("button", S + "button " + S + "button--small", "移除");
        btn.type = "button";
        btn.disabled = state.busy;
        btn.setAttribute("aria-label", "从允许清单里移除 " + (all ? "全部命令" : entry.pattern));
        btn.addEventListener("click", () => remove(entry));
        control.append(btn);
        row.append(copy, control);
        listEl.append(row);
      }
    }
    const msg =
      state.error ||
      state.note ||
      (!state.loaded ? "正在读…" : state.file ? levelNote(state.file) : "");
    statusEl.textContent = msg;
    statusEl.dataset.tone = state.error || state.note ? "warn" : "";
    statusEl.dataset.kind =
      !state.error && !state.note && state.loaded && levelIsRuleOnly(state.file) ? "explain" : "";
    syncAdd();
  }

  function mount(target: Element | null | undefined): void {
    if (!target || target.querySelector("." + CARD_CLASS)) {
      return;
    }
    card = node("section", S + "card " + CARD_CLASS);
    const head = node("header", S + "card-header");
    const icon = node("span", S + "icon");
    putShieldIcon(doc, win, icon);
    icon.setAttribute("aria-hidden", "true");
    head.append(icon, node("h3", S + "card-title", "允许的命令"));
    card.append(head);
    statusEl = node("p", S + "card-hint pk-metre-allow__status");
    statusEl.setAttribute("role", "status");
    listEl = node("div", "pk-metre-allow__list");
    listEl.setAttribute("aria-label", "允许清单");
    const addRow = node("div", S + "row pk-metre-allow__add");
    const addCopy = node("div", S + "row-copy");
    addCopy.append(node("span", S + "row-title", "新加一条"));
    const addControl = node("div", S + "row-control");
    const field = node("input", S + "messaging-input pk-metre-allow__input");
    field.type = "text";
    field.maxLength = MAX;
    field.spellcheck = false;
    field.setAttribute("aria-label", "要允许的命令");
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        add();
      }
    });
    field.addEventListener("input", syncAdd);
    input = field;
    const button = node("button", S + "button " + S + "button--small", "加进清单");
    button.type = "button";
    button.addEventListener("click", add);
    addBtn = button;
    addControl.append(field, button);
    addRow.append(addCopy, addControl);
    card.append(statusEl, listEl, addRow);
    const footer = target.querySelector("." + S + "footer");
    if (footer) {
      footer.before(card);
    } else {
      target.append(card);
    }
    paint();
  }

  // 弹层每次重新露出来（或切回 Metre）就重读一遍，别人在别处改过也看得到；看不见的时候什么都不做。
  function check(): void {
    const shown = Boolean(card && card.isConnected && isMetre() && !card.closest("[hidden]"));
    if (shown && !wasShown && !state.busy) {
      void load();
    }
    wasShown = shown;
  }

  function onSettingsReady(event: Event): void {
    const detail = (event as CustomEvent<unknown>).detail;
    mount(isElement(detail) ? detail : null);
    check();
  }

  function onModeChange(): void {
    paint();
    check();
  }

  function ready(): void {
    mount(doc.querySelector("#laolao-user-settings ." + S + "scroll"));
    check();
  }

  let attached = false;
  let domReadyHandler: (() => void) | null = null;
  let stopPoll: (() => void) | null = null;

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    win.addEventListener("pinkie:settings-ready", onSettingsReady);
    win.addEventListener("laolao:modechange", onModeChange);
    if (doc.readyState === "loading") {
      domReadyHandler = ready;
      doc.addEventListener("DOMContentLoaded", domReadyHandler, { once: true });
    } else {
      ready();
    }
    stopPoll = deps.poll?.(check, POLL_MS) || null;
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    win.removeEventListener("pinkie:settings-ready", onSettingsReady);
    win.removeEventListener("laolao:modechange", onModeChange);
    if (domReadyHandler) {
      doc.removeEventListener("DOMContentLoaded", domReadyHandler);
      domReadyHandler = null;
    }
    stopPoll?.();
    stopPoll = null;
  }

  return {
    attach,
    detach,
    mount,
    reload: load,
    get state() {
      return { ...state, card };
    },
  };
}
