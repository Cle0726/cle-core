/**
 * Native Study Desk isolated conversation controller
 * (migrated from `laolao-study-desk-conversation.js`).
 *
 * Strictly uses `agent:learning:desk-chat:*` sessions and never shares or reads
 * ordinary chat sessions. Zero `MutationObserver`, zero `window.__*` globals.
 */
import { appendDeskParagraph } from "./conversation-paragraph.ts";
import type { StudyDeskHostBridge } from "./types.ts";

export interface DeskInlineCardRef {
  v: 1;
  kind: string;
  id: string;
  sessionKey: string;
  title?: string;
  revision?: number;
  [key: string]: unknown;
}

export interface DeskChatMessage {
  id?: string;
  messageId?: string;
  role: string;
  content?: string | Array<{ type?: string; text?: string }>;
  text?: string;
  timestamp?: number | string;
  at?: number | string;
  createdAt?: number | string;
  sessionKey?: string;
  partial?: boolean;
  inline?: unknown;
  details?: unknown;
  value?: unknown;
  result?: unknown;
  cards?: unknown;
  [key: string]: unknown;
}

export interface DeskChatSlotElement extends HTMLDivElement {
  pinkieLearningSession?: string;
  pinkieLearningCards?: DeskInlineCardRef[];
}

export interface DeskConversationState {
  messages: DeskChatMessage[];
  draft: string;
  loaded: boolean;
  loading: Promise<void> | null;
  running: boolean;
  runId: string | null;
  started: number;
  draftRevision: number;
  error?: string;
}

export interface DeskConversationControllerOptions {
  desk: () => StudyDeskHostBridge | null | undefined;
  isSplitOpen?: () => boolean;
  openSplit?: () => void;
  closeSplit?: () => void;
  bindDeskCards?: (
    slot: DeskChatSlotElement,
    cards: DeskInlineCardRef[],
    sessionKey: string,
  ) => void;
  mountLearningInline?: (ref: DeskInlineCardRef, slot: DeskChatSlotElement) => void;
  document?: Document;
  window?: Window;
  now?: () => number;
  randomId?: () => string;
}

export interface DeskConversationController {
  active: () => boolean;
  sessionKey: () => string;
  open: () => HTMLElement | null;
  send: (text: string) => Promise<Record<string, unknown> | undefined>;
  retry: (id: string) => Promise<Record<string, unknown>>;
  sync: () => void;
  root: () => HTMLElement | null;
  thread: () => HTMLDivElement | null;
  focus: () => void;
  reload: () => Promise<void> | undefined;
  mountFullView: (host: HTMLElement) => { unmount: () => void };
  destroy: () => void;
}

export function extractDeskMessageText(message: DeskChatMessage | null | undefined): string {
  if (!message) {
    return "";
  }
  if (typeof message.content === "string") {
    return message.content;
  }
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part?.type === "text")
      .map((part) => part.text ?? "")
      .join("\n");
  }
  return String(message.text ?? "");
}

export function extractDeskMessageTimestamp(message: DeskChatMessage): number {
  const raw = message.timestamp ?? message.at ?? message.createdAt;
  const num = Number(raw);
  if (Number.isFinite(num) && raw !== "" && raw !== null && raw !== undefined) {
    return num < 1e11 ? num * 1000 : num;
  }
  return Date.parse(String(raw ?? "")) || 0;
}

