/**
 * K6 metre-queue: compact "待发送" queued-message strip for Metre mode,
 * ported 1:1 from super-pinkie `ui/injections/laolao-metre-queue.js`.
 *
 * Styles and the `pk-mq-born` animation hook already live in
 * `styles/chat/metre-display.css` and the Metre skin. Reads `pane.state.chatQueue`,
 * delegates removal to `removeQueuedMessage`, editing to `handleChatDraftChange`,
 * and steering to the legacy or registered native queue controller. Only active when
 * `html[data-laolao-mode="metre"]` is set; adds no polling timer or MutationObserver.
 */

import { stripMentionRefs } from "../../../../src/shared/chat-mention-refs.js";
import { draftFromSentText } from "../../pages/chat/mention-draft.ts";
import { steerQueuedFromMetre } from "../../pages/chat/queue-steer-native.ts";

export interface MetreQueueItem {
  id: string;
  sessionKey?: string;
  text?: string;
  message?: string;
  attachments?: unknown[];
  kind?: string;
  sendState?: string;
}

export interface MetreQueuePaneState {
  sessionKey?: string;
  chatQueue?: MetreQueueItem[];
  chatMessage?: string;
  removeQueuedMessage?: (id: string) => void;
  handleChatDraftChange?: (text: string) => void;
  requestUpdate?: () => void;
}

export interface MetreQueuePaneLike extends HTMLElement {
  active?: boolean;
  state?: MetreQueuePaneState;
  controller?: Partial<MetreQueuePaneState>;
  removeQueuedMessage?: (id: string) => void;
  handleChatDraftChange?: (text: string) => void;
  requestUpdate?: () => void;
}

export interface QueueSteerApi {
  steerQueued?: (
    pane: MetreQueuePaneLike,
    id: string,
    options?: { automatic?: boolean },
  ) => unknown;
}

export type MetreQueueAction = "toggle" | "clear" | "up" | "down" | "edit" | "steer" | "remove";

export interface MetreQueueApi {
  render: (force?: boolean) => void;
  act: (kind: string, id?: string) => void;
}

export interface MetreQueueController extends MetreQueueApi {
  attach: () => void;
  dispose: () => void;
}

export interface CreateMetreQueueOptions {
  doc?: Document;
  win?: Window;
  raf?: (callback: FrameRequestCallback) => number;
}

const STATE_LABEL: Record<string, string> = {
  steered: "确认追加中",
  unconfirmed: "送达待确认",
  failed: "发送失败",
};

export function itemsForSession(pane: MetreQueuePaneLike | null): MetreQueueItem[] {
  const queue = pane?.state?.chatQueue;
  if (!Array.isArray(queue)) {
    return [];
  }
  const activeSession = pane?.state?.sessionKey;
  return queue.filter(
    (item) =>
      Boolean(item) && (!item.sessionKey || !activeSession || item.sessionKey === activeSession),
  );
}

export function queueItemText(item: MetreQueueItem): string {
  const normalized = stripMentionRefs(String(item.text ?? item.message ?? ""))
    .replace(/\s+/g, " ")
    .trim();
  if (normalized) {
    return normalized;
  }
  return item.attachments?.length ? "（附件）" : "（空）";
}

