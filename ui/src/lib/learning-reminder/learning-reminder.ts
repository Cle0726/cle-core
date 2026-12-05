// Control UI module for the learning-mode top-bar exam countdown reminder,
// migrated from the legacy `laolao-learning-reminder.js` injection. All
// browser globals (gateway request, timers, rAF, and the size- and
// DOM-change observers) are passed in explicitly via
// `createLearningReminder`'s `deps` argument instead of being read from
// global singletons, so this module has zero side effects at import
// time and is fully unit-testable.

// ---------- constants ----------

/** DOM id of the reminder's single rendered element. */
export const ID = "pinkie-learning-reminder";

/** Selectors whose insertion/removal/attribute changes should re-run `reconcile()`. */
export const MOUNTS =
  "header.topbar, .topnav-shell__content, .dashboard-header, .chat-pane__header, .pk-workspace-header";

/** Fallback header-bar selectors tried in order when no visible `.laolao-usage` bar is found. */
export const HEADER_FALLBACKS = [
  ".dashboard-header",
  ".chat-pane__header",
  ".pk-workspace-header",
  ".topnav-shell",
  "header.topbar",
] as const;

/** Window events that simply re-queue a `reconcile()` pass. */
export const EVENTS = [
  "pinkie:session-selected",
  "laolao:modechange",
  "popstate",
  "pinkie:study-desk-view",
  "pinkie:study-desk-mounted",
  "pinkie:desk-chat-ready",
] as const;

export const LEARNING_KEY_RE = /^agent:learning:/;
export const OWNER_RE = /^agent:([^:]+):/;

/** Minimum gap between two non-forced reads of the desk-today RPC. */
export const READ_GAP_MS = 30_000;
/** Poll interval once a read has succeeded. */
export const POLL_MS = 60_000;
/** Poll interval while the last read is in error. */
export const POLL_ERROR_MS = 15_000;
export const RPC_METHOD = "pinkie.learning.desk.today";
export const RPC_TIMEOUT_MS = 12_000;

// ---------- data shapes ----------

export interface LearningReminderExam {
  name: string;
  date?: string | null;
  daysLeft?: number | null;
}

export interface LearningReminderDeskToday {
  exams: LearningReminderExam[];
}

// ---------- pure helpers ----------

/** Returns `value` unchanged when it is a learning-mode session key, else `''`. */
export function learningKey(value: string | null | undefined): string {
  return LEARNING_KEY_RE.test(value || "") ? (value as string) : "";
}

/** Extracts the `<owner>` segment from an `agent:<owner>:...` session key, or `''`. */
export function ownerOf(key: string | null | undefined): string {
  return OWNER_RE.exec(key ?? "")?.[1] ?? "";
}

// ---------- activity / visibility ----------

export interface ActiveCheckInput {
  modeAttr: string | null | undefined;
  key: string | null | undefined;
}

/**
 * True when the learning reminder should be considered on-screen: the root
 * mode attribute is `'learning'` and the current session key's owner (if
 * any) is also `'learning'` (an empty owner means "no session yet", which
 * still counts as active for the main learning agent).
 */
export function isActive({ modeAttr, key }: ActiveCheckInput): boolean {
  if (modeAttr !== "learning") {
    return false;
  }
  const owner = ownerOf(key);
  return owner === "" || owner === "learning";
}

/** Formats an exam's remaining days as the short label shown in a chip. */
export function dayLabel(exam: LearningReminderExam): string {
  const days = exam.daysLeft;
  if (typeof days !== "number" || !Number.isFinite(days)) {
    return "待定";
  }
  if (days === 0) {
    return "今天";
  }
  if (days < 0) {
    return `已过 ${Math.abs(days)} 天`;
  }
  return `${days} 天`;
}

/** Filters to valid (named) exams and returns them sorted by soonest `daysLeft` first, without mutating `list`. */
export function sortExams(
  list: readonly LearningReminderExam[] | null | undefined,
): LearningReminderExam[] {
  return (Array.isArray(list) ? list : [])
    .filter((e): e is LearningReminderExam => Boolean(e && typeof e.name === "string"))
    .toSorted((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity));
}

/** True when `node` is not hidden/inert, has rendered height, and is not `visibility: hidden`. */
export function isVisible(node: Element | null | undefined, win: Window): node is Element {
  return Boolean(
    node &&
    !node.closest("[hidden], [inert]") &&
    node.getBoundingClientRect().height > 0 &&
    win.getComputedStyle(node).visibility !== "hidden",
  );
}