export function extractDeskInlineReferences(
  message: unknown,
  expectedSessionKey: string,
): DeskInlineCardRef[] {
  const refs: DeskInlineCardRef[] = [];
  const seen = new Set<string>();
  const visit = (value: unknown, depth = 0): void => {
    if (!value || depth > 6) {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, depth + 1);
      }
      return;
    }
    if (typeof value === "string") {
      if (value.length < 200_000 && /"(?:inline|kind)"/.test(value)) {
        try {
          const stripped = value.replace(/^```(?:json)?\s*|\s*```$/g, "");
          visit(JSON.parse(stripped), depth + 1);
        } catch {
          // ignore non-JSON prose
        }
      }
      return;
    }
    if (typeof value !== "object") {
      return;
    }
    const rec = value as Record<string, unknown>;
    if (
      rec.v === 1 &&
      typeof rec.kind === "string" &&
      typeof rec.id === "string" &&
      rec.id &&
      rec.sessionKey === expectedSessionKey
    ) {
      const dedupeKey = `${rec.kind}:${rec.id}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        refs.push(rec as unknown as DeskInlineCardRef);
      }
      return;
    }
    for (const field of ["inline", "details", "value", "result", "content", "text", "cards"]) {
      if (rec[field]) {
        visit(rec[field], depth + 1);
      }
    }
  };
  visit(message);
  return refs;
}

export function createDeskConversationController(
  options: DeskConversationControllerOptions,
): DeskConversationController {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const docEl = doc.documentElement;
  const now = options.now ?? (() => Date.now());
  const randomId =
    options.randomId ??
    (() =>
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${now()}-${Math.random().toString(16).slice(2)}`);

  const states = new Map<string, DeskConversationState>();

  let panel: HTMLElement | null = null;
  let thread: HTMLDivElement | null = null;
  let input: HTMLTextAreaElement | null = null;
  let status: HTMLParagraphElement | null = null;
  let sendButton: HTMLButtonElement | null = null;
  let stopButton: HTMLButtonElement | null = null;
  let fullHost: HTMLElement | null = null;
  let currentKey = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  };

  const sessionKey = (): string => options.desk()?.conversationKey?.() ?? "";

  const active = (): boolean =>
    Boolean(
      panel?.isConnected &&
      !panel.hidden &&
      docEl.dataset.pinkieStudyDesk === "desk" &&
      docEl.dataset.laolaoMode === "learning",
    );

  const getState = (): DeskConversationState => {
    const k = sessionKey();
    let existing = states.get(k);
    if (!existing) {
      existing = {
        messages: [],
        draft: "",
        loaded: false,
        loading: null,
        running: false,
        runId: null,
        started: 0,
        draftRevision: 0,
      };
      states.set(k, existing);
    }
    return existing;
  };

  const request = <T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<T> => {
    const k = sessionKey();
    if (!k.startsWith("agent:learning:desk-chat:")) {
      throw new Error("学习台对话还没有准备好");
    }
    const d = options.desk();
    if (!d) {
      throw new Error("学习台尚未挂载");
    }
    return d.request<T>(method, { ...params, sessionKey: k }, timeoutMs);
  };

  function renderInline(host: HTMLElement, text: string): void {
    const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    let at = 0;
    for (const match of text.matchAll(re)) {
      const idx = match.index ?? 0;
      host.append(doc.createTextNode(text.slice(at, idx)));
      if (match[1]) {
        host.append(el("strong", "", match[1]));
      } else if (match[2]) {
        host.append(el("code", "", match[2]));
      } else {
        const anchor = el("a", "", match[3]);
        anchor.href = match[4];
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        host.append(anchor);
      }
      at = idx + match[0].length;
    }
    host.append(doc.createTextNode(text.slice(at)));
  }

  function renderMarkup(host: HTMLElement, text: string): void {
    for (const [i, part] of String(text)
      .split(/```[^\n]*\n([\s\S]*?)```/g)
      .entries()) {
      if (i % 2 === 1) {
        const pre = el("pre");
        pre.append(el("code", "", part));
        host.append(pre);
        continue;
      }
      for (const line of part.split("\n")) {
        appendDeskParagraph(host, line, renderInline);
      }
    }
  }

  function render(): void {
    if (!panel || !thread || !status || !sendButton || !stopButton || !input) {
      return;
    }
    if (currentKey !== sessionKey()) {
      return;
    }
    const s = getState();
    const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 100;
    thread.replaceChildren();
    if (!s.messages.length && !s.loading) {
      thread.append(el("p", "pk-chat-empty", "接着问碧琪，或者带着左页的考点来聊。"));
    }
    for (const [i, message] of s.messages.entries()) {
      const text = extractDeskMessageText(message);
      const refs = extractDeskInlineReferences(message, sessionKey());
      if (
        !["user", "assistant", "toolResult", "tool"].includes(message.role) ||
        (!text.trim() && !refs.length)
      ) {
        continue;
      }
      if (
        message.role === "user" &&
        /^\[\[CLEKK_LEARNING_(?:START|ANSWER|NEXT|BATCH)_V1\]\]/.test(text)
      ) {
        continue;
      }
      if (["toolResult", "tool"].includes(message.role) && !refs.length) {
        continue;
      }
      const group = el("article", `chat-group ${message.role === "user" ? "user" : "assistant"}`);
      const bubble = el("div", "chat-bubble");
      bubble.dataset.messageId = String(
        message.id ??
          message.messageId ??
          `${message.role}-${extractDeskMessageTimestamp(message)}-${i}`,
      );
      bubble.dataset.messageText = text;
      if (message.partial) {
        bubble.classList.add("streaming");
      }
      if (!["toolResult", "tool"].includes(message.role)) {
        renderMarkup(bubble, text);
      }
      for (const ref of refs) {
        const slot = el("div") as DeskChatSlotElement;
        slot.dataset.pinkieLearningSlot = `desk-${i}`;
        slot.pinkieLearningSession = sessionKey();
        slot.pinkieLearningCards = [ref];
        bubble.append(slot);
        if (["desk_card", "desk_receipt", "desk_plan"].includes(ref.kind)) {
          options.bindDeskCards?.(slot, [ref], sessionKey());
        } else {
          options.mountLearningInline?.(ref, slot);
        }
      }
      group.append(bubble);
      thread.append(group);
    }
    if (s.running) {
      thread.append(el("p", "pk-chat-working", "碧琪在想…"));
    }
    status.textContent = s.error ?? "";
    sendButton.disabled = s.running || !input.value.trim();
    stopButton.hidden = !s.running;
    if (nearBottom) {
      thread.scrollTop = thread.scrollHeight;
    }
    win.dispatchEvent(new Event("pinkie:desk-conversation-rendered"));
  }

  function loadHistory(config: { force?: boolean } = {}): Promise<void> | undefined {
    const k = sessionKey();
    const s = getState();
    if (s.loading) {
      return s.loading;
    }
    if (s.loaded && !config.force) {
      return undefined;
    }
    let promise: Promise<{ messages?: DeskChatMessage[] }>;
    try {
      promise = request<{ messages?: DeskChatMessage[] }>("chat.history", { limit: 200 });
    } catch (error) {
      s.error = `对话暂时没读到：${error instanceof Error ? error.message : String(error)}`;
      render();
      return undefined;
    }
    s.loading = promise
      .then((result) => {
        if (k !== sessionKey()) {
          return;
        }
        const messages = (result.messages ?? []).filter((m) => !m.sessionKey || m.sessionKey === k);
        s.messages = messages;
        s.loaded = true;
        s.error = "";
        if (
          s.running &&
          messages.some(
            (m) =>
              m.role === "assistant" &&
              extractDeskMessageTimestamp(m) >= s.started &&
              extractDeskMessageText(m).trim(),
          )
        ) {
          s.running = false;
        }
      })
      .catch((error: unknown) => {
        if (k === sessionKey()) {
          s.error = `对话暂时没读到：${error instanceof Error ? error.message : String(error)}`;
        }
      })
      .finally(() => {
        s.loading = null;
        if (k === sessionKey()) {
          render();
        }
      });
    return s.loading;
  }

  function clearFallback(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function scheduleFallback(): void {
    clearFallback();
    if (!active() || !getState().running) {
      return;
    }
    timer = setTimeout(() => {
      if (!active()) {
        return;
      }
      const s = getState();
      if (now() - s.started > 180_000) {
        s.running = false;
        s.error = "还没收到完整回复，可以稍后重试。";
        render();
        return;
      }
      void Promise.resolve(loadHistory({ force: true })).finally(() => {
        scheduleFallback();
      });
    }, 2200);
  }

  function ensure(): void {
    if (panel) {
      return;
    }
    panel = el("aside", "pk-ink pk-study-chat");
    panel.id = "pinkie-desk-chat";
    panel.setAttribute("aria-label", "学习台独立对话");
    panel.hidden = true;
    const head = el("header", "pk-chat-head");
    const label = el("span", "", "学习台对话");
    const exit = el("button", "", "回普通聊天");
    exit.type = "button";
    exit.addEventListener("click", () => options.desk()?.go("chat"));
    head.append(label, exit);

    thread = el("div", "chat-thread pk-chat-thread");
    thread.setAttribute("role", "log");
    thread.setAttribute("aria-label", "学习台聊天记录");
    thread.tabIndex = 0;

    const composer = el("form", "pk-chat-compose");
    const mark = el("span", "pk-chat-pencil");
    const pencilIcon = options.desk()?.icon?.("pencil", { size: "xs" });
    if (pencilIcon) {
      mark.append(pencilIcon);
    }
    input = el("textarea");
    input.rows = 1;
    input.placeholder = "接着问碧琪…";
    input.setAttribute("aria-label", "学习台聊天输入");

    sendButton = el("button", "pk-chat-send", "发送");
    sendButton.type = "submit";
    sendButton.disabled = true;

    stopButton = el("button", "pk-chat-stop", "停止");
    stopButton.type = "button";
    stopButton.hidden = true;
    stopButton.addEventListener("click", () => {
      const s = getState();
      void request("chat.abort", { runId: s.runId })
        .then(() => {
          s.running = false;
          s.error = "已停止";
          clearFallback();
          render();
        })
        .catch((error: unknown) => {
          s.error = error instanceof Error ? error.message : String(error);
          render();
        });
    });

    input.addEventListener("input", () => {
      if (!input || !sendButton) {
        return;
      }
      const s = getState();
      s.draftRevision++;
      s.draft = input.value;
      sendButton.disabled = s.running || !input.value.trim();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (sendButton && !sendButton.disabled) {
          composer.requestSubmit();
        }
      }
    });
    composer.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input?.value.trim() ?? "";
      if (text && !getState().running) {
        void send(text).catch(() => {});
      }
    });

    const closeBtn = el("button", "pk-chat-fold", "⌘J 收起");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => options.closeSplit?.());
    composer.append(mark, input, sendButton, stopButton, closeBtn);

    status = el("p", "pk-chat-status");
    status.setAttribute("role", "status");
    panel.append(head, thread, status, composer);
    doc.body.append(panel);
  }

  function sync(): void {
    ensure();
    if (!panel || !input) {
      return;
    }
    const shown =
      docEl.dataset.pinkieStudyDesk === "desk" &&
      Boolean(doc.getElementById("pinkie-study-desk")) &&
      docEl.dataset.laolaoMode === "learning";
    const full = Boolean(fullHost?.isConnected);
    const side = shown && Boolean(options.isSplitOpen?.());
    if (!shown || (!full && !side)) {
      panel.hidden = true;
      clearFallback();
      docEl.removeAttribute("data-pinkie-desk-chat-active");
      return;
    }
    const parent = full && fullHost ? fullHost : doc.body;
    if (panel.parentElement !== parent) {
      parent.append(panel);
    }
    panel.hidden = false;
    panel.classList.toggle("is-side", !full);
    docEl.setAttribute("data-pinkie-desk-chat-active", "");
    if (currentKey !== sessionKey()) {
      currentKey = sessionKey();
      input.value = getState().draft;
      render();
    }
    void loadHistory();
    scheduleFallback();
    win.dispatchEvent(new Event("pinkie:desk-conversation-ready"));
  }

  function open(): HTMLElement | null {
    const d = options.desk();
    if (docEl.dataset.pinkieStudyDesk !== "desk" && d) {
      const deskView = d.local?.()?.deskView;
      d.go(deskView === "deskchat" ? "today" : deskView || "today");
    }
    if (!fullHost?.isConnected) {
      options.openSplit?.();
    }
    sync();
    return panel;
  }

  async function send(text: string): Promise<Record<string, unknown> | undefined> {
    if (!String(text).trim()) {
      return undefined;
    }
    open();
    await loadHistory();
    const k = sessionKey();
    const s = getState();
    if (s.running) {
      throw new Error("等碧琪说完，或先点停止");
    }
    const message = String(text).trim();
    const id = randomId();
    const draftRevision = s.draftRevision;
    s.started = now();
    s.error = "";
    s.running = true;
    s.runId = null;
    s.draft = "";
    if (input) {
      input.value = "";
    }
    s.messages.push({
      id: `desk-user-${id}`,
      role: "user",
      content: message,
      timestamp: s.started,
    });
    render();
    try {
      const result = await request<{ runId?: string }>(
        "chat.send",
        { message, idempotencyKey: id },
        30_000,
      );
      if (k !== sessionKey()) {
        return result;
      }
      s.runId = result.runId ?? id;
      scheduleFallback();
      return result;
    } catch (error) {
      if (k === sessionKey()) {
        s.running = false;
        s.error = `发送失败：${error instanceof Error ? error.message : String(error)}`;
        if (s.draftRevision === draftRevision) {
          s.draft = message;
          if (input) {
            input.value = message;
          }
        }
        render();
      }
      throw error;
    }
  }

  async function retry(id: string): Promise<Record<string, unknown>> {
    open();
    const result = await request<{
      current?: { id: string };
      activity?: { id: string };
      revision?: number;
    }>("pinkie.learning.attempts.retry", { id });
    const activity = result.current ?? result.activity;
    if (activity) {
      getState().messages.push({
        role: "assistant",
        id: `desk-retry-${activity.id}`,
        timestamp: now(),
        inline: {
          v: 1,
          kind: "quiz",
          id: activity.id,
          sessionKey: sessionKey(),
          revision: result.revision ?? 0,
        },
      });
      render();
    }
    return result;
  }

  const onGatewayEvent = (event: Event): void => {
    const detail = (event as CustomEvent<{ event?: string; payload?: Record<string, unknown> }>)
      .detail;
    const payload = detail?.payload;
    if (detail?.event !== "chat" || payload?.sessionKey !== sessionKey()) {
      return;
    }
    const s = getState();
    const runId = typeof payload.runId === "string" ? payload.runId : undefined;
    if (runId && s.runId && runId !== s.runId) {
      return;
    }
    if (payload.message && typeof payload.message === "object") {
      const msgObj = payload.message as DeskChatMessage;
      const m: DeskChatMessage = {
        ...msgObj,
        role: "assistant",
        id: msgObj.id ?? `desk-run-${runId ?? ""}`,
        partial: payload.state === "delta",
      };
      const oldIdx = s.messages.findIndex((x) => x.id === m.id);
      if (oldIdx >= 0) {
        s.messages[oldIdx] = m;
      } else {
        s.messages.push(m);
      }
    }
    if (
      typeof payload.state === "string" &&
      ["final", "error", "aborted"].includes(payload.state)
    ) {
      s.running = false;
      clearFallback();
      s.error = payload.state === "error" ? String(payload.errorMessage ?? "回复暂时中断了") : "";
      if (active()) {
        void loadHistory({ force: true });
      }
    }
    render();
  };

  const onSync = (): void => sync();
  const onUnmount = (): void => {
    if (panel) {
      panel.hidden = true;
    }
    fullHost = null;
    clearFallback();
    docEl.removeAttribute("data-pinkie-desk-chat-active");
  };
  const onVisibilityChange = (): void => {
    if (doc.hidden) {
      clearFallback();
    } else {
      sync();
    }
  };

  win.addEventListener("pinkie:gateway-event", onGatewayEvent);
  for (const name of [
    "pinkie:study-desk-view",
    "pinkie:study-desk-mounted",
    "pinkie:session-selected",
    "pinkie:desk-split-changed",
  ]) {
    win.addEventListener(name, onSync);
  }
  win.addEventListener("pinkie:study-desk-unmount", onUnmount);
  doc.addEventListener("visibilitychange", onVisibilityChange);

  function mountFullView(host: HTMLElement): { unmount: () => void } {
    fullHost = host;
    host.classList.add("pk-chat-page");
    sync();
    return {
      unmount() {
        fullHost = null;
        sync();
      },
    };
  }

  options.desk()?.registerView?.("deskchat", {
    title: "学习台对话",
    mount: mountFullView,
  });

  sync();

  function destroy(): void {
    clearFallback();
    win.removeEventListener("pinkie:gateway-event", onGatewayEvent);
    for (const name of [
      "pinkie:study-desk-view",
      "pinkie:study-desk-mounted",
      "pinkie:session-selected",
      "pinkie:desk-split-changed",
    ]) {
      win.removeEventListener(name, onSync);
    }
    win.removeEventListener("pinkie:study-desk-unmount", onUnmount);
    doc.removeEventListener("visibilitychange", onVisibilityChange);
    docEl.removeAttribute("data-pinkie-desk-chat-active");
    panel?.remove();
    panel = null;
    thread = null;
    input = null;
    status = null;
    sendButton = null;
    stopButton = null;
    fullHost = null;
  }

  return {
    active,
    sessionKey,
    open,
    send,
    retry,
    sync,
    root: () => panel,
    thread: () => thread,
    focus: () => {
      open();
      input?.focus();
    },
    reload: () => loadHistory({ force: true }),
    mountFullView,
    destroy,
  };
}
