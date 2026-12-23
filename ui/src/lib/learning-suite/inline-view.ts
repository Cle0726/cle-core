// Inline learning cards: the shell every learning activity renders into inside a
// chat (or study-desk) slot — lazy loading, local journaling and save retry, the
// quiz / sentence / MapReduce / function-plot / process-flow cards, and the
// hand-off to the practice / explore / device renderers. Ported section by section
// from the legacy laolao-learning-inline.js; every page dependency (gateway,
// storage, observers, timers, sibling renderers) is injected, so the module has
// no globals.

import { formatPlotFormula } from "./inline-formula.ts";
import {
  INLINE_DEVICE_KINDS,
  INLINE_EXPLORE_KINDS,
  INLINE_PRACTICE_KINDS,
  INLINE_SENTENCE_ROLES as ROLES,
  buildInlineJournalKey,
  extractInlineRefsFromMessages as rawRefs,
  formatInlineOptionTag as optionTag,
  formatInlineOptionText as optionText,
  isValidInlineRef as validRef,
  looksLikeCodeSnippet as looksLikeCode,
  mergeInlineState,
  type LearningInlineRef,
} from "./inline.ts";

type Rec = Record<string, unknown>;
type Request = (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;

export interface InlineRenderer {
  render: (view: never, h: InlineHost) => void;
  cleanup?: (view: never) => void;
}
export interface InlineDeviceRenderer extends InlineRenderer {
  ready?: Promise<unknown>;
  applyPatch: (record: never, patch: never) => Rec;
}
/** What sibling renderers get to build controls and talk to the gateway (same shape as devices-view DeviceHost). */
export interface InlineCardHost {
  button: (text: string, onClick: () => void | Promise<void>, cls?: string) => HTMLButtonElement;
  preserve: (element: Element, fn: () => void) => void;
  uid: () => string;
  call: (method: string, params: unknown) => Promise<unknown>;
}
export interface InlineHost extends InlineCardHost {
  node: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: unknown,
  ) => HTMLElementTagNameMap[K];
  mergeState: (previous: Rec, next: Rec) => Rec;
}
interface ObserverLike {
  observe: (target: Element) => void;
  unobserve?: (target: Element) => void;
  disconnect: () => void;
}
interface DomWatchLike {
  watch: (target: Node, options: MutationObserverInit) => void;
  disconnect: () => void;
}

export interface LearningInlineDeps {
  document: Document;
  /** Page window: events (dispatch / listen) and location. */
  window: Window;
  /** The gateway request, read on every call (legacy: __laolaoSidebar.gwRequest). */
  request: () => Request | undefined;
  storage: () => Storage | null;
  uid: () => string;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  queueMicrotask: (fn: () => void) => void;
  requestAnimationFrame: (fn: () => void) => number;
  cancelAnimationFrame: (handle: number) => void;
  createResizeObserver: (callback: () => void) => ObserverLike | null;
  createIntersectionObserver: (
    callback: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void,
    options: { rootMargin: string },
  ) => ObserverLike | null;
  /** Shared page observer (Pinkie.domWatch.createObserver), or null. */
  createDomObserver: (callback: (records: MutationRecord[]) => void) => DomWatchLike | null;
  practice: () => InlineRenderer | undefined;
  explore: () => InlineRenderer | undefined;
  devices: () => InlineDeviceRenderer | undefined;
  library: () => { open?: (bookId: string, at: Rec) => Promise<unknown> } | undefined;
  chatViewport: () => { preserve?: (pane: Element, fn: () => void) => void } | undefined;
  deskChat: () =>
    | { bind?: (slot: Element, refs: unknown[], sessionKey: string) => void }
    | undefined;
}

export interface LearningInlineApi {
  mount: (ref: unknown, slot: HTMLElement) => void;
  hasActivity: (sessionKey: string, id: string) => boolean;
  stats: () => { slots: number; cards: number; loaded: number; requests: number };
  /** Starts watching the page for slots (scan + shared observer + page events). */
  start: () => void;
  /** Removes every card this instance mounted and stops watching. */
  stop: () => void;
}

type SlotElement = HTMLElement & {
  pinkieLearningCards?: unknown;
  pinkieLearningSource?: unknown;
  pinkieLearningSession?: string;
};

interface Source {
  title?: string;
  label?: string;
  location?: unknown;
  bookId?: string;
  quote?: string;
}
interface QuizResult {
  correct?: boolean | null;
  feedback?: string;
  explanation?: string;
  keyPoint?: string;
  attemptId?: string;
  comparison?: Array<{ quote?: string; expected?: string; reason?: string }>;
}
interface QuizItem {
  id: string;
  kind: string;
  question: string;
  options?: Array<{ id: string; label: string }>;
  hint?: string;
  topic?: string;
  noteIds?: string[];
  sources?: Source[];
  phase?: string;
  submissionId?: string;
  submission?: {
    answer?: unknown;
    attemptId?: string;
    correctness?: boolean | null;
    confidence?: number | null;
    hintUsed?: boolean;
  };
  result?: QuizResult;
}
interface QuizActivity extends QuizItem {
  items?: QuizItem[];
  presentation?: string;
}
interface Draft {
  answer: unknown;
  confidence: number | null;
  hintUsed: boolean;
}
interface Visual {
  definition: Rec;
  state: Rec;
  revision?: unknown;
  sources?: Source[];
  analysis?: Rec;
}
interface InlineData {
  activity: QuizActivity;
  visual: Visual;
  readOnly?: boolean;
  drafts?: { revision?: number; items?: Record<string, Draft> };
}
interface Payload {
  state?: Rec;
  [key: string]: unknown;
}

const PRACTICE: readonly string[] = INLINE_PRACTICE_KINDS;
const DEVICE: readonly string[] = INLINE_DEVICE_KINDS;
const EXPLORE: readonly string[] = INLINE_EXPLORE_KINDS;
const SLOT = "[data-pinkie-learning-slot]";

