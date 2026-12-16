/**
 * Metre Preview：Metre 模式下，工具输出里出现的本地服务地址（localhost:PORT 之类）
 * 在回答下面列一行“预览”签条，点了交给碧琪自己的浏览器打开（Mac 侧栏浏览器 /
 * Windows 应用内浏览器；都没有就新标签页）。
 * 由 /ui/injections/laolao-metre-preview.{js,css}（super-pinkie 仓库）迁移而来：
 * 显式依赖注入，零全局读取（window.Pinkie / window.webkit / window.pywebview 均经 deps 传入）。
 * 只读本会话历史里的工具结果文本：不探测端口、不发请求、不加定时器；不自动打开。
 */

export interface MetrePreviewMessage {
  role?: string;
  content?: unknown;
  text?: string;
  id?: string;
  messageId?: string;
  timestamp?: number;
}

export interface MacAppBrowserBridge {
  postMessage: (message: { action: string; url: string }) => void;
}

export interface WindowsBrowserApi {
  browser_workspace?: (args: { action: string; url: string }) => void;
  open_external?: (url: string) => void;
}

export interface ChatPaneElement extends Element {
  state?: { chatMessages?: readonly MetrePreviewMessage[] };
}

export interface MetrePreviewDeps {
  doc: Document;
  win: Window;
  requestAnimationFrame: typeof requestAnimationFrame;
  cancelAnimationFrame: typeof cancelAnimationFrame;
  macAppBrowser?: MacAppBrowserBridge;
  windowsApi?: WindowsBrowserApi;
  /** 可选：宿主的 DOM 变化监听桥（未注入时只靠 modechange/session-selected 两个事件重画）。 */
  domWatch?: {
    watch: (
      selector: string,
      callback: () => void,
      options?: { immediate?: boolean },
    ) => { disconnect: () => void } | void;
  };
}

export interface MetrePreview {
  start: () => void;
  dispose: () => void;
  normalize: (raw: string) => URL | null;
  urlsFor: (history: readonly MetrePreviewMessage[], index: number) => URL[];
  paint: () => void;
  openUrl: (href: string) => string;
}