// ---------- DOM construction (pure builders; caller mounts the result) ----------

function createEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.className = cls;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/** Builds one `span.pinkie-learning-reminder__exam` chip per exam, matching the legacy `paint()` DOM shape. */
export function buildChips(
  doc: Document,
  exams: readonly LearningReminderExam[],
): HTMLSpanElement[] {
  const chips: HTMLSpanElement[] = [];
  exams.forEach((exam, i) => {
    const chip = createEl(doc, "span", "pinkie-learning-reminder__exam");
    chip.dataset.nearest = String(i === 0);
    const hasPositiveDays =
      typeof exam.daysLeft === "number" && Number.isFinite(exam.daysLeft) && exam.daysLeft > 0;
    chip.append(
      createEl(doc, "span", "pinkie-learning-reminder__name", exam.name),
      createEl(
        doc,
        "b",
        "pinkie-learning-reminder__days",
        hasPositiveDays ? String(exam.daysLeft) : dayLabel(exam),
      ),
    );
    if (hasPositiveDays) {
      chip.append(createEl(doc, "span", "pinkie-learning-reminder__unit", "天"));
    }
    if (exam.date) {
      chip.title = `${exam.name} ${exam.date}`;
    }
    chips.push(chip);
  });
  return chips;
}

/** Builds the reminder's `aria-label`: `考试倒计时：<name> <dayLabel>，...`. */
export function ariaLabel(exams: readonly LearningReminderExam[]): string {
  return `考试倒计时：${exams.map((e) => `${e.name} ${dayLabel(e)}`).join("，")}`;
}

// ---------- controller (explicit DI; no module-load side effects) ----------

/** One mutation-style record as reported by `deps.createObserver`'s callback. */
export interface LearningReminderObserverRecord {
  type?: string;
  addedNodes?: ArrayLike<Node>;
  removedNodes?: ArrayLike<Node>;
}

/** Handle returned by `deps.observeResize`. */
export interface LearningReminderObserverHandle {
  disconnect(): void;
}

/** Handle returned by `deps.createObserver`. */
export interface LearningReminderDomWatcher extends LearningReminderObserverHandle {
  observe(target: Node, options?: unknown): void;
  watch(target: Node, options?: unknown): void;
}