export function createLearningInline(deps: LearningInlineDeps): LearningInlineApi {
  const doc = deps.document;
  const win = deps.window;
  const mergeState = (previous: Rec, next: Rec): Rec => mergeInlineState(previous, next);
  const roots = new Map<
    SlotElement,
    { items: Map<string, View>; limit: number; more?: HTMLButtonElement | null }
  >();
  const views = new Set<View>();
  const pendingRoots = new Set<SlotElement>();
  const patched = new WeakSet<Element>();
  const elements = new WeakMap<Element, View>();
  const reads = new Map<string, Promise<unknown>>();
  const sessionRevisions = new Map<string, number>();
  let queued = false;
  let stopped = false;

  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: unknown,
  ): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag);
    if (className) {
      el.className = className;
    }
    if (text !== undefined) {
      el.textContent = String(text);
    }
    return el;
  };
  const button = (
    label: string,
    fn: (event: MouseEvent) => void | Promise<void>,
    className = "",
  ): HTMLButtonElement => {
    const el = node("button", `pinkie-il-button ${className}`, label);
    el.type = "button";
    el.addEventListener("click", (event) => void fn(event));
    return el;
  };
  const call = (method: string, params: unknown): Promise<unknown> => {
    const request = deps.request();
    return typeof request === "function"
      ? request(method, params, 16000)
      : Promise.reject(new Error("学习服务正在连接，请稍后重试"));
  };
  const get = (ref: LearningInlineRef): Promise<unknown> => {
    const key = `${ref.sessionKey}:${ref.kind}:${ref.id}`;
    if (!reads.has(key)) {
      const request = Promise.resolve()
        .then(() => call("pinkie.learning.inline.get", ref))
        .finally(() => reads.delete(key));
      reads.set(key, request);
    }
    return reads.get(key) as Promise<unknown>;
  };
  const copy = <T>(data: T): T => structuredClone(data);
  const uid = deps.uid;
  const preserve = (element: Element, fn: () => void): void => {
    const pane = element.closest("openclaw-chat-pane");
    const viewport = deps.chatViewport();
    if (pane && typeof viewport?.preserve === "function") {
      viewport.preserve(pane, fn);
    } else {
      fn();
    }
  };
  const host: InlineHost = { node, button, call, preserve, uid, mergeState };
  const paneSession = (slot: Element): string | undefined => {
    const pane = slot.closest("openclaw-chat-pane") as
      | (Element & { state?: { sessionKey?: string }; sessionKey?: string })
      | null;
    return pane?.state?.sessionKey || pane?.sessionKey;
  };
  const ownerSession = (slot: SlotElement): string =>
    slot.pinkieLearningSession ||
    paneSession(slot) ||
    (slot.closest("[data-session-key]") as HTMLElement | null)?.dataset.sessionKey ||
    new URL(win.location.href).searchParams.get("session") ||
    "";
  const errorText = (error: unknown): string => (error as Error | undefined)?.message || "";

  const intersection = deps.createIntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        elements.get(entry.target)?.setVisible(entry.isIntersecting);
      }
    },
    { rootMargin: "160px" },
  );

  class View {
    ref: LearningInlineRef;
    slot: SlotElement;
    expanded = true;
    visible = false;
    generation = 0;
    pending = new Map<string, Payload>();
    drafts = new Map<string, Draft>();
    explaining = new Set<string>();
    element: HTMLElement;
    title: HTMLElement;
    toggle: HTMLButtonElement;
    body: HTMLElement;
    status: HTMLElement;
    data?: InlineData;
    loaded = false;
    loading = false;
    disposed = false;
    busy = false;
    saving: Promise<boolean> | null = null;
    saveTimer: unknown = 0;
    writingKey: string | null = null;
    writingPayload: Payload | null = null;
    draftRevision = 0;
    restoredPending = false;
    activeItem?: string;
    statusItem: string | null = null;
    elementId?: string;
    selectedRole?: string;
    selectedSegment?: string;
    selectedPair?: string;
    draw: (() => void) | null = null;
    resize: ObserverLike | null = null;
    frame = 0;

    constructor(ref: LearningInlineRef, slot: SlotElement) {
      this.ref = ref;
      this.slot = slot;
      this.element = node("section", "pinkie-learning-inline");
      this.element.dataset.pinkieLearningId = ref.id;
      this.element.dataset.pinkieLearningSession = ref.sessionKey;
      this.title = node("strong", "pinkie-il-title", ref.title || "互动学习");
      this.toggle = button("收起", () => this.setExpanded(!this.expanded), "pinkie-il-quiet");
      this.toggle.setAttribute("aria-expanded", "true");
      const head = node("header", "pinkie-il-header");
      head.append(this.title, this.toggle);
      this.body = node("div", "pinkie-il-body");
      this.body.style.minHeight = "120px";
      this.body.append(node("p", "pinkie-il-placeholder", "正在准备交互内容…"));
      this.status = node("div", "pinkie-il-status");
      this.status.setAttribute("role", "status");
      this.element.append(head, this.body, this.status);
      views.add(this);
      elements.set(this.element, this);
      slot.append(this.element);
      if (intersection) {
        intersection.observe(this.element);
      } else {
        this.setVisible(true);
      }
      win.dispatchEvent(new CustomEvent("pinkie:learning-inline-mounted", { detail: ref }));
    }
    get visual(): Visual {
      return (this.data as InlineData).visual;
    }
    say(text: string, error = false): void {
      if (this.disposed) {
        return;
      }
      this.status.replaceChildren(node("span", "", text));
      this.status.dataset.error = error ? "1" : "0";
      if (error) {
        this.status.append(button("重试保存", () => void this.flush(), "pinkie-il-quiet"));
      }
    }
    setVisible(visible: boolean): void {
      if (this.visible === visible) {
        return;
      }
      this.visible = visible;
      if (visible && this.expanded) {
        void this.load();
      } else {
        this.unload();
      }
    }
    setExpanded(expanded: boolean): void {
      this.expanded = expanded;
      preserve(this.element, () => {
        this.toggle.textContent = expanded ? "收起" : "展开";
        this.toggle.setAttribute("aria-expanded", String(expanded));
        this.body.hidden = !expanded;
        if (expanded && this.visible) {
          void this.load();
        } else {
          this.unload();
        }
      });
    }
    async load(force = false): Promise<void> {
      if (
        this.disposed ||
        !this.expanded ||
        !this.visible ||
        this.loading ||
        (this.loaded && !force)
      ) {
        return;
      }
      this.loading = true;
      const generation = ++this.generation;
      try {
        const data = (await get(this.ref)) as InlineData;
        if (this.disposed || generation !== this.generation || !this.expanded || !this.visible) {
          return;
        }
        this.data = copy(data);
        this.loaded = true;
        if (DEVICE.includes(this.ref.kind)) {
          await deps.devices()?.ready;
        }
        if (this.disposed || generation !== this.generation) {
          return;
        }
        this.restorePending();
        this.draftRevision = data.drafts?.revision || 0;
        for (const [id, draft] of Object.entries(data.drafts?.items || {})) {
          if (!this.pending.has(id) && this.writingKey !== id) {
            this.drafts.set(id, { ...draft });
          }
        }
        preserve(this.element, () => {
          this.body.style.minHeight = "";
          this.renderContent();
        });
      } catch (error) {
        if (this.disposed || generation !== this.generation) {
          return;
        }
        this.body.replaceChildren(
          node("p", "pinkie-il-error", errorText(error) || "暂时无法读取这条交互内容"),
          button("重新加载", () => void this.load(true)),
        );
      } finally {
        if (generation === this.generation) {
          this.loading = false;
        }
      }
    }
    cleanupDrawing(): void {
      deps.practice()?.cleanup?.(this as never);
      deps.explore()?.cleanup?.(this as never);
      deps.devices()?.cleanup?.(this as never);
      this.resize?.disconnect();
      this.resize = null;
      if (this.frame) {
        deps.cancelAnimationFrame(this.frame);
      }
      this.frame = 0;
      this.draw = null;
    }
    unload(): void {
      if (this.disposed) {
        return;
      }
      void this.flush();
      this.cleanupDrawing();
      const height = this.body.getBoundingClientRect().height;
      this.generation++;
      this.loading = false;
      this.loaded = false;
      if (this.expanded && height) {
        this.body.style.minHeight = `${Math.ceil(height)}px`;
      }
      this.body.replaceChildren(node("p", "pinkie-il-placeholder", "交互内容已暂停，回到这里继续"));
    }
    dispose(): void {
      if (this.disposed) {
        return;
      }
      void this.flush();
      deps.clearTimeout(this.saveTimer);
      this.cleanupDrawing();
      this.disposed = true;
      this.generation++;
      intersection?.unobserve?.(this.element);
      views.delete(this);
    }
    enqueue(key: string, input: Payload): void {
      let payload = input;
      const previous = this.pending.get(key);
      if (payload.state && previous?.state) {
        payload = { ...payload, state: mergeState(previous.state, payload.state) };
      }
      this.pending.set(key, payload);
      this.say("正在保存…");
      this.persistPending();
      deps.clearTimeout(this.saveTimer);
      this.saveTimer = deps.setTimeout(() => void this.flush(), 220);
    }
    journalKey(): string {
      return buildInlineJournalKey(this.ref);
    }
    persistPending(): void {
      if (!DEVICE.includes(this.ref.kind) && this.ref.kind !== "memory_lab") {
        return;
      }
      try {
        const storage = deps.storage();
        const rows = new Map<string | null, Payload>();
        if (this.writingPayload) {
          rows.set(this.writingKey, this.writingPayload);
        }
        for (const [key, value] of this.pending) {
          const previous = rows.get(key);
          rows.set(
            key,
            previous?.state && value.state
              ? { state: mergeState(previous.state, value.state) }
              : value,
          );
        }
        if (rows.size) {
          storage?.setItem(
            this.journalKey(),
            JSON.stringify({ v: 1, definition: this.visual.definition, rows: [...rows] }),
          );
        } else {
          storage?.removeItem(this.journalKey());
        }
      } catch {
        /* The in-memory queue remains available when local storage is full. */
      }
    }
    restorePending(): void {
      if (
        this.restoredPending ||
        (!DEVICE.includes(this.ref.kind) && this.ref.kind !== "memory_lab")
      ) {
        return;
      }
      this.restoredPending = true;
      try {
        const saved = JSON.parse(deps.storage()?.getItem(this.journalKey()) || "null") as {
          v?: number;
          definition?: unknown;
          rows?: Array<[string, Payload]>;
        } | null;
        if (!saved || saved.v !== 1 || !Array.isArray(saved.rows)) {
          return;
        }
        if (JSON.stringify(saved.definition) !== JSON.stringify(this.visual.definition)) {
          this.say("内容已更新，旧的本地操作没有自动覆盖新内容", true);
          return;
        }
        for (const [key, value] of saved.rows) {
          const state = value.state as Rec;
          if (DEVICE.includes(this.ref.kind)) {
            this.visual.state = (deps.devices() as InlineDeviceRenderer).applyPatch(
              this.visual as never,
              state as never,
            );
          } else {
            this.visual.state = mergeState(this.visual.state, state);
            if ("code" in state || "stdin" in state) {
              this.visual.state.result = null;
            }
          }
          this.pending.set(key, value);
        }
        this.saveTimer = deps.setTimeout(() => void this.flush(), 0);
      } catch {
        this.say("本地操作暂时无法恢复，服务器保存的状态仍保留", true);
      }
    }
    async writeOne(payload: Payload, retry = true): Promise<unknown> {
      const quiz = this.ref.kind === "quiz";
      try {
        const result = (await call(
          quiz ? "pinkie.learning.inline.draft" : "pinkie.learning.inline.save",
          {
            sessionKey: this.ref.sessionKey,
            id: this.ref.id,
            revision: quiz ? this.draftRevision : this.visual.revision,
            ...payload,
          },
        )) as { drafts: { revision: number }; visual: Visual };
        if (quiz) {
          this.draftRevision = result.drafts.revision;
        } else {
          const local = this.visual.state;
          (this.data as InlineData).visual = result.visual;
          // Inputs queued during the request keep their latest local value.
          for (const next of this.pending.values()) {
            if (next.state) {
              this.visual.state = DEVICE.includes(this.ref.kind)
                ? (deps.devices() as InlineDeviceRenderer).applyPatch(
                    this.visual as never,
                    next.state as never,
                  )
                : mergeState(this.visual.state, next.state);
            }
          }
          if (this.draw && JSON.stringify(local) !== JSON.stringify(this.visual.state)) {
            this.draw();
          }
        }
        return result;
      } catch (error) {
        if (retry && /已更新/.test(errorText(error))) {
          const fresh = (await get(this.ref)) as InlineData;
          if (quiz) {
            this.draftRevision = (fresh.drafts as { revision: number }).revision;
          } else {
            this.visual.revision = fresh.visual.revision;
          }
          return this.writeOne(payload, false);
        }
        throw error;
      }
    }
    flush(): Promise<boolean> {
      deps.clearTimeout(this.saveTimer);
      if (this.saving) {
        return this.saving;
      }
      if (!this.pending.size || !this.data) {
        return Promise.resolve(true);
      }
      this.saving = (async () => {
        while (this.pending.size) {
          const [key, queuedPayload] = this.pending.entries().next().value as [string, Payload];
          this.pending.delete(key);
          this.writingKey = key;
          let payload = queuedPayload;
          const events = queuedPayload.state?.events as unknown[] | undefined;
          if (events && events.length > 80) {
            payload = {
              ...queuedPayload,
              state: { ...queuedPayload.state, events: events.slice(0, 80) },
            };
            this.pending.set(key, {
              ...queuedPayload,
              state: { ...queuedPayload.state, events: events.slice(80) },
            });
          }
          this.writingPayload = payload;
          this.persistPending();
          try {
            await this.writeOne(payload);
          } catch (error) {
            const later = this.pending.get(key)?.state;
            if (payload.state?.events && later) {
              this.pending.set(key, { state: mergeState(payload.state, later) });
            } else if (!this.pending.has(key)) {
              this.pending.set(key, payload);
            }
            this.say(`尚未保存：${errorText(error) || "连接暂时中断"}`, true);
            return false;
          } finally {
            this.writingKey = null;
            this.writingPayload = null;
            this.persistPending();
          }
        }
        this.say("已保存");
        return true;
      })().finally(() => {
        this.saving = null;
      });
      return this.saving;
    }
    draft(item: QuizItem): Draft {
      if (!this.drafts.has(item.id)) {
        this.drafts.set(item.id, {
          answer: item.kind === "multiple_choice" ? [] : "",
          confidence: null,
          hintUsed: false,
        });
      }
      return this.drafts.get(item.id) as Draft;
    }
    saveDraft(item: QuizItem): void {
      this.enqueue(item.id, { itemId: item.id, ...copy(this.draft(item)) });
    }
    delegate(renderer: InlineRenderer | undefined, missing: string, sources: boolean): void {
      this.cleanupDrawing();
      this.body.replaceChildren();
      if (renderer) {
        renderer.render(this as never, host);
      } else {
        this.body.append(node("p", "pinkie-il-error", missing));
      }
      if (sources) {
        this.renderSources(this.visual.sources || []);
      }
    }
    renderContent(): void {
      if (this.ref.kind === "quiz") {
        this.renderQuiz();
        return;
      }
      if (DEVICE.includes(this.ref.kind)) {
        this.delegate(deps.devices(), "交互组件正在加载，请重新展开", true);
        return;
      }
      if (PRACTICE.includes(this.ref.kind)) {
        this.delegate(deps.practice(), "练习组件正在加载，请重新展开", false);
        return;
      }
      if (EXPLORE.includes(this.ref.kind)) {
        this.delegate(deps.explore(), "实验组件正在加载，请重新展开", true);
        return;
      }
      if (this.ref.kind === "function_plot") {
        this.renderPlot();
      } else if (this.ref.kind === "process_flow") {
        this.renderFlow();
      } else if (this.ref.kind === "sentence_parse") {
        this.renderSentence();
      } else {
        this.renderMapReduce();
      }
      this.renderSources(this.visual.sources || []);
    }
    renderSources(sources: Source[]): void {
      if (!sources.length) {
        return;
      }
      const area = node("div", "pinkie-il-source");
      for (const source of sources) {
        const text =
          [source.title, source.label || (source.location ? `第${String(source.location)}页` : "")]
            .filter(Boolean)
            .join(" · ") || "查看原文";
        if (!source.bookId) {
          area.append(node("span", "", text));
          continue;
        }
        const bookId = source.bookId;
        const jump = button(
          `${text} ↗`,
          async () => {
            jump.disabled = true;
            try {
              const library = deps.library();
              if (!library?.open) {
                throw new Error("资料库正在准备，请稍后重试");
              }
              await library.open(bookId, { location: source.location, quote: source.quote || "" });
            } catch (error) {
              this.say(errorText(error) || "暂时无法打开原文");
            } finally {
              jump.disabled = false;
            }
          },
          "pinkie-il-quiet",
        );
        jump.setAttribute("aria-label", `打开原文：${text}`);
        area.append(jump);
      }
      this.body.append(area);
    }
    renderQuiz(): void {
      this.cleanupDrawing();
      this.body.replaceChildren();
      const data = this.data as InlineData;
      const activity = data.activity;
      const items = activity.kind === "batch" ? (activity.items as QuizItem[]) : [activity];
      const sequential = activity.presentation === "step_solution";
      const unlocked = (index: number): boolean =>
        !sequential ||
        items.slice(0, index).every((step) => typeof step.result?.correct === "boolean");
      const item =
        items.find((entry, index) => entry.id === this.activeItem && unlocked(index)) ||
        items.find((entry, index) => !entry.submission && unlocked(index)) ||
        items.find(
          (entry, index) => unlocked(index) && typeof entry.result?.correct !== "boolean",
        ) ||
        items[0];
      if (!item) {
        return;
      }
      this.activeItem = item.id;
      // “正在准备讲解”只属于刚提交的那一题：换题或讲解到了就清掉。
      if (this.statusItem && (this.statusItem !== item.id || item.phase === "explained")) {
        this.status.replaceChildren();
        this.statusItem = null;
      }
      if (sequential) {
        this.body.append(
          node(
            "div",
            "pinkie-il-source",
            `第${items.indexOf(item) + 1} / ${items.length}步 · 先尝试，再核对`,
          ),
        );
        if (activity.question !== "分题复习" && activity.question !== item.question) {
          this.body.append(node("p", "pinkie-il-problem", activity.question));
        }
      }
      if (items.length > 1) {
        const tabs = node("nav", "pinkie-il-items");
        tabs.setAttribute("aria-label", "题组进度");
        for (const [index, entry] of items.entries()) {
          const tab = button(
            `${index + 1}${entry.result ? (entry.result.correct === true ? " ✓" : " ·") : ""}`,
            () => {
              const focused = doc.activeElement === tab;
              this.activeItem = entry.id;
              preserve(this.element, () => this.renderQuiz());
              // Repainting removes the number buttons. Respect focus moved by the viewport.
              if (
                focused &&
                !tab.isConnected &&
                doc.activeElement === doc.body &&
                this.activeItem === entry.id &&
                this.body.isConnected &&
                this.body.parentElement === this.element &&
                this.element.parentElement === this.slot
              ) {
                const current = this.body.querySelectorAll<HTMLButtonElement>(
                  ".pinkie-il-items > button",
                )[index];
                if (
                  current?.matches('[aria-current="true"]:enabled') &&
                  !current.closest("[hidden], [inert]")
                ) {
                  current.focus({ preventScroll: true });
                }
              }
            },
          );
          tab.setAttribute("aria-current", String(entry.id === item.id));
          tab.disabled = !unlocked(index);
          tab.setAttribute(
            "aria-label",
            `第${index + 1}题，${entry.submission ? "已作答" : "未作答"}`,
          );
          tabs.append(tab);
        }
        this.body.append(tabs);
      }
      const question = node(
        "h3",
        looksLikeCode(item.question) ? "pinkie-il-question pinkie-il-code" : "pinkie-il-question",
        item.question,
      );
      this.body.append(question);
      this.renderSources(item.sources?.length ? item.sources : activity.sources || []);
      if (!item.submission && !data.readOnly) {
        const draft = this.draft(item);
        const answers = node("fieldset", "pinkie-il-answers");
        answers.append(node("legend", "pinkie-il-sr-only", "你的答案"));
        if (["single_choice", "multiple_choice"].includes(item.kind)) {
          const options = item.options || [];
          for (const option of options) {
            const label = node("label", "pinkie-il-choice");
            const input = node("input");
            input.type = item.kind === "multiple_choice" ? "checkbox" : "radio";
            input.name = `${this.elementId || (this.elementId = uid())}-${item.id}`;
            input.value = option.id;
            input.checked = Array.isArray(draft.answer)
              ? draft.answer.includes(option.id)
              : draft.answer === option.id;
            input.addEventListener("change", () => {
              draft.answer =
                item.kind === "multiple_choice"
                  ? Array.from(answers.querySelectorAll<HTMLInputElement>("input:checked")).map(
                      (entry) => entry.value,
                    )
                  : option.id;
              this.saveDraft(item);
            });
            const tag = optionTag(options, option);
            label.append(input);
            if (tag) {
              label.append(node("b", "pinkie-il-letter", tag));
            }
            label.append(
              node("span", looksLikeCode(option.label) ? "pinkie-il-code" : "", option.label),
            );
            answers.append(label);
          }
        } else {
          const input = node("textarea", "pinkie-il-answer");
          input.rows = item.kind === "short_answer" ? 3 : 2;
          input.value = typeof draft.answer === "string" ? draft.answer : "";
          input.setAttribute("aria-label", "你的答案");
          input.placeholder = item.kind === "fill_blank" ? "填写答案" : "用自己的话回答";
          input.addEventListener("input", () => {
            draft.answer = input.value;
            this.saveDraft(item);
          });
          answers.append(input);
        }
        this.body.append(answers);
        if (item.hint) {
          const hint = node("details", "pinkie-il-hint");
          hint.open = draft.hintUsed;
          hint.append(node("summary", "", "给一点提示"), node("p", "", item.hint));
          hint.addEventListener("toggle", () => {
            if (hint.open && !draft.hintUsed) {
              draft.hintUsed = true;
              this.saveDraft(item);
            }
          });
          this.body.append(hint);
        }
        const confidence = node("div", "pinkie-il-confidence");
        confidence.setAttribute("role", "group");
        confidence.setAttribute("aria-label", "作答把握度，可选");
        for (const [value, label] of [
          [25, "没把握"],
          [60, "有点把握"],
          [90, "很确定"],
        ] as const) {
          const choice = button(
            label,
            () => {
              draft.confidence = draft.confidence === value ? null : value;
              for (const input of confidence.querySelectorAll<HTMLElement>("button")) {
                input.setAttribute(
                  "aria-pressed",
                  String(Number(input.dataset.confidence) === draft.confidence),
                );
              }
              this.saveDraft(item);
            },
            "pinkie-il-quiet",
          );
          choice.dataset.confidence = String(value);
          choice.setAttribute("aria-pressed", String(draft.confidence === value));
          confidence.append(choice);
        }
        const submit = button(
          "提交答案",
          () => void this.submit(item, submit),
          "pinkie-il-primary",
        );
        const actions = node("div", "pinkie-il-actions");
        actions.append(confidence, submit);
        this.body.append(actions);
      } else {
        const answer = item.submission?.answer ?? this.draft(item).answer;
        const chosen = Array.isArray(answer) ? (answer as unknown[]) : [answer];
        const options = item.options || [];
        if (
          options.length &&
          chosen.some((value) => options.some((option) => option.id === value))
        ) {
          // 作答后选项留在原处，标出自己选的那项和对错，像 ChatGPT 的题卡一样一眼看清。
          const verdict = item.result?.correct ?? item.submission?.correctness;
          const list = node("div", "pinkie-il-answers pinkie-il-answered");
          for (const option of options) {
            const row = node("div", "pinkie-il-choice");
            const tag = optionTag(options, option);
            if (chosen.includes(option.id)) {
              row.dataset.chosen = "true";
              if (typeof verdict === "boolean") {
                row.dataset.correct = String(verdict);
              }
            }
            if (tag) {
              row.append(node("b", "pinkie-il-letter", tag));
            }
            row.append(
              node("span", looksLikeCode(option.label) ? "pinkie-il-code" : "", option.label),
            );
            if (row.dataset.chosen) {
              row.append(
                node(
                  "small",
                  "pinkie-il-mine",
                  typeof verdict === "boolean"
                    ? verdict
                      ? "✓ 你的选择"
                      : "✗ 你的选择"
                    : "你的选择",
                ),
              );
            }
            list.append(row);
          }
          this.body.append(list);
        } else {
          const formatted = chosen
            .map((value) => {
              const option = options.find((entry) => entry.id === value);
              return option ? optionText(options, option) : value;
            })
            .filter(Boolean)
            .join("；");
          this.body.append(
            node(
              "p",
              "pinkie-il-submitted",
              formatted ? `你的答案：${formatted}` : "这道题当时未提交答案",
            ),
          );
        }
        if (item.result) {
          const result = item.result;
          const verdict = node(
            "div",
            "pinkie-il-verdict",
            result.correct === true
              ? "✓ 回答正确"
              : result.correct === false
                ? "继续巩固这个知识点"
                : "掌握情况待确认",
          );
          verdict.dataset.correct = String(result.correct);
          this.body.append(verdict);
          if (result.feedback) {
            this.body.append(node("p", "", result.feedback));
          }
          if (result.comparison?.length) {
            const comparison = node("div", "pinkie-il-comparison");
            comparison.append(node("strong", "", "错因对照"));
            for (const entry of result.comparison) {
              const row = node("div", "pinkie-il-comparison-row");
              if (entry.quote) {
                row.append(node("blockquote", "", `你的回答：“${entry.quote}”`));
              }
              if (entry.expected) {
                row.append(node("p", "", `正确思路：${entry.expected}`));
              }
              if (entry.reason) {
                row.append(node("p", "pinkie-il-source", entry.reason));
              }
              comparison.append(row);
            }
            this.body.append(comparison);
          }
          if (result.explanation) {
            const detail = node("details", "pinkie-il-explanation");
            detail.append(node("summary", "", "查看讲解"), node("p", "", result.explanation));
            this.body.append(detail);
          }
          if (result.keyPoint) {
            const keyPoint = result.keyPoint;
            this.body.append(node("p", "pinkie-il-keypoint", keyPoint));
            const save = button("存入学习笔记", async () => {
              save.disabled = true;
              try {
                await call("pinkie.learning.notes.save", {
                  sessionKey: this.ref.sessionKey,
                  title: item.topic || activity.topic || "练习要点",
                  content: keyPoint,
                  sourceLabel: "互动题卡",
                  sourceAnchor: (item.sources || activity.sources || []).find(
                    (source) => source.bookId && source.location != null,
                  ),
                });
                save.textContent = "已存入笔记";
              } catch (error) {
                save.disabled = false;
                this.say(errorText(error) || "暂时无法保存笔记");
              }
            });
            this.body.append(save);
          }
          const attemptId = item.submission?.attemptId || result.attemptId;
          if (attemptId) {
            const correction = node("details", "pinkie-il-explanation");
            correction.append(node("summary", "", "评分有误？"));
            const reason = node("textarea", "pinkie-il-answer");
            reason.rows = 2;
            reason.placeholder = "写一下核对依据";
            reason.setAttribute("aria-label", "纠正评分的依据");
            const correct = button(
              result.correct === true ? "改为回答错误" : "改为回答正确",
              async () => {
                if (!reason.value.trim()) {
                  this.say("先填写更正依据");
                  reason.focus();
                  return;
                }
                correct.disabled = true;
                try {
                  await call("pinkie.learning.attempts.correct", {
                    sessionKey: this.ref.sessionKey,
                    id: attemptId,
                    correct: result.correct !== true,
                    reason: reason.value,
                  });
                  await this.load(true);
                  this.say("评分已更正");
                } catch (error) {
                  correct.disabled = false;
                  this.say(errorText(error) || "暂时无法更正评分");
                }
              },
            );
            correction.append(reason, correct);
            this.body.append(correction);
          }
        } else if (item.submission) {
          const correctness = item.submission.correctness;
          this.body.append(
            node(
              "p",
              "pinkie-il-verdict",
              correctness === true
                ? "✓ 答案正确，讲解正在准备"
                : correctness === false
                  ? "答案还不对，讲解正在准备"
                  : "答案已保存，等待讲解",
            ),
          );
          if (!data.readOnly) {
            this.body.append(button("请求讲解", () => void this.explain(activity, item)));
          }
        }
        if (data.readOnly) {
          this.body.append(node("div", "pinkie-il-source", "历史练习 · 作答记录已保留"));
        } else if (item.result && (!sequential || typeof item.result.correct === "boolean")) {
          const result = item.result;
          const next = items.find((entry) => !entry.submission && entry.id !== item.id);
          const action = button(
            next ? (sequential ? "继续下一步" : "下一题") : "再练一道",
            async () => {
              if (next) {
                this.activeItem = next.id;
                preserve(this.element, () => this.renderQuiz());
                return;
              }
              action.disabled = true;
              try {
                await call("chat.send", {
                  sessionKey: this.ref.sessionKey,
                  idempotencyKey: uid(),
                  message: `[[CLEKK_LEARNING_NEXT_V1]]\n上题：${JSON.stringify({ question: item.question, topic: item.topic || activity.topic, note_ids: item.noteIds || [], result, sources: item.sources || [] })}\nretry_of: ${item.submission?.attemptId || ""}\n请调用 learning_activity present 给一道针对当前知识点的变式题，retry_of 使用上面的作答编号，保留来源。不要一次连发多题。`,
                });
                this.say("新题正在准备");
              } catch (error) {
                action.disabled = false;
                this.say(errorText(error) || "暂时无法请求新题");
              }
            },
          );
          this.body.append(action);
        }
      }
      if (sequential && items.every((step) => typeof step.result?.correct === "boolean")) {
        const solution = node("details", "pinkie-il-explanation");
        solution.append(node("summary", "", "查看完整解法"));
        for (const [index, step] of items.entries()) {
          const r = step.result as QuizResult;
          solution.append(
            node("strong", "", `第${index + 1}步：${step.question}`),
            node("p", "", r.explanation || r.feedback || r.keyPoint || "已核对"),
          );
        }
        this.body.append(solution);
      }
    }
    async submit(item: QuizItem, submit: HTMLButtonElement): Promise<void> {
      if (this.busy) {
        return;
      }
      const draft = this.draft(item);
      if (Array.isArray(draft.answer) ? !draft.answer.length : !String(draft.answer).trim()) {
        this.say("先填写或选择答案");
        return;
      }
      this.busy = true;
      submit.disabled = true;
      try {
        await this.flush();
        const result = (await call("pinkie.learning.submit", {
          sessionKey: this.ref.sessionKey,
          activityId: this.ref.id,
          itemId: item.id,
          ...copy(draft),
          submissionId: item.submissionId || (item.submissionId = uid()),
        })) as { current: QuizActivity };
        if (this.disposed) {
          return;
        }
        this.pending.delete(item.id);
        (this.data as InlineData).activity = result.current;
        preserve(this.element, () => this.renderQuiz());
        const submitted = (result.current.items || [result.current]).find(
          (value) => value.id === item.id,
        );
        await this.explain(result.current, submitted);
      } catch (error) {
        this.say(errorText(error) || "答案暂时没有提交成功");
      } finally {
        this.busy = false;
        if (!this.disposed) {
          submit.disabled = false;
          if (this.loaded) {
            preserve(this.element, () => this.renderQuiz());
          }
        }
      }
    }
    async explain(activity: QuizActivity, item: QuizItem | undefined): Promise<void> {
      if (!item?.submission || this.explaining.has(item.id)) {
        return;
      }
      this.explaining.add(item.id);
      try {
        const answer = item.submission;
        const message = `[[CLEKK_LEARNING_ANSWER_V1]]\nactivity_id: ${activity.id}\nitem_id: ${item.id}\nanswer: ${JSON.stringify(answer.answer)}\nconfidence: ${answer.confidence ?? "not_provided"}\nhint_used: ${Boolean(answer.hintUsed)}\nserver_check: ${answer.correctness === true ? "correct" : answer.correctness === false ? "incorrect" : "needs_model"}\n请只对这一小题调用 learning_activity resolve，使用 item_results 并保留 item_id，给出简短讲解和具体错因。可用comparison逐点对照，answer_quote只能引用实际回答。客观题以服务器判定为准。${activity.presentation === "step_solution" ? "这是分步解题，只核对当前步骤，不要提前讲后面的步骤或提前结束整题。" : ""}`;
        await call("chat.send", {
          sessionKey: this.ref.sessionKey,
          message,
          idempotencyKey: uid(),
        });
        this.say("答案已保存，正在准备讲解");
        this.statusItem = item.id;
      } catch (error) {
        this.say(`答案已保存，讲解暂时未送达：${errorText(error) || "请点请求讲解重试"}`);
      } finally {
        this.explaining.delete(item.id);
      }
    }
    renderSentence(): void {
      this.cleanupDrawing();
      this.body.replaceChildren();
      const record = this.visual;
      const definition = record.definition as {
        sentence: string;
        segments: Array<{
          id: string;
          text: string;
          role: string;
          explanation?: string;
          referent?: string;
        }>;
      };
      const state = record.state as { checked?: boolean; labels: Record<string, string> };
      const analysis = record.analysis as {
        correct: number;
        total: number;
        entries: Array<{ id: string; correct: boolean }>;
      };
      const checked = state.checked;
      this.body.append(node("p", "pinkie-il-problem", definition.sentence));
      const tools = node("div", "pinkie-il-role-tools");
      tools.setAttribute("role", "group");
      tools.setAttribute("aria-label", "选择语法角色");
      this.selectedRole ||= "subject";
      if (!checked) {
        this.body.append(
          node("p", "pinkie-il-source", "先选语法角色，再点原句片段；再次点击可以取消。"),
        );
        for (const [role, title] of Object.entries(ROLES)) {
          const pick = button(title, () => {
            this.selectedRole = role;
            for (const entry of tools.querySelectorAll<HTMLElement>("button")) {
              entry.setAttribute("aria-pressed", String(entry.dataset.role === role));
            }
          });
          pick.dataset.role = role;
          pick.setAttribute("aria-pressed", String(role === this.selectedRole));
          tools.append(pick);
        }
        this.body.append(tools);
      } else {
        this.body.append(
          node(
            "div",
            "pinkie-il-verdict",
            `对照示范：${analysis.correct} / ${analysis.total} 处一致`,
          ),
        );
      }
      const fragments = node("div", "pinkie-il-sentence");
      for (const segment of definition.segments) {
        const selected = state.labels[segment.id];
        const part = button(
          "",
          () => {
            if (this.busy) {
              return;
            }
            const live = this.visual.state as { checked?: boolean; labels: Record<string, string> };
            if (live.checked) {
              this.selectedSegment = segment.id;
            } else {
              const labels = live.labels;
              const role =
                labels[segment.id] === this.selectedRole ? "" : (this.selectedRole as string);
              if (role) {
                labels[segment.id] = role;
              } else {
                delete labels[segment.id];
              }
              this.enqueue("visual", { state: { labels: { [segment.id]: role } } });
            }
            preserve(this.element, () => this.renderContent());
            [...this.body.querySelectorAll<HTMLElement>("[data-pinkie-segment]")]
              .find((el) => el.dataset.pinkieSegment === segment.id)
              ?.focus({ preventScroll: true });
          },
          "pinkie-il-segment",
        );
        part.dataset.pinkieSegment = segment.id;
        part.append(node("span", "", segment.text));
        if (selected) {
          part.append(node("small", "", ROLES[selected]));
        }
        if (checked) {
          const result = analysis.entries.find((entry) => entry.id === segment.id) as {
            correct: boolean;
          };
          part.dataset.correct = String(result.correct);
          part.setAttribute("aria-pressed", String(segment.id === this.selectedSegment));
          if (!result.correct) {
            part.append(node("small", "pinkie-il-source", `示范：${ROLES[segment.role]}`));
          }
        } else {
          part.setAttribute("aria-pressed", String(Boolean(selected)));
        }
        fragments.append(part);
      }
      this.body.append(fragments);
      if (checked) {
        this.selectedSegment ||= definition.segments[0].id;
        const segment =
          definition.segments.find((s) => s.id === this.selectedSegment) || definition.segments[0];
        const detail = node("div", "pinkie-il-sentence-detail");
        detail.append(node("strong", "", `${segment.text.trim()} · ${ROLES[segment.role]}`));
        if (segment.explanation) {
          detail.append(node("p", "", segment.explanation));
        }
        if (segment.referent) {
          detail.append(node("p", "pinkie-il-keypoint", `指代：${segment.referent}`));
        }
        this.body.append(node("p", "pinkie-il-source", "点片段查看解析和指代关系。"), detail);
      }
      const act = button(
        checked ? "重新标注" : "核对本句",
        async () => {
          if (this.busy) {
            return;
          }
          this.busy = true;
          act.disabled = true;
          try {
            if (!(await this.flush())) {
              return;
            }
            await this.writeOne({ state: checked ? { reset: true } : { check: true } });
            if (!this.disposed && this.loaded) {
              preserve(this.element, () => this.renderContent());
            }
            this.say(checked ? "已开始新一轮标注" : "已核对，可点片段看解析");
          } catch (error) {
            this.say(errorText(error) || "暂时无法核对");
          } finally {
            this.busy = false;
            act.disabled = false;
          }
        },
        "pinkie-il-primary",
      );
      this.body.append(act);
    }
    labData(): {
      pairs: Array<{ id: string; key: string; bucket: number }>;
      output: Array<[string, number]>;
    } {
      const record = this.visual;
      const workers = (record.definition as { workers: number }).workers;
      const words = String(record.state.input)
        .toLowerCase()
        .split(/[^\p{L}\p{N}_]+/u)
        .filter(Boolean);
      if (!words.length || words.length > 80) {
        throw new Error("词频实验需要1–80个词，请缩短输入");
      }
      const partition = (key: string): number => {
        let hash = 0;
        for (let i = 0; i < key.length; i++) {
          hash = (Math.imul(31, hash) + key.charCodeAt(i)) | 0;
        }
        return (hash & 0x7fffffff) % workers;
      };
      const pairs = words.map((key, i) => ({ id: `pair-${i}`, key, bucket: partition(key) }));
      const counts = new Map<string, number>();
      for (const pair of pairs) {
        counts.set(pair.key, (counts.get(pair.key) || 0) + 1);
      }
      return { pairs, output: [...counts].toSorted((a, b) => a[0].localeCompare(b[0])) };
    }
    renderMapReduce(): void {
      this.cleanupDrawing();
      this.body.replaceChildren();
      const record = this.visual;
      const workers = (record.definition as { workers: number }).workers;
      const state = record.state as {
        phase: string;
        input: string;
        assignments: Record<string, number>;
        usedDemo?: boolean;
      };
      const { pairs, output } = this.labData();
      const phaseLabel = { input: "输入数据", map: "Map", shuffle: "Shuffle", reduce: "Reduce" };
      const nav = node("nav", "pinkie-il-flow");
      nav.setAttribute("aria-label", "词频实验阶段");
      for (const [key, title] of Object.entries(phaseLabel)) {
        const tag = node("span", "pinkie-il-lab-phase", title);
        tag.setAttribute("aria-current", String(key === state.phase));
        nav.append(tag);
      }
      this.body.append(nav);
      const input = node("textarea", "pinkie-il-answer");
      input.rows = 2;
      input.value = state.input;
      input.setAttribute("aria-label", "词频实验输入");
      input.maxLength = 2000;
      const liveState = (): typeof state => this.visual.state as typeof state;
      const apply = button("更新数据", () => {
        const before = this.visual.state;
        const next = input.value.trim();
        this.visual.state = { ...before, input: next };
        try {
          this.labData();
        } catch (error) {
          this.visual.state = before;
          this.say(errorText(error));
          return;
        }
        this.visual.state = { input: next, assignments: {}, usedDemo: false, phase: "input" };
        this.selectedPair = "";
        this.enqueue("visual", { state: { input: next, phase: "input" } });
        preserve(this.element, () => this.renderContent());
      });
      this.body.append(input, apply);
      const movePhase = (phase: string): void => {
        liveState().phase = phase;
        this.enqueue("visual", { state: { phase } });
        preserve(this.element, () => this.renderContent());
      };
      if (state.phase === "input") {
        this.body.append(
          node("p", "pinkie-il-source", "把输入拆成单词，每出现一次就产生一个 (key, 1)。"),
          button("运行 Map", () => movePhase("map"), "pinkie-il-primary"),
        );
        return;
      }
      this.body.append(
        node(
          "p",
          "pinkie-il-source",
          `${pairs.length}个键值对 · ${workers}个Reduce桶。相同key按同一分桶规则进入同桶。`,
        ),
      );
      const area = node("div", "pinkie-il-lab-area");
      const pool = node("div", "pinkie-il-pair-pool");
      pool.setAttribute("aria-label", "待分桶的键值对");
      const buckets = node("div", "pinkie-il-buckets");
      const place = (id: string, bucket: number, restoreFocus = false): void => {
        if (!pairs.some((pair) => pair.id === id)) {
          return;
        }
        liveState().assignments[id] = bucket;
        liveState().phase = "shuffle";
        this.selectedPair = "";
        this.enqueue("visual", { state: { assignments: { [id]: bucket }, phase: "shuffle" } });
        preserve(this.element, () => this.renderContent());
        if (restoreFocus) {
          this.body
            .querySelector<HTMLElement>(`[data-pinkie-bucket-button="${bucket}"]`)
            ?.focus({ preventScroll: true });
        }
      };
      const pairButton = (pair: { id: string; key: string }): HTMLElement => {
        const chip = node("div", "pinkie-il-button pinkie-il-pair", `(${pair.key}, 1)`);
        chip.setAttribute("role", "button");
        chip.tabIndex = 0;
        chip.addEventListener("click", (event) => {
          this.selectedPair = pair.id;
          for (const entry of this.body.querySelectorAll<HTMLElement>("[data-pinkie-pair]")) {
            entry.setAttribute("aria-pressed", String(entry.dataset.pinkiePair === pair.id));
          }
          this.say(`已选 ${pair.key}，点一个桶放入`);
          if (event.detail === 0) {
            this.body.querySelector<HTMLElement>("[data-pinkie-bucket-button]")?.focus();
          }
        });
        chip.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            chip.click();
          }
        });
        chip.draggable = true;
        chip.dataset.pinkiePair = pair.id;
        chip.setAttribute("aria-pressed", String(this.selectedPair === pair.id));
        chip.addEventListener("dragstart", (event) => {
          event.stopPropagation();
          event.dataTransfer?.setData(
            "application/x-pinkie-pair",
            JSON.stringify({ card: this.ref.id, session: this.ref.sessionKey, pair: pair.id }),
          );
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
          }
        });
        return chip;
      };
      for (const pair of pairs) {
        if (!Number.isInteger(state.assignments[pair.id])) {
          pool.append(pairButton(pair));
        }
      }
      if (!pool.children.length) {
        pool.append(node("p", "pinkie-il-source", "键值对已全部放入桶中"));
      }
      const carriesPair = (event: DragEvent): boolean =>
        Array.from(event.dataTransfer?.types ?? []).includes("application/x-pinkie-pair");
      for (let index = 0; index < workers; index++) {
        const bucket = node("div", "pinkie-il-bucket");
        bucket.dataset.pinkieBucket = String(index);
        bucket.append(node("strong", "", `桶 ${index + 1}`));
        const put = button(`放入桶 ${index + 1}`, (event) =>
          this.selectedPair
            ? place(
                this.selectedPair,
                index,
                event.detail === 0 && doc.activeElement === event.currentTarget,
              )
            : this.say("先点选一个键值对，或直接拖到这里"),
        );
        put.dataset.pinkieBucketButton = String(index);
        bucket.append(put);
        bucket.addEventListener("dragover", (event) => {
          if (!carriesPair(event)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = "move";
          }
        });
        bucket.addEventListener("drop", (event) => {
          if (!carriesPair(event)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          try {
            const drop = JSON.parse(
              event.dataTransfer?.getData("application/x-pinkie-pair") ?? "",
            ) as {
              card?: string;
              session?: string;
              pair: string;
            };
            if (drop.card === this.ref.id && drop.session === this.ref.sessionKey) {
              place(drop.pair, index);
            }
          } catch {
            /* Foreign drag data is not a pair. */
          }
        });
        for (const pair of pairs) {
          if (state.assignments[pair.id] === index) {
            bucket.append(pairButton(pair));
          }
        }
        buckets.append(bucket);
      }
      area.append(pool, buckets);
      this.body.append(
        node("p", "pinkie-il-source", "拖动键值对到桶中；也可以先点键值对，再点“放入桶”。"),
        area,
      );
      const ready = pairs.every((pair) => state.assignments[pair.id] === pair.bucket);
      const actions = node("div", "pinkie-il-actions");
      actions.append(
        button("核对分桶", () => {
          const assigned = liveState().assignments;
          const unassigned = pairs.filter((pair) => !Number.isInteger(assigned[pair.id]));
          const wrong = pairs.find(
            (pair) => Number.isInteger(assigned[pair.id]) && assigned[pair.id] !== pair.bucket,
          );
          this.say(
            unassigned.length
              ? `还有${unassigned.length}个键值对没有分桶`
              : wrong
                ? `${wrong.key} 按本实验规则应进入桶 ${wrong.bucket + 1}，相同key必须进入同桶`
                : "分桶正确，可以运行 Reduce",
          );
        }),
      );
      actions.append(
        button("演示自动分桶", () => {
          const assignments = Object.fromEntries(pairs.map((pair) => [pair.id, pair.bucket]));
          Object.assign(this.visual.state, { assignments, usedDemo: true, phase: "shuffle" });
          this.enqueue("visual", { state: { assignments, demonstrate: true, phase: "shuffle" } });
          preserve(this.element, () => this.renderContent());
        }),
      );
      const reduce = button("运行 Reduce", () => movePhase("reduce"), "pinkie-il-primary");
      reduce.disabled = !ready;
      actions.append(reduce);
      this.body.append(actions);
      if (state.usedDemo) {
        this.body.append(
          node("p", "pinkie-il-source", "已使用自动分桶示范，可以修改输入再自己试一次。"),
        );
      }
      if (state.phase === "reduce") {
        const results = node("div", "pinkie-il-reduce-output");
        results.append(node("strong", "", "Reduce 输出：每个key的值相加"));
        for (const [key, count] of output) {
          results.append(
            node(
              "div",
              "pinkie-il-reduce-row",
              `${key}：${Array.from({ length: count }, () => "1").join(" + ")} = ${count}`,
            ),
          );
        }
        this.body.append(results);
      }
      this.body.append(
        button("问碧琪这一步", async () => {
          try {
            if (!(await this.flush())) {
              return;
            }
            await call("chat.send", {
              sessionKey: this.ref.sessionKey,
              idempotencyKey: uid(),
              message: `请解释我当前MapReduce实验的这一步。\nactivity_id: ${this.ref.id}\n实际状态：${JSON.stringify(this.visual.state)}\n根据实际输入和分桶解释，不要把操作次数当成已经掌握。`,
            });
            this.say("已把当前实验状态交给碧琪");
          } catch (error) {
            this.say(errorText(error) || "暂时无法发送问题");
          }
        }),
      );
    }
    renderPlot(): void {
      this.cleanupDrawing();
      this.body.replaceChildren();
      const formula = node("div", "pinkie-il-formula");
      formula.setAttribute("aria-live", "off");
      const plot = node("div", "pinkie-il-plot");
      const controls = node("div", "pinkie-il-parameters");
      this.body.append(formula, plot, controls);
      const inputNodes = new Map<string, { input: HTMLInputElement; value: HTMLElement }>();
      type Parameter = { key: string; label: string; min: number; max: number; step: number };
      const definition = this.visual.definition as {
        family: string;
        domain: [number, number];
        parameters: Parameter[];
      };
      // Keep one coordinate scale for the full slider range. Rescaling on each
      // input made a*x² look unchanged when only its opening changed.
      const parameter = (key: string): Parameter =>
        definition.parameters.find((p) => p.key === key) as Parameter;
      const extrema = (key: string, factor: number): [number, number] => {
        const p = parameter(key);
        const values = [p.min * factor, p.max * factor];
        return [Math.min(...values), Math.max(...values)];
      };
      const envelopes =
        definition.family === "sine"
          ? [
              -Math.max(Math.abs(parameter("a").min), Math.abs(parameter("a").max)),
              Math.max(Math.abs(parameter("a").min), Math.abs(parameter("a").max)),
            ]
          : Array.from({ length: 241 }, (_, i) => {
              const x =
                definition.domain[0] + ((definition.domain[1] - definition.domain[0]) * i) / 240;
              const terms =
                definition.family === "linear"
                  ? [extrema("a", x), extrema("b", 1)]
                  : [extrema("a", x * x), extrema("b", x), extrema("c", 1)];
              return [
                terms.reduce((sum, term) => sum + term[0], 0),
                terms.reduce((sum, term) => sum + term[1], 0),
              ];
            }).flat();
      let ymin = Math.min(0, ...envelopes);
      let ymax = Math.max(0, ...envelopes);
      const padding = Math.max(0.5, (ymax - ymin) * 0.08);
      ymin -= padding;
      ymax += padding;
      const values = (): Record<string, number> =>
        this.visual.state.values as Record<string, number>;
      for (const p of definition.parameters) {
        const label = node("label", "pinkie-il-parameter");
        const caption = node("span");
        const value = node("output");
        const input = node("input");
        input.type = "range";
        input.min = String(p.min);
        input.max = String(p.max);
        input.step = String(p.step);
        input.value = String(values()[p.key]);
        input.setAttribute("aria-label", p.label);
        caption.append(node("span", "", p.label), value);
        label.append(caption, input);
        controls.append(label);
        inputNodes.set(p.key, { input, value });
        input.addEventListener("input", () => {
          const next = Number(input.value);
          values()[p.key] = next;
          this.enqueue("visual", { state: { values: { [p.key]: next } } });
          this.scheduleDraw();
        });
      }
      const clip = `il-plot-${uid()}`;
      this.draw = () => {
        if (!this.loaded || !this.visible || !this.expanded || this.disposed) {
          return;
        }
        const live = this.visual.definition as typeof definition;
        const v = values();
        const { a = 1, b = 0, c = 0 } = v;
        const pretty = (x: number): string => Number(x.toPrecision(4)).toString();
        const compute = (x: number): number =>
          live.family === "linear"
            ? a * x + b
            : live.family === "sine"
              ? a * Math.sin(b * x + c)
              : a * x * x + b * x + c;
        formula.textContent = formatPlotFormula(live.family, { a, b, c });
        for (const [key, entry] of inputNodes) {
          entry.input.value = String(v[key]);
          entry.value.textContent = pretty(v[key]);
        }
        const width = Math.max(240, Math.floor(plot.clientWidth || 480));
        const height = 232;
        const left = 54;
        const right = width - 16;
        const top = 24;
        const bottom = height - 34;
        const [xmin, xmax] = live.domain;
        const points = Array.from({ length: 241 }, (_, i) => {
          const x = xmin + ((xmax - xmin) * i) / 240;
          return [x, compute(x)];
        });
        const sx = (x: number): number => left + ((x - xmin) / (xmax - xmin)) * (right - left);
        const sy = (y: number): number => bottom - ((y - ymin) / (ymax - ymin)) * (bottom - top);
        const svgNode = (
          tag: string,
          attrs?: Record<string, unknown>,
          text?: string,
        ): SVGElement => {
          const el = doc.createElementNS("http://www.w3.org/2000/svg", tag) as SVGElement;
          for (const [key, attr] of Object.entries(attrs || {})) {
            el.setAttribute(key, String(attr));
          }
          if (text !== undefined) {
            el.textContent = text;
          }
          return el;
        };
        const svg = svgNode("svg", {
          viewBox: `0 0 ${width} ${height}`,
          role: "img",
          "aria-label": `${formula.textContent}，横坐标${xmin}至${xmax}`,
        });
        const defs = svgNode("defs");
        const clipPath = svgNode("clipPath", { id: clip });
        clipPath.append(
          svgNode("rect", { x: left, y: top, width: right - left, height: bottom - top }),
        );
        defs.append(clipPath);
        svg.append(defs);
        const tickCount = width < 400 ? 3 : 5;
        for (let index = 0; index < tickCount; index++) {
          const x = xmin + ((xmax - xmin) * index) / (tickCount - 1);
          const y = ymin + ((ymax - ymin) * index) / (tickCount - 1);
          svg.append(
            svgNode("line", {
              x1: sx(x),
              x2: sx(x),
              y1: top,
              y2: bottom,
              class: "pinkie-il-gridline",
            }),
          );
          svg.append(
            svgNode("line", {
              x1: left,
              x2: right,
              y1: sy(y),
              y2: sy(y),
              class: "pinkie-il-gridline",
            }),
          );
          svg.append(
            svgNode(
              "text",
              {
                x: sx(x),
                y: bottom + 18,
                "text-anchor": index === 0 ? "start" : index === tickCount - 1 ? "end" : "middle",
              },
              pretty(x),
            ),
          );
          svg.append(
            svgNode("text", { x: left - 7, y: sy(y) + 4, "text-anchor": "end" }, pretty(y)),
          );
        }
        if (xmin <= 0 && xmax >= 0) {
          svg.append(
            svgNode("line", { x1: sx(0), x2: sx(0), y1: top, y2: bottom, class: "pinkie-il-axis" }),
          );
        }
        svg.append(
          svgNode("line", { x1: left, x2: right, y1: sy(0), y2: sy(0), class: "pinkie-il-axis" }),
        );
        svg.append(svgNode("text", { x: 4, y: 13 }, "f(x)"));
        svg.append(svgNode("text", { x: right, y: height - 2, "text-anchor": "end" }, "x"));
        svg.append(
          svgNode("path", {
            d: points
              .map(([x, y], index) => `${index ? "L" : "M"}${sx(x).toFixed(2)},${sy(y).toFixed(2)}`)
              .join(" "),
            "clip-path": `url(#${clip})`,
            class: "pinkie-il-curve",
          }),
        );
        plot.replaceChildren(svg);
      };
      const observer = deps.createResizeObserver(() => this.scheduleDraw());
      if (observer) {
        this.resize = observer;
        observer.observe(plot);
      }
      this.draw();
    }
    scheduleDraw(): void {
      if (this.frame || !this.draw) {
        return;
      }
      this.frame = deps.requestAnimationFrame(() => {
        this.frame = 0;
        this.draw?.();
      });
    }
    renderFlow(): void {
      this.cleanupDrawing();
      this.body.replaceChildren();
      const definition = this.visual.definition as {
        steps: Array<{
          id: string;
          label: string;
          description?: string;
          input?: string;
          output?: string;
        }>;
      };
      const state = this.visual.state as { selectedStep?: string };
      const steps = node("nav", "pinkie-il-flow");
      steps.setAttribute("aria-label", "流程步骤");
      const detail = node("div", "pinkie-il-flow-detail");
      detail.setAttribute("aria-live", "polite");
      const show = (id: string | undefined): void => {
        const step = definition.steps.find((entry) => entry.id === id) || definition.steps[0];
        for (const entry of steps.querySelectorAll<HTMLElement>("button")) {
          entry.setAttribute("aria-current", String(entry.dataset.step === step.id));
        }
        detail.replaceChildren(node("strong", "", step.label));
        if (step.description) {
          detail.append(node("p", "", step.description));
        }
        if (step.input) {
          detail.append(node("p", "pinkie-il-flow-data", `输入：${step.input}`));
        }
        if (step.output) {
          detail.append(node("p", "pinkie-il-flow-data", `输出：${step.output}`));
        }
      };
      for (const [index, step] of definition.steps.entries()) {
        if (index) {
          const arrow = node("span", "pinkie-il-flow-arrow", "→");
          arrow.setAttribute("aria-hidden", "true");
          steps.append(arrow);
        }
        const pick = button(step.label, () => {
          (this.visual.state as { selectedStep?: string }).selectedStep = step.id;
          show(step.id);
          this.enqueue("visual", { state: { selectedStep: step.id } });
        });
        pick.dataset.step = step.id;
        steps.append(pick);
      }
      this.body.append(steps, detail);
      show(state.selectedStep);
    }
  }

  const cardKey = (ref: LearningInlineRef): string => `${ref.sessionKey}:${ref.kind}:${ref.id}`;
  function bind(slot: SlotElement): void {
    if (!slot.isConnected || stopped) {
      return;
    }
    let root = roots.get(slot);
    if (!root) {
      root = { items: new Map(), limit: 12 };
      roots.set(slot, root);
      if (!patched.has(slot)) {
        patched.add(slot);
        for (const property of [
          "pinkieLearningCards",
          "pinkieLearningSource",
          "pinkieLearningSession",
        ] as const) {
          let value: unknown = slot[property];
          Object.defineProperty(slot, property, {
            configurable: true,
            get: () => value,
            set(next: unknown) {
              value = next;
              enqueueRoot(slot);
            },
          });
        }
      }
    }
    const sessionKey = ownerSession(slot);
    // An aggregate work card owns the interaction. Expanded native tool rows
    // inside its lazy body must not mount the same card a second time.
    const nested = slot.closest(
      ".chat-work-group, .chat-session-activity, .chat-activity-group__body",
    );
    const supplied: unknown[] = nested
      ? []
      : Array.isArray(slot.pinkieLearningCards)
        ? (slot.pinkieLearningCards as unknown[])
        : rawRefs(slot.pinkieLearningSource);
    const refs = [
      ...new Map(
        supplied
          .filter((ref): ref is LearningInlineRef => validRef(ref) && ref.sessionKey === sessionKey)
          .map((ref) => [`${ref.kind}:${ref.id}`, ref]),
      ).values(),
    ];
    try {
      deps.deskChat()?.bind?.(slot, supplied, sessionKey);
    } catch (error) {
      console.warn("[desk-chat] bind", error);
    }
    const shown = refs.slice(0, root.limit);
    const keys = new Set(shown.map(cardKey));
    for (const [key, view] of root.items) {
      if (!keys.has(key)) {
        view.dispose();
        view.element.remove();
        root.items.delete(key);
      }
    }
    for (const ref of shown) {
      const key = cardKey(ref);
      const existing = root.items.get(key);
      if (!existing) {
        root.items.set(key, new View(ref, slot));
      } else {
        if (existing.title.textContent !== (ref.title || "互动学习")) {
          existing.title.textContent = ref.title || "互动学习";
        }
        if ((ref.revision || 0) > (existing.ref.revision || 0)) {
          existing.ref = ref;
          if (!existing.pending.size) {
            void existing.load(true);
          }
        }
      }
    }
    if (refs.length > root.limit) {
      const current = root;
      if (!current.more) {
        current.more = button("", () => {
          current.limit += 12;
          bind(slot);
        });
      }
      current.more.textContent = `再显示${Math.min(12, refs.length - current.limit)}条互动内容`;
      slot.append(current.more);
    } else {
      root.more?.remove();
      root.more = null;
    }
  }
  function enqueueRoot(slot: SlotElement): void {
    if (stopped) {
      return;
    }
    pendingRoots.add(slot);
    if (queued) {
      return;
    }
    queued = true;
    deps.queueMicrotask(() => {
      queued = false;
      for (const entry of pendingRoots) {
        if (entry.isConnected) {
          bind(entry);
        }
      }
      pendingRoots.clear();
      for (const [entry, root] of roots) {
        if (!entry.isConnected) {
          for (const view of root.items.values()) {
            view.dispose();
          }
          roots.delete(entry);
        }
      }
    });
  }
  function scan(root: ParentNode | null | undefined): void {
    if ((root as Element | null)?.matches?.(SLOT)) {
      enqueueRoot(root as SlotElement);
    }
    for (const slot of root?.querySelectorAll?.<SlotElement>(SLOT) || []) {
      enqueueRoot(slot);
    }
  }

  const onLearningState = (event: Event): void => {
    const remote = (event as CustomEvent).detail as
      | { sessionKey?: string; revision: number; enabled?: boolean; current?: QuizActivity }
      | undefined;
    const session = remote?.sessionKey;
    if (!remote || !session || (sessionRevisions.get(session) ?? -1) >= remote.revision) {
      return;
    }
    sessionRevisions.set(session, remote.revision);
    for (const view of views) {
      if (
        view.ref.sessionKey !== session ||
        view.ref.kind !== "quiz" ||
        !view.data ||
        !view.loaded
      ) {
        continue;
      }
      if (remote.current?.id === view.ref.id) {
        view.data.activity = remote.current;
      }
      view.data.readOnly = !remote.enabled || remote.current?.id !== view.ref.id;
      if (!view.busy) {
        preserve(view.element, () => view.renderQuiz());
      }
    }
  };
  const pause = (): void => {
    for (const view of views) {
      void view.flush();
      view.cleanupDrawing();
    }
  };
  const resume = (): void => {
    for (const view of views) {
      if (view.loaded && view.data && view.visible && view.expanded) {
        if (view.ref.kind === "function_plot") {
          view.renderPlot();
        } else if (
          PRACTICE.includes(view.ref.kind) ||
          EXPLORE.includes(view.ref.kind) ||
          DEVICE.includes(view.ref.kind)
        ) {
          preserve(view.element, () => view.renderContent());
        }
      }
    }
  };
  const onVisibility = (): void => (doc.hidden ? pause() : resume());
  const onDeviceReady = (): void => {
    for (const view of views) {
      if (view.loaded && view.visible && view.expanded && DEVICE.includes(view.ref.kind)) {
        preserve(view.element, () => view.renderContent());
      }
    }
  };
  let observer: DomWatchLike | null = null;
  let started = false;

  function start(): void {
    if (started || stopped) {
      return;
    }
    started = true;
    observer = deps.createDomObserver((records) => {
      let removed = false;
      for (const record of records) {
        if ((record.target as Element).closest?.(".pinkie-learning-inline-slot")) {
          continue;
        }
        for (const added of record.addedNodes) {
          if (added.nodeType === 1) {
            scan(added as Element);
          }
        }
        removed ||= record.removedNodes.length > 0;
      }
      if (removed && roots.size) {
        for (const slot of roots.keys()) {
          if (!slot.isConnected) {
            enqueueRoot(slot);
          }
        }
      }
    });
    observer?.watch(doc.documentElement, { childList: true });
    scan(doc);
    win.addEventListener("pinkie:learning-state", onLearningState);
    doc.addEventListener("visibilitychange", onVisibility);
    win.addEventListener("pinkie:app-background", pause);
    win.addEventListener("pinkie:app-foreground", resume);
    win.addEventListener("pinkie:learning-device-ready", onDeviceReady);
    win.addEventListener("pagehide", pause);
  }
  function stop(): void {
    if (stopped) {
      return;
    }
    stopped = true;
    observer?.disconnect();
    observer = null;
    intersection?.disconnect();
    win.removeEventListener("pinkie:learning-state", onLearningState);
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pinkie:app-background", pause);
    win.removeEventListener("pinkie:app-foreground", resume);
    win.removeEventListener("pinkie:learning-device-ready", onDeviceReady);
    win.removeEventListener("pagehide", pause);
    for (const root of roots.values()) {
      for (const view of root.items.values()) {
        view.dispose();
        view.element.remove();
      }
      root.more?.remove();
    }
    roots.clear();
    pendingRoots.clear();
  }

  return {
    mount(ref, slot) {
      if (!validRef(ref)) {
        throw new Error("练习引用不正确");
      }
      const target = slot as SlotElement;
      target.classList.add("pinkie-learning-inline-slot");
      target.dataset.pinkieLearningSlot = uid();
      target.pinkieLearningSession = ref.sessionKey;
      target.pinkieLearningCards = [ref];
      enqueueRoot(target);
    },
    hasActivity: (sessionKey, id) =>
      [...views].some(
        (view) =>
          !view.disposed &&
          view.element.isConnected &&
          view.ref.sessionKey === sessionKey &&
          view.ref.id === id,
      ),
    stats: () => ({
      slots: roots.size,
      cards: views.size,
      loaded: [...views].filter((view) => view.loaded).length,
      requests: reads.size,
    }),
    start,
    stop,
  };
}