export function clipQueueText(text: string, maxChars: number): string {
  const chars = [...text];
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}…` : text;
}

export function queueItemTag(item: MetreQueueItem): string {
  const key = item.kind === "steered" ? "steered" : (item.sendState ?? "");
  return STATE_LABEL[key] ?? "";
}

function escapeAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function resolveMethod<K extends "removeQueuedMessage" | "handleChatDraftChange">(
  pane: MetreQueuePaneLike | null,
  name: K,
): ((arg: string) => void) | null {
  for (const owner of [pane?.state, pane, pane?.controller]) {
    const candidate = owner?.[name];
    if (typeof candidate === "function") {
      return candidate.bind(owner) as (arg: string) => void;
    }
  }
  return null;
}

export function createMetreQueue(options: CreateMetreQueueOptions = {}): MetreQueueController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const raf =
    options.raf ??
    ((cb: FrameRequestCallback) =>
      typeof win.requestAnimationFrame === "function"
        ? win.requestAnimationFrame(cb)
        : Number(win.setTimeout(() => cb(0), 0)));

  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const findPane = (): MetreQueuePaneLike | null => {
    const panes = Array.from(doc.querySelectorAll<MetreQueuePaneLike>("openclaw-chat-pane"));
    return (
      panes.find((pane) => pane.active === true) ??
      panes.find((pane) => pane.active === undefined && pane.hasAttribute("active")) ??
      (panes.length === 1 && panes[0].active === undefined ? panes[0] : null)
    );
  };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  };
  const repaint = (pane: MetreQueuePaneLike | null) => {
    pane?.state?.requestUpdate?.();
    pane?.requestUpdate?.();
  };

  let open = false;
  let signature = "";
  let attached = false;
  let disposed = false;
  let renderedState: MetreQueuePaneState | undefined;
  let renderedSessionKey: string | undefined;
  let renderedHost: HTMLElement | null = null;
  let renderedBox: HTMLElement | null = null;
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  function removeItem(pane: MetreQueuePaneLike, id: string): void {
    const native = resolveMethod(pane, "removeQueuedMessage");
    if (native) {
      native(id);
      return;
    }
    pane
      .querySelector<HTMLElement>(
        `.chat-queue__item[data-pinkie-queue-id="${escapeAttrValue(id)}"] .chat-queue__remove`,
      )
      ?.click();
  }

  function makeButton(
    label: string,
    kind: MetreQueueAction,
    id = "",
    glyph = label,
    disabled = false,
  ): HTMLButtonElement {
    const btn = el("button", `pk-mq__btn pk-mq__btn--${kind}`, glyph);
    btn.type = "button";
    btn.dataset.act = kind;
    btn.dataset.id = id;
    btn.setAttribute("aria-label", label);
    btn.dataset.pinkieTooltip = label;
    btn.disabled = disabled;
    return btn;
  }

  function place(host: HTMLElement, pane: MetreQueuePaneLike): void {
    const comp = pane.querySelector<HTMLElement>(".agent-chat__composer-combobox");
    const ta = comp?.querySelector<HTMLTextAreaElement>("textarea");
    if (!comp || !ta) {
      return;
    }
    const c = comp.getBoundingClientRect();
    const t = ta.getBoundingClientRect();
    host.style.setProperty("--pk-mq-w", `${Math.round(c.width)}px`);
    host.style.setProperty("--pk-mq-pad", `${Math.max(8, Math.round(t.left - c.left) - 1)}px`);
    const gap = Math.round(c.top - host.getBoundingClientRect().bottom);
    const mb = Number.parseFloat(host.style.getPropertyValue("--pk-mq-mb")) || 0;
    if (gap !== 0 && Math.abs(gap) < 80) {
      host.style.setProperty("--pk-mq-mb", `${mb - gap}px`);
    }
    root.style.setProperty("--pk-mq-h", `${Math.round(host.getBoundingClientRect().height)}px`);
  }

  const clearRendered = () => {
    renderedBox?.remove();
    if (renderedHost) {
      for (const name of ["--pk-mq-w", "--pk-mq-pad", "--pk-mq-mb"]) {
        renderedHost.style.removeProperty(name);
      }
      root.style.removeProperty("--pk-mq-h");
    }
    renderedHost = null;
    renderedBox = null;
    renderedState = undefined;
    renderedSessionKey = undefined;
    signature = "";
  };

  function render(force = false): void {
    if (disposed) {
      return;
    }
    const pane = findPane();
    const host = pane?.querySelector<HTMLElement>(".chat-queue");
    if (!isMetre() || !pane || !host) {
      clearRendered();
      return;
    }
    if (
      renderedHost !== null &&
      (renderedHost !== host ||
        renderedState !== pane.state ||
        renderedSessionKey !== pane.state?.sessionKey)
    ) {
      clearRendered();
      open = false;
    }
    const list = itemsForSession(pane);
    let box = host.querySelector<HTMLElement>(":scope > .pk-mq");
    if (!list.length) {
      clearRendered();
      box?.remove();
      return;
    }
    const nextSig = JSON.stringify([
      open,
      list.map((q) => [q.id, queueItemText(q), queueItemTag(q)]),
    ]);
    if (box && nextSig === signature && !force) {
      return;
    }
    signature = nextSig;
    if (!box) {
      box = el("div", "pk-mq");
      box.setAttribute("role", "region");
      box.setAttribute("aria-label", "待发送");
      host.prepend(box);
    }
    renderedHost = host;
    renderedBox = box;
    renderedState = pane.state;
    renderedSessionKey = pane.state?.sessionKey;
    const expanded = open && list.length > 0;
    box.dataset.open = String(expanded);
    const bar = el("div", "pk-mq__bar");
    bar.append(el("span", "pk-mq__count", `待发送 ${list.length}`));
    if (!expanded && list[0]) {
      bar.append(
        el("span", "pk-mq__sep", "·"),
        el("span", "pk-mq__peek", clipQueueText(queueItemText(list[0]), 30)),
      );
    } else {
      bar.append(el("span", "pk-mq__peek"));
    }
    const toggle = makeButton(expanded ? "收起" : "展开", "toggle");
    toggle.setAttribute("aria-expanded", String(expanded));
    bar.append(toggle, makeButton("全部清掉", "clear"));

    const parts: HTMLElement[] = [bar];
    if (expanded) {
      const ol = el("ol", "pk-mq__list");
      list.forEach((q, idx) => {
        const li = el("li", "pk-mq__row");
        li.dataset.id = q.id;
        if (q.sendState) {
          li.dataset.state = q.sendState;
        }
        li.append(el("span", "pk-mq__text", queueItemText(q)));
        const tag = queueItemTag(q);
        if (tag) {
          li.append(el("span", "pk-mq__tag", tag));
        }
        const acts = el("span", "pk-mq__acts");
        acts.append(
          makeButton("上移", "up", q.id, "↑", idx === 0),
          makeButton("下移", "down", q.id, "↓", idx === list.length - 1),
          makeButton("编辑（放回输入框）", "edit", q.id, "编辑"),
          makeButton("现在插话发出去", "steer", q.id, "插话", q.kind === "steered"),
          makeButton("删除", "remove", q.id, "×"),
        );
        li.append(acts);
        ol.append(li);
      });
      parts.push(ol);
    }
    box.replaceChildren(...parts);
    place(host, pane);
  }

  function act(kind: string, id = ""): void {
    const pane = findPane();
    if (disposed || !isMetre() || !pane?.state) {
      return;
    }
    const list = itemsForSession(pane);
    const idx = list.findIndex((q) => q.id === id);
    if (kind === "toggle") {
      open = !open;
    } else if (kind === "clear") {
      for (const q of list) {
        removeItem(pane, q.id);
      }
    } else if (idx < 0) {
      return;
    } else if (kind === "up" || kind === "down") {
      const targetIdx = kind === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= list.length || !Array.isArray(pane.state.chatQueue)) {
        return;
      }
      const all = [...pane.state.chatQueue];
      const a = all.indexOf(list[idx]);
      const b = all.indexOf(list[targetIdx]);
      if (a >= 0 && b >= 0) {
        [all[a], all[b]] = [all[b], all[a]];
        pane.state.chatQueue = all;
      }
    } else if (kind === "edit") {
      const text = draftFromSentText(
        String(list[idx].text ?? list[idx].message ?? ""),
        pane.state.sessionKey ?? "",
        win,
      );
      removeItem(pane, id);
      const setDraft = resolveMethod(pane, "handleChatDraftChange");
      if (setDraft) {
        setDraft(text);
      } else {
        pane.state.chatMessage = text;
      }
      raf(() => {
        pane.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea")?.focus();
      });
    } else if (kind === "steer") {
      const state = pane.state;
      const sessionKey = state.sessionKey;
      void steerQueuedFromMetre(pane, id, win).then(() => {
        if (
          attached &&
          isMetre() &&
          findPane() === pane &&
          pane.state === state &&
          state.sessionKey === sessionKey
        ) {
          repaint(pane);
          signature = "";
          render();
        }
      });
    } else if (kind === "remove") {
      removeItem(pane, id);
    }
    repaint(pane);
    signature = "";
    render();
  }

  const scheduleSoon = () => {
    for (const ms of [60, 300]) {
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        render();
      }, ms);
      pendingTimers.add(timer);
    }
  };

  const onDocClickCapture = (event: Event) => {
    const target = event.target instanceof Element ? event.target : null;
    const btn = target?.closest<HTMLButtonElement>(".pk-mq__btn");
    if (btn && !btn.disabled) {
      event.preventDefault();
      event.stopPropagation();
      const pane = findPane();
      if (
        pane &&
        btn.closest<Element>("openclaw-chat-pane") === pane &&
        btn.closest(".pk-mq") === renderedBox &&
        pane.state === renderedState &&
        pane.state?.sessionKey === renderedSessionKey
      ) {
        act(btn.dataset.act ?? "", btn.dataset.id ?? "");
      }
      return;
    }
    if (
      isMetre() &&
      typeof event.composedPath === "function" &&
      event
        .composedPath()
        .some((node) => node instanceof Element && node.classList.contains("chat-send-btn"))
    ) {
      scheduleSoon();
    }
  };

  const onAnimationStart = (event: Event) => {
    if (
      "animationName" in event &&
      (event as AnimationEvent).animationName === "pk-mq-born" &&
      isMetre()
    ) {
      render();
    }
  };

  const onKeydown = (event: Event) => {
    if (!(event instanceof KeyboardEvent)) {
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && isMetre()) {
      scheduleSoon();
    }
  };

  const onRunView = () => render();
  const onSessionSelected = () => {
    open = false;
    signature = "";
    render();
  };
  const onModeChange = () => {
    signature = "";
    render();
  };
  const onResize = () => render(true);

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    disposed = false;
    doc.addEventListener("click", onDocClickCapture, true);
    doc.addEventListener("animationstart", onAnimationStart, true);
    doc.addEventListener("keydown", onKeydown, true);
    win.addEventListener("pinkie:run-view", onRunView);
    win.addEventListener("pinkie:session-selected", onSessionSelected);
    win.addEventListener("laolao:modechange", onModeChange);
    win.addEventListener("resize", onResize);
  }

  function dispose(): void {
    disposed = true;
    clearRendered();
    if (!attached) {
      return;
    }
    attached = false;
    doc.removeEventListener("click", onDocClickCapture, true);
    doc.removeEventListener("animationstart", onAnimationStart, true);
    doc.removeEventListener("keydown", onKeydown, true);
    win.removeEventListener("pinkie:run-view", onRunView);
    win.removeEventListener("pinkie:session-selected", onSessionSelected);
    win.removeEventListener("laolao:modechange", onModeChange);
    win.removeEventListener("resize", onResize);
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
  }

  return { render, act, attach, dispose };
}