export interface LearningReminderDeps {
  doc: Document;
  win: Window;
  request: (method: string, params: unknown, timeout: number) => Promise<unknown>;
  now: () => number;
  setTimeout: (handler: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  requestAnimationFrame: (callback: () => void) => number;
  cancelAnimationFrame: (id: number) => void;
  observeResize: (target: Element, callback: () => void) => LearningReminderObserverHandle;
  createObserver: (
    callback: (records: LearningReminderObserverRecord[]) => void,
  ) => LearningReminderDomWatcher;
  /** Overrides the 6 legacy session-key lookups (URL param, desk singleton, chat panes, app-shell, sidebar). */
  sessionKeySources?: Array<() => string>;
}

export interface LearningReminderState {
  readonly key: string;
  readonly data: LearningReminderDeskToday | null;
  readonly error: string;
  readonly readAt: number;
  readonly hasNode: boolean;
}

export interface LearningReminderController {
  refresh(force?: boolean): Promise<void>;
  reconcile(): void;
  queue(): void;
  paint(): void;
  fit(): void;
  remove(): void;
  start(): void;
  dispose(): void;
  readonly state: LearningReminderState;
}

/** Default replacements for the legacy 6 session-key lookups, in their original order. */
function buildDefaultSessionKeySources(doc: Document, win: Window): Array<() => string> {
  type WithSessionKey = { sessionKey?: string; state?: { sessionKey?: string } };
  return [
    () => {
      try {
        return new URL(win.location.href).searchParams.get("session") || "";
      } catch {
        return "";
      }
    },
    () =>
      (win as unknown as Record<string, { sessionKey?: () => string } | undefined>)[
        "__pinkieStudyDesk"
      ]?.sessionKey?.() || "",
    () =>
      Array.from(doc.querySelectorAll("openclaw-chat-pane"))
        .map(
          (pane) =>
            (pane as unknown as WithSessionKey).state?.sessionKey ||
            (pane as unknown as WithSessionKey).sessionKey ||
            "",
        )
        .find((value) => learningKey(value)) || "",
    () =>
      (doc.querySelector("openclaw-app-shell") as unknown as { activeSessionKey?: string } | null)
        ?.activeSessionKey || "",
    () =>
      (
        doc.querySelector("openclaw-app-shell") as unknown as {
          context?: { gateway?: { snapshot?: { sessionKey?: string } } };
        } | null
      )?.context?.gateway?.snapshot?.sessionKey || "",
    () =>
      (doc.querySelector(".sidebar-recent-session--active[data-session-key]") as HTMLElement | null)
        ?.dataset.sessionKey || "",
  ];
}

export function createLearningReminder(deps: LearningReminderDeps): LearningReminderController {
  const {
    doc,
    win,
    request,
    now,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    requestAnimationFrame: requestFrame,
    cancelAnimationFrame: cancelFrame,
    observeResize,
    createObserver,
  } = deps;
  const sessionKeySources = deps.sessionKeySources ?? buildDefaultSessionKeySources(doc, win);

  interface InternalState {
    key: string;
    generation: number;
    node: HTMLDivElement | null;
    host: Element | null;
    data: LearningReminderDeskToday | null;
    error: string;
    timer: number;
    frame: number;
    pending: object | null;
    readAt: number;
  }

  const state: InternalState = {
    key: "",
    generation: 0,
    node: null,
    host: null,
    data: null,
    error: "",
    timer: 0,
    frame: 0,
    pending: null,
    readAt: 0,
  };
  let resizeHandle: LearningReminderObserverHandle | null = null;

  function sessionKey(): string {
    const found = sessionKeySources.map((source) => source()).find((value) => learningKey(value));
    if (found) {
      return found;
    }
    return doc.documentElement.dataset.laolaoMode === "learning" ? "agent:learning:main" : "";
  }

  function active(): boolean {
    return isActive({ modeAttr: doc.documentElement.dataset.laolaoMode, key: sessionKey() });
  }

  function header(): Element | undefined {
    const usage = Array.from(doc.querySelectorAll(".laolao-usage")).find((node) =>
      isVisible(node, win),
    );
    const bar = usage?.parentElement;
    if (bar && isVisible(bar, win)) {
      return bar;
    }
    return (
      HEADER_FALLBACKS.map((selector) => doc.querySelector(selector)).find((node) =>
        isVisible(node, win),
      ) ?? undefined
    );
  }

  function examsList(): LearningReminderExam[] {
    return sortExams(state.data?.exams);
  }

  function paint(): void {
    if (!state.node) {
      return;
    }
    const list = examsList();
    state.node.replaceChildren(...buildChips(doc, list));
    state.node.dataset.stale = String(Boolean(state.error));
    state.node.setAttribute("aria-label", ariaLabel(list));
    fit();
  }

  function fit(): void {
    const { node, host } = state;
    if (!node || !host) {
      return;
    }
    node.hidden = !node.children.length;
    if (node.hidden) {
      return;
    }
    const over = () =>
      node.scrollWidth > node.clientWidth + 1 || host.scrollWidth > host.clientWidth + 1;
    node.dataset.density = "full";
    if (over()) {
      node.dataset.density = "nearest";
    }
    if (over()) {
      node.hidden = true;
    }
  }

  function stopTimer(): void {
    clearTimeoutFn(state.timer);
    state.timer = 0;
  }

  function scheduleRead(): void {
    stopTimer();
    if (active() && !doc.hidden && doc.documentElement.dataset.pinkieStudyDesk !== "desk") {
      state.timer = setTimeoutFn(() => void refresh(true), state.error ? POLL_ERROR_MS : POLL_MS);
    }
  }

  async function refresh(force = false): Promise<void> {
    if (!active() || doc.hidden || !state.node) {
      return;
    }
    if (state.pending || (!force && now() - state.readAt < READ_GAP_MS)) {
      scheduleRead();
      return;
    }
    const currentKey = state.key;
    const generation = state.generation;
    const pending = {};
    state.pending = pending;
    try {
      const result = (await request(RPC_METHOD, { sessionKey: currentKey }, RPC_TIMEOUT_MS)) as
        | LearningReminderDeskToday
        | null
        | undefined;
      if (!result || !Array.isArray(result.exams)) {
        throw new Error("invalid desk response");
      }
      if (generation !== state.generation || currentKey !== sessionKey() || !active()) {
        return;
      }
      state.data = result;
      state.error = "";
      state.readAt = now();
      paint();
    } catch (error) {
      if (generation !== state.generation || currentKey !== sessionKey() || !active()) {
        return;
      }
      const message = error instanceof Error ? error.message : "";
      state.error = message || "unavailable";
      paint();
    } finally {
      if (state.pending === pending) {
        state.pending = null;
        scheduleRead();
      }
    }
  }

  function remove(): void {
    stopTimer();
    resizeHandle?.disconnect();
    resizeHandle = null;
    state.node?.remove();
    state.host?.classList.remove("pinkie-learning-reminder-host");
    state.node = null;
    state.host = null;
  }

  function reconcile(): void {
    if (state.key !== sessionKey()) {
      state.generation += 1;
      state.key = sessionKey();
      state.pending = null;
      state.data = null;
      state.error = "";
      state.readAt = 0;
      remove();
    }
    const host =
      active() && doc.documentElement.dataset.pinkieStudyDesk !== "desk" ? header() : undefined;
    if (!host) {
      if (state.node) {
        remove();
      }
      return;
    }
    if (!state.node) {
      const line = doc.createElement("div");
      line.className = "pinkie-learning-reminder";
      line.id = ID;
      line.setAttribute("role", "status");
      state.node = line;
      paint();
    }
    if (state.host !== host || state.node.parentNode !== host) {
      state.host?.classList.remove("pinkie-learning-reminder-host");
      state.host = host;
      host.classList.add("pinkie-learning-reminder-host");
      const usage =
        Array.from(host.querySelectorAll(".laolao-usage")).find(
          (node) => node.parentElement === host,
        ) ?? null;
      host.insertBefore(
        state.node,
        usage ??
          host.querySelector(
            ":scope > .dashboard-header__actions, :scope > .topnav-shell__actions, :scope > .pk-workspace-header__views",
          ),
      );
      resizeHandle?.disconnect();
      resizeHandle = observeResize(host, () => queue());
    }
    fit();
    void refresh();
  }

  function queue(): void {
    if (!state.frame) {
      state.frame = requestFrame(() => {
        state.frame = 0;
        reconcile();
      });
    }
  }

  let domWatcher: LearningReminderDomWatcher | null = null;

  function attachObservers(): void {
    domWatcher?.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["data-laolao-mode", "data-pinkie-study-desk"],
    });
    domWatcher?.watch(doc.body, {
      childList: true,
      attributes: true,
      attributeFilter: ["data-laolao-mode-label"],
    });
  }

  function onMutations(records: LearningReminderObserverRecord[]): void {
    const touchesMount = (node: Node): boolean =>
      node.nodeType === 1 &&
      ((node as Element).matches(MOUNTS) || Boolean((node as Element).querySelector(MOUNTS)));
    const hit = records.some(
      (record) =>
        record.type === "attributes" ||
        Array.from(record.addedNodes ?? []).some(touchesMount) ||
        Array.from(record.removedNodes ?? []).some(touchesMount),
    );
    if (hit) {
      queue();
    }
  }

  function onLearningState(): void {
    if (active() && !doc.hidden) {
      state.readAt = 0;
      queue();
    }
  }

  function onVisibilityChange(): void {
    if (doc.hidden) {
      stopTimer();
    } else {
      state.readAt = 0;
      queue();
    }
  }

  function onResize(): void {
    queue();
  }

  function onPageHide(): void {
    state.generation += 1;
    state.pending = null;
    domWatcher?.disconnect();
    remove();
  }

  function onPageShow(): void {
    attachObservers();
    queue();
  }

  function start(): void {
    domWatcher = createObserver(onMutations);
    attachObservers();
    for (const name of EVENTS) {
      win.addEventListener(name, queue);
    }
    win.addEventListener("pinkie:learning-state", onLearningState);
    doc.addEventListener("visibilitychange", onVisibilityChange);
    win.addEventListener("resize", onResize);
    win.addEventListener("pagehide", onPageHide);
    win.addEventListener("pageshow", onPageShow);
    queue();
  }

  function dispose(): void {
    stopTimer();
    resizeHandle?.disconnect();
    resizeHandle = null;
    domWatcher?.disconnect();
    domWatcher = null;
    for (const name of EVENTS) {
      win.removeEventListener(name, queue);
    }
    win.removeEventListener("pinkie:learning-state", onLearningState);
    doc.removeEventListener("visibilitychange", onVisibilityChange);
    win.removeEventListener("resize", onResize);
    win.removeEventListener("pagehide", onPageHide);
    win.removeEventListener("pageshow", onPageShow);
    if (state.frame) {
      cancelFrame(state.frame);
      state.frame = 0;
    }
    remove();
  }

  return {
    refresh,
    reconcile,
    queue,
    paint,
    fit,
    remove,
    start,
    dispose,
    get state(): LearningReminderState {
      return {
        key: state.key,
        data: state.data,
        error: state.error,
        readAt: state.readAt,
        hasNode: Boolean(state.node),
      };
    },
  };
}
