/* rich-boot —— 碧琪回复里的富内容：扫描、昼夜重画与启动（移植自 laolao-rich.js）
 *
 * 扫描碧琪消息里带语言标记的代码块（ui / openui / chart / mermaid / followups / app）、公式和表格，
 * 交给 rich-renderers 原地渲染。流式输出中的气泡先不动，写完再变。
 * 旧版 laolao-rich.js 已经接管时（window.__laolaoRich 已设置）这里什么都不做。 */
import { activeChartDocuments, OWNED_CHART_ATTR } from "../rich-chart/native-chart-owner.ts";
import { loadOpenUIParser, renderOpenUI } from "./rich-openui.ts";
import { createRichRenderers } from "./rich-renderers.ts";

export interface InstallRichOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface LaolaoRichApi {
  send: (text: string, origin?: Element | null) => Promise<void>;
  scan: () => void;
  request: (method: string, params?: Record<string, unknown>, timeout?: number) => Promise<unknown>;
  sessionFor: (origin?: Element | null) => string;
}

export interface RichBootHandle {
  publicApi: Readonly<LaolaoRichApi>;
  dispose: () => void;
}

interface DomWatchObserver {
  watch: (target: Node, options: MutationObserverInit) => void;
  disconnect: () => void;
}

interface DomWatch {
  createObserver: (
    callback: (records: MutationRecord[]) => void,
  ) => DomWatchObserver | null | undefined;
  poll: (fn: () => void, interval: number) => unknown;
}

interface ChatPaneState {
  sessionKey?: unknown;
  connected?: unknown;
  chatRunId?: unknown;
  chatSending?: unknown;
  chatError?: unknown;
  lastError?: unknown;
  handleSendChat?: (text: string, options: { restoreDraft: boolean }) => unknown;
}

const LANGS = ["ui", "openui", "chart", "mermaid", "followups", "app"] as const;
type RichLang = (typeof LANGS)[number];
const isLang = (value: string): value is RichLang => (LANGS as readonly string[]).includes(value);

const SCOPE = ".chat-group.assistant";
// 只看还没处理过的节点（原生选择器，长对话里也只是一次索引查找）；流式输出中的气泡跳过，写完再处理
const CODE_SEL = LANGS.map(
  (l) => `${SCOPE} .chat-text pre > code.language-${l}:not([data-pk-seen])`,
).join(",");
const MATH_SEL = `${SCOPE} .chat-text .pk-math:not([data-pk-done]):not(.is-error)`;
const TABLE_SEL = `${SCOPE} .chat-text table:not([data-pk-sort]):not([data-pk-nosort])`;
const ROOT_ATTRS = ["data-pinkie-night", "data-theme", "data-laolao-mode"];

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as Record<string, unknown>)
    : null;

function domWatchOf(win: Window & Record<string, unknown>): DomWatch | null {
  const pinkie = asRecord(win["Pinkie"]);
  const watch = asRecord(pinkie?.["domWatch"]);
  if (
    !watch ||
    typeof watch["createObserver"] !== "function" ||
    typeof watch["poll"] !== "function"
  ) {
    return null;
  }
  return watch as unknown as DomWatch;
}

function stopPoll(win: Window, handle: unknown): void {
  if (typeof handle === "function") {
    (handle as () => void)();
    return;
  }
  if (typeof handle === "number") {
    win.clearInterval(handle);
    return;
  }
  const record = asRecord(handle);
  if (!record) {
    return;
  }
  for (const name of ["stop", "dispose", "cancel", "disconnect"]) {
    const fn = record[name];
    if (typeof fn === "function") {
      (fn as () => void).call(handle);
      return;
    }
  }
}

function destroyChart(node: Element): void {
  const chart = asRecord((node as unknown as Record<string, unknown>)["__pkChart"]);
  const destroy = chart?.["destroy"];
  if (typeof destroy === "function") {
    (destroy as () => void).call(chart);
  }
}