const INTERNAL =
  /^\s*(?:【子会话简报】|【来自关联会话的消息】|【就在这里继续】|NO_REPLY\s*$|HEARTBEAT_OK\s*$|\[Pinkie|\[CLE|<\w+-context)/u;
const MAX_CHIPS = 3;
const BLOCKED_PORTS = new Set(["18789"]);
const URL_RE =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{1,5})?(?:\/[^\s"'`<>()[\]{}\\]*)?/gi;
const SERVING_RE = /\bServing HTTP on (?:0\.0\.0\.0|127\.0\.0\.1|::|localhost) port (\d{1,5})\b/gi;

function textOf(item: MetrePreviewMessage | undefined): string {
  const content = item?.content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return typeof item?.text === "string" ? item.text : "";
  }
  return content
    .filter(
      (part): part is { type: string; text: string } =>
        Boolean(part) &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

function findMessageForId(
  id: string,
  history: readonly MetrePreviewMessage[],
): MetrePreviewMessage | undefined {
  return history.find((m) => {
    const directId = m.id || m.messageId;
    if (directId && id.startsWith(`msg:${directId}:`)) {
      return true;
    }
    if (typeof m.timestamp === "number") {
      return id.startsWith(`msg:${m.role || "unknown"}:${m.timestamp}:`);
    }
    return false;
  });
}

export function createMetrePreview(deps: MetrePreviewDeps): MetrePreview {
  const root = deps.doc.documentElement;
  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";

  const pane = (): ChatPaneElement | null =>
    (deps.doc.querySelector("openclaw-chat-pane[active]") as ChatPaneElement | null) ||
    (deps.doc.querySelector("openclaw-chat-pane") as ChatPaneElement | null);

  const el = (tag: string, cls?: string, text?: string): HTMLElement => {
    const node = deps.doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  };

  function normalize(raw: string): URL | null {
    let parsed: URL;
    try {
      parsed = new URL(raw.replace(/[.,;:!?。，；：]+$/u, ""));
    } catch {
      return null;
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      return null;
    }
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    if (Number(port) < 1 || Number(port) > 65535 || BLOCKED_PORTS.has(port)) {
      return null;
    }
    if (parsed.hostname === "0.0.0.0" || parsed.hostname === "[::]") {
      parsed.hostname = "127.0.0.1";
    }
    const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
    const loc = deps.win.location;
    if (LOOPBACK.test(loc.hostname) && LOOPBACK.test(parsed.hostname) && parsed.port === loc.port) {
      return null;
    }
    parsed.hash = "";
    return parsed;
  }

  const found = new WeakMap<MetrePreviewMessage, URL[]>();
  function fromResult(item: MetrePreviewMessage): URL[] {
    const cached = found.get(item);
    if (cached) {
      return cached;
    }
    const text = textOf(item).replace(/\u001b\[[0-9;]*m/g, "");
    const list: URL[] = [];
    const push = (parsed: URL | null): void => {
      if (parsed && !list.some((u) => u.href === parsed.href)) {
        list.push(parsed);
      }
    };
    for (const match of text.matchAll(URL_RE)) {
      push(normalize(match[0]));
    }
    for (const match of text.matchAll(SERVING_RE)) {
      push(normalize(`http://127.0.0.1:${match[1]}/`));
    }
    found.set(item, list);
    return list;
  }

  function urlsFor(history: readonly MetrePreviewMessage[], index: number): URL[] {
    let start = index;
    for (; start > 0; start--) {
      const item = history[start - 1];
      if (item?.role === "user" && textOf(item).trim() && !INTERNAL.test(textOf(item))) {
        break;
      }
    }
    const urls: URL[] = [];
    for (let i = start; i <= index; i++) {
      const item = history[i];
      if (!item || !/^toolresult$/i.test(String(item.role || ""))) {
        continue;
      }
      for (const url of fromResult(item)) {
        if (!urls.some((u) => u.href === url.href)) {
          urls.push(url);
        }
      }
    }
    return urls.slice(0, MAX_CHIPS);
  }

  function label(url: URL): string {
    const rest = (url.pathname === "/" ? "" : url.pathname) + url.search;
    if (rest.length <= 20) {
      return url.host + rest;
    }
    const first = url.pathname.split("/").filter(Boolean)[0] || "";
    return url.host + (first && first.length <= 16 ? `/${first}/…` : "/…");
  }

  function groupIndex(group: Element, history: readonly MetrePreviewMessage[]): number {
    const bubbles = Array.from(
      group.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]"),
    );
    const last = bubbles.at(-1);
    if (!last) {
      return -1;
    }
    const item = findMessageForId(String(last.dataset.messageId || ""), history);
    return item ? history.indexOf(item) : -1;
  }

  function buildRow(urls: readonly URL[]): HTMLElement {
    const row = el("div", "pk-mprev-row");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "预览本地服务");
    row.append(el("span", "pk-mprev-row__label", "预览"));
    for (const url of urls) {
      const chip = el("a", "pk-mprev-chip") as HTMLAnchorElement;
      chip.href = url.href;
      chip.title = `在内置浏览器里打开 ${url.href}`;
      chip.setAttribute("aria-label", `预览 ${url.href}`);
      chip.append(el("span", "pk-mprev-chip__dot"), el("span", "pk-mprev-chip__text", label(url)));
      row.append(chip);
    }
    return row;
  }

  function paint(): void {
    const p = pane();
    const history = p?.state?.chatMessages;
    if (!Array.isArray(history) || !history.length) {
      return;
    }
    for (const group of p!.querySelectorAll(".chat-group.assistant")) {
      const index = groupIndex(group, history);
      const urls = index < 0 ? [] : urlsFor(history, index);
      const old = group.querySelector(".pk-mprev-row") as HTMLElement | null;
      const signature = urls.map((u) => u.href).join("|");
      if (!urls.length) {
        old?.remove();
        continue;
      }
      if (old?.dataset.pkPreview === signature) {
        continue;
      }
      const row = buildRow(urls);
      row.dataset.pkPreview = signature;
      if (old) {
        old.replaceWith(row);
        continue;
      }
      const footer = group.querySelector(".chat-group-footer");
      if (footer) {
        footer.before(row);
      } else {
        (group.querySelector(".chat-group-messages") || group).append(row);
      }
    }
  }

  const restore = (): void => {
    for (const row of deps.doc.querySelectorAll(".pk-mprev-row")) {
      row.remove();
    }
  };

  function openUrl(href: string): string {
    const mac = deps.macAppBrowser;
    if (mac) {
      mac.postMessage({ action: "open", url: href });
      return "app-browser";
    }
    const api = deps.windowsApi;
    if (root.dataset.pinkiePlatform === "windows") {
      if (typeof api?.browser_workspace === "function") {
        api.browser_workspace({ action: "open", url: href });
        return "app-browser";
      }
      if (typeof api?.open_external === "function") {
        api.open_external(href);
        return "system-browser";
      }
    }
    deps.win.open(href, "_blank", "noopener");
    return "tab";
  }

  function onDocumentClick(event: MouseEvent): void {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !isMetre()
    ) {
      return;
    }
    const target = event.target as HTMLElement | null;
    const chip = target?.closest?.(".pk-mprev-chip[href]") as HTMLAnchorElement | null;
    if (!chip) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    openUrl(chip.href);
  }

  let frame = 0;
  const tick = (): void => {
    frame = 0;
    if (isMetre()) {
      paint();
    } else if (deps.doc.querySelector(".pk-mprev-row")) {
      restore();
    }
  };
  const schedule = (): void => {
    if (!frame) {
      frame = deps.requestAnimationFrame(tick);
    }
  };

  let started = false;
  let watchHandle: { disconnect: () => void } | void;
  let generation = 0;

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    deps.doc.addEventListener("click", onDocumentClick, true);
    // Older watchers may not provide a disconnect handle. A callback from
    // a previous start must stay inactive even if this instance restarts.
    const current = ++generation;
    watchHandle = deps.domWatch?.watch(
      ".chat-group.assistant",
      () => {
        if (started && current === generation) {
          schedule();
        }
      },
      { immediate: true },
    );
    deps.win.addEventListener("laolao:modechange", schedule);
    deps.win.addEventListener("pinkie:session-selected", schedule);
  }

  function dispose(): void {
    if (!started) {
      return;
    }
    started = false;
    watchHandle?.disconnect();
    watchHandle = undefined;
    deps.doc.removeEventListener("click", onDocumentClick, true);
    deps.win.removeEventListener("laolao:modechange", schedule);
    deps.win.removeEventListener("pinkie:session-selected", schedule);
    if (frame) {
      deps.cancelAnimationFrame(frame);
      frame = 0;
    }
    restore();
  }

  return Object.freeze({
    start,
    dispose,
    normalize,
    urlsFor,
    paint,
    openUrl,
  });
}