export function installRich(options: InstallRichOptions = {}): RichBootHandle | null {
  const win = options.win ?? (window as unknown as Window & Record<string, unknown>);
  const doc = options.doc ?? win.document;
  if (win["__laolaoRich"]) {
    return null;
  }
  win["__laolaoRich"] = true;

  let disposed = false;

  const el = (tag: string, cls?: string, text?: string | null): HTMLElement => {
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  };
  const store = {
    get(k: string): unknown {
      try {
        return JSON.parse(win.localStorage.getItem("laolao:rich:" + k) || "null") as unknown;
      } catch {
        return null;
      }
    },
    set(k: string, v: unknown): void {
      try {
        win.localStorage.setItem("laolao:rich:" + k, JSON.stringify(v));
      } catch {
        // 存不了就算了，下次还会显示
      }
    },
  };

  /* ── 发给碧琪：和提问卡一样走输入框，原来没打完的字放回去 ── */
  const paneFor = (origin?: Element | null): Element | null =>
    origin?.closest("openclaw-chat-pane") ??
    doc.querySelector("openclaw-chat-pane[active]") ??
    doc.querySelector("openclaw-chat-pane");
  const stateOf = (pane: Element | null): ChatPaneState | null => {
    const state = pane ? asRecord((pane as unknown as Record<string, unknown>)["state"]) : null;
    return state as ChatPaneState | null;
  };
  const sessionFor = (origin?: Element | null): string => {
    const fromPane = stateOf(paneFor(origin))?.sessionKey;
    if (fromPane) {
      return String(fromPane);
    }
    const fromUrl = new URL(win.location.href).searchParams.get("session");
    if (fromUrl) {
      return fromUrl;
    }
    return (
      doc
        .querySelector(".sidebar-recent-session--active[data-session-key]")
        ?.getAttribute("data-session-key") || ""
    );
  };
  const request = (
    method: string,
    params?: Record<string, unknown>,
    timeout = 15000,
  ): Promise<unknown> => {
    const sidebar = asRecord(win["__laolaoSidebar"]);
    const gwRequest = sidebar?.["gwRequest"];
    if (typeof gwRequest !== "function") {
      return Promise.reject(new Error("网关暂未连接，请稍后再试。"));
    }
    return Promise.resolve(
      (gwRequest as (m: string, p: unknown, t: number) => unknown).call(
        sidebar,
        method,
        params,
        timeout,
      ),
    );
  };
  const send = async (text: string, origin?: Element | null): Promise<void> => {
    const key = sessionFor(origin);
    if (!key) {
      throw new Error("没有找到当前聊天，请打开一段对话后重试。");
    }
    const state = stateOf(paneFor(origin));
    if (state && typeof state.handleSendChat === "function") {
      if (!state.connected) {
        throw new Error("连接暂时断开，内容还没发送，请稍后再试。");
      }
      await state.handleSendChat(String(text), { restoreDraft: true });
      if (state.sessionKey !== key) {
        throw new Error("聊天已经切换，请回到原对话重新提交。");
      }
      if (state.chatError || state.lastError) {
        throw new Error(String(state.chatError || state.lastError));
      }
      return;
    }
    await request("chat.send", {
      sessionKey: key,
      message: String(text),
      deliver: false,
      idempotencyKey: win.crypto.randomUUID(),
    });
  };
  const inlineError = (root: Element, message: unknown): void => {
    let node = root.querySelector(":scope > .pk-ui__error");
    if (!node) {
      node = el("div", "pk-ui__error");
      node.setAttribute("role", "alert");
      root.append(node);
    }
    node.textContent = String(message || "发送没有完成，请重试。");
  };

  const renderers = createRichRenderers({ win, doc, send, request });

  /* ── 代码块 → 富内容 ── */
  const done = new WeakMap<Element, { src: string; box: Element }>();
  const blockOf = (code: Element): RichLang | null => {
    const m = (code.className || "").match(/language-([\w-]+)/);
    return m && m[1] && isLang(m[1]) ? m[1] : null;
  };
  const wrapperOf = (code: Element): HTMLElement | null =>
    code.closest<HTMLElement>("details.json-collapse") ??
    code.closest<HTMLElement>(".code-block-wrapper") ??
    code.closest<HTMLElement>("pre");
  const userMessageOf = (err: unknown): string | null => {
    const value = asRecord(err)?.["pkUser"];
    return typeof value === "string" && value ? value : null;
  };

  const build = async (code: HTMLElement, lang: RichLang, src: string): Promise<void> => {
    const wrapper = wrapperOf(code);
    if (!wrapper) {
      return;
    }
    const prev = done.get(code);
    if (prev && prev.src === src && prev.box.isConnected) {
      return;
    }
    if (prev) {
      destroyChart(prev.box);
      prev.box.remove();
    }
    const group = code.closest(".chat-group");
    const message =
      code.closest("[data-message-id]")?.getAttribute("data-message-id") ||
      group?.querySelector("[data-message-id]")?.getAttribute("data-message-id") ||
      (group ? Array.from(group.parentElement?.children ?? []).indexOf(group) : -1);
    const key = renderers.hash(sessionFor(code) + "|" + String(message) + "|" + src);
    if (lang === "followups") {
      wrapper.setAttribute("data-pk-hidden", "");
      done.set(code, { src, box: wrapper });
      placeFollowups();
      return;
    }
    const box = renderers.shell(lang, src, wrapper);
    done.set(code, { src, box });
    wrapper.setAttribute("data-pk-hidden", "");
    wrapper.after(box);
    try {
      if (lang === "ui") {
        const spec: unknown = JSON.parse(src);
        renderers.renderUI(box, spec as Parameters<typeof renderers.renderUI>[1], key);
      } else if (lang === "openui") {
        const session = sessionFor(code);
        const originalPane = paneFor(code);
        const parse = await loadOpenUIParser(win, doc);
        if (disposed || !code.isConnected || !box.isConnected || done.get(code)?.box !== box) {
          return;
        }
        renderOpenUI(box, src, parse, () =>
          !disposed &&
          code.isConnected &&
          session &&
          paneFor(code) === originalPane &&
          sessionFor(code) === session
            ? originalPane
            : null,
        );
      } else if (lang === "chart") {
        await renderers.renderChart(box, src);
      } else if (lang === "mermaid") {
        await renderers.renderMermaid(box, src);
      } else if (lang === "app") {
        await renderers.renderApp(box, src, wrapper);
      }
    } catch (err) {
      if (
        lang === "openui" &&
        (disposed || !code.isConnected || !box.isConnected || done.get(code)?.box !== box)
      ) {
        return;
      }
      // 写错了就把原代码块露出来，别让内容消失
      wrapper.removeAttribute("data-pk-hidden");
      wrapper.before(box);
      renderers.fail(
        box,
        userMessageOf(err) ||
          (lang === "mermaid"
            ? "这张图的写法有误，下面是原文。"
            : "这段内容格式有误，下面是原文。"),
      );
      console.warn("[laolao-rich]", lang, err);
    }
  };

  /* ── 「接着问」：只在最新一条碧琪回复上 ── */
  // 只在内容真的变了时才动 DOM：这里每次扫描都会跑，删了再加会触发观察者，自己把自己循环起来
  const labelOf = (q: unknown): string => {
    const record = typeof q === "object" ? asRecord(q) : null;
    return String(record ? (record["label"] ?? record["text"] ?? "") : q);
  };
  function placeInThread(inner: Element): void {
    const clear = (): void => inner.querySelectorAll(".pk-follow").forEach((n) => n.remove());
    // 只跟在整段对话的最后一条上：用户已经接着说话了，旧的建议就不再出现
    const groups = Array.from(inner.children).filter((child) =>
      child.classList.contains("chat-group"),
    );
    const last = groups[groups.length - 1] ?? null;
    if (
      !last ||
      !last.classList.contains("assistant") ||
      last.querySelector(".chat-bubble.streaming")
    ) {
      clear();
      return;
    }
    const code = Array.from(last.querySelectorAll("code.language-followups")).pop();
    let items: unknown = null;
    try {
      items = code ? (JSON.parse(code.textContent ?? "") as unknown) : null;
    } catch {
      // 写坏了就当没有建议
    }
    if (!Array.isArray(items) || !items.length) {
      clear();
      return;
    }
    const list = (items as unknown[]).slice(0, 4);
    const sig = JSON.stringify(list);
    const have = inner.querySelector<HTMLElement>(".pk-follow");
    if (have && have.dataset.sig === sig && last.contains(have)) {
      return;
    }
    clear();
    const key = renderers.hash(
      sessionFor(last) +
        "|" +
        (last.querySelector("[data-message-id]")?.getAttribute("data-message-id") || "") +
        "|" +
        sig,
    );
    if (store.get("follow:" + key)) {
      return;
    }
    const row = el("div", "pk-follow");
    row.dataset.sig = sig;
    for (const q of list) {
      const text = labelOf(q);
      if (!text) {
        continue;
      }
      const b = el("button", "pk-follow__item", text) as HTMLButtonElement;
      b.type = "button";
      b.addEventListener("click", () => {
        b.disabled = true;
        send(text, row).then(
          () => {
            store.set("follow:" + key, 1);
            row.remove();
          },
          (error: unknown) => {
            inlineError(row, error instanceof Error ? error.message : error);
            b.disabled = false;
          },
        );
      });
      row.append(b);
    }
    const bubble = Array.from(last.querySelectorAll(".chat-bubble")).pop();
    (bubble ?? last).after(row);
  }
  function placeFollowups(): void {
    for (const inner of Array.from(doc.querySelectorAll(".chat-thread-inner"))) {
      placeInThread(inner);
    }
  }

  /* ── 扫描 ── */
  const live = (n: Element): boolean => n.closest(".chat-bubble.streaming") !== null;
  let pending = false;
  let timer: number | null = null;
  function scan(): void {
    pending = false;
    timer = null;
    if (disposed) {
      return;
    }
    for (const code of Array.from(doc.querySelectorAll<HTMLElement>(CODE_SEL))) {
      if (live(code)) {
        continue;
      }
      const lang = blockOf(code);
      if (lang === "chart" && activeChartDocuments.has(doc)) {
        continue;
      }
      code.setAttribute("data-pk-seen", "");
      if (lang) {
        void build(code, lang, (code.textContent ?? "").trim());
      }
    }
    const math = Array.from(doc.querySelectorAll<HTMLElement>(MATH_SEL)).filter((n) => !live(n));
    if (math.length) {
      void renderers.renderMath(math);
    }
    for (const table of Array.from(doc.querySelectorAll<HTMLTableElement>(TABLE_SEL))) {
      if (!live(table)) {
        renderers.sortable(table);
      }
    }
    placeFollowups();
  }
  const schedule = (): void => {
    if (disposed || pending) {
      return;
    }
    pending = true;
    timer = win.setTimeout(scan, 160);
  };

  const domWatch = domWatchOf(win);
  const observers = new Map<Element, DomWatchObserver | null | undefined>();
  const changed = (records: MutationRecord[]): void => {
    for (const record of records) {
      for (const node of Array.from(record.removedNodes)) {
        if (node.nodeType !== 1) {
          continue;
        }
        const removed = node as Element;
        if (removed.matches(`.pk-rich--chart:not([${OWNED_CHART_ATTR}])`)) {
          destroyChart(removed);
        }
        removed
          .querySelectorAll(`.pk-rich--chart:not([${OWNED_CHART_ATTR}])`)
          .forEach((box) => destroyChart(box));
      }
    }
    schedule();
  };
  const attach = (): void => {
    if (disposed) {
      return;
    }
    let any = false;
    for (const [h, observer] of observers) {
      if (!h.isConnected) {
        observer?.disconnect();
        observers.delete(h);
        any = true;
      }
    }
    for (const h of Array.from(doc.querySelectorAll(".chat-thread-inner"))) {
      if (observers.has(h)) {
        continue;
      }
      const observer = domWatch?.createObserver(changed);
      observer?.watch(h, { childList: true, attributes: true, attributeFilter: ["class"] });
      observers.set(h, observer);
      any = true;
    }
    if (any) {
      schedule();
    }
  };
  const pollHandle: unknown = domWatch?.poll(attach, 400);
  attach();

  // 昼夜或模式切换：图表和流程图按新配色重画（图表配色跟着模式走，见 laolao-rich-chart.css）
  const rootObserver = domWatch?.createObserver(() => {
    if (disposed) {
      return;
    }
    doc
      .querySelectorAll(`.pk-rich--chart:not([${OWNED_CHART_ATTR}]), .pk-rich--mermaid`)
      .forEach((b) => {
        destroyChart(b);
        const sibling = b.classList.contains("is-error")
          ? b.nextElementSibling
          : b.previousElementSibling;
        sibling?.querySelector("code[data-pk-seen]")?.removeAttribute("data-pk-seen");
        b.remove();
      });
    renderers.resetMermaidTheme();
    renderers.retheme();
    schedule();
  });
  rootObserver?.watch(doc.documentElement, { attributes: true, attributeFilter: ROOT_ATTRS });

  const publicApi: Readonly<LaolaoRichApi> = Object.freeze({ send, scan, request, sessionFor });
  win["__laolaoRichApi"] = publicApi;

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const observer of observers.values()) {
      observer?.disconnect();
    }
    observers.clear();
    rootObserver?.disconnect();
    stopPoll(win, pollHandle);
    if (timer !== null) {
      win.clearTimeout(timer);
    }
    timer = null;
    pending = false;
    renderers.dispose();
    delete win["__laolaoRich"];
    delete win["__laolaoRichApi"];
  };

  return { publicApi, dispose };
}
