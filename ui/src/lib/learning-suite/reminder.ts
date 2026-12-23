/**
 * Native Learning Header Countdown Reminder controller
 * (migrated from `laolao-learning-reminder.js`).
 *
 * Renders exam countdown chips inside the learning chat header with automatic
 * density degradation (`full` -> `nearest` -> hidden) so labels never clip.
 * Strictly event-driven with ZERO `MutationObserver` and ZERO `window.__*` globals.
 */

export interface LearningReminderExam {
  name: string;
  date?: string | null;
  daysLeft?: number | null;
}

export interface LearningReminderResponse {
  exams?: LearningReminderExam[];
}

export interface LearningReminderOptions {
  request?: (
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<LearningReminderResponse>;
  getSessionKey?: () => string;
  findHeaderHost?: () => HTMLElement | null;
  document?: Document;
  window?: Window;
  now?: () => number;
  /** While true the controller stays inactive (e.g. a legacy injection owns the line). */
  isSuppressed?: () => boolean;
}

export interface LearningReminderController {
  refresh: (force?: boolean) => Promise<void>;
  reconcile: () => void;
  /** Coalesces a reconcile into the next animation frame. */
  queue: () => void;
  remove: () => void;
  getExams: () => LearningReminderExam[];
  destroy: () => void;
}

export function formatReminderDayLabel(exam: LearningReminderExam): string {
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

function examRank(days: number | null | undefined): number {
  if (typeof days !== "number" || !Number.isFinite(days)) {
    return 2;
  }
  return days < 0 ? 1 : 0;
}

export function sortReminderExams(
  exams: readonly LearningReminderExam[] | undefined,
): LearningReminderExam[] {
  return (Array.isArray(exams) ? exams : [])
    .filter((e): e is LearningReminderExam => Boolean(e && typeof e.name === "string"))
    .toSorted((a, b) => {
      const rankDiff = examRank(a.daysLeft) - examRank(b.daysLeft);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      if (typeof a.daysLeft !== "number" || !Number.isFinite(a.daysLeft)) {
        return 0;
      }
      if (typeof b.daysLeft !== "number" || !Number.isFinite(b.daysLeft)) {
        return 0;
      }
      return Math.abs(a.daysLeft) - Math.abs(b.daysLeft);
    });
}

export function createLearningReminderController(
  options: LearningReminderOptions = {},
): LearningReminderController {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const root = doc.documentElement;
  const now = options.now ?? (() => Date.now());
  const ID = "pinkie-learning-reminder";

  const state: {
    key: string;
    generation: number;
    node: HTMLDivElement | null;
    host: HTMLElement | null;
    data: LearningReminderResponse | null;
    error: string;
    timer: ReturnType<typeof setTimeout> | undefined;
    frame: number;
    pending: object | null;
    readAt: number;
  } = {
    key: "",
    generation: 0,
    node: null,
    host: null,
    data: null,
    error: "",
    timer: undefined,
    frame: 0,
    pending: null,
    readAt: 0,
  };

  const resolveKey = (): string => {
    const supplied = options.getSessionKey?.() ?? "";
    if (supplied.startsWith("agent:learning:")) {
      return supplied;
    }
    return root.dataset.laolaoMode === "learning" ? "agent:learning:main" : "";
  };

  const isActive = (): boolean => {
    if (root.dataset.laolaoMode !== "learning" || options.isSuppressed?.()) {
      return false;
    }
    const owner = /^agent:([^:]+):/.exec(resolveKey())?.[1];
    return !owner || owner === "learning";
  };

  const isVisible = (node: HTMLElement | null | undefined): node is HTMLElement =>
    Boolean(
      node &&
      !node.closest("[hidden], [inert]") &&
      node.getBoundingClientRect().height > 0 &&
      win.getComputedStyle(node).visibility !== "hidden",
    );

  const findHeader = (): HTMLElement | null => {
    if (options.findHeaderHost) {
      return options.findHeaderHost();
    }
    const usage = [...doc.querySelectorAll<HTMLElement>(".laolao-usage")].find(isVisible);
    const bar = usage?.parentElement;
    if (bar && isVisible(bar)) {
      return bar;
    }
    for (const sel of [
      ".dashboard-header",
      ".chat-pane__header",
      ".pk-workspace-header",
      ".topnav-shell",
      "header.topbar",
    ]) {
      const candidate = doc.querySelector<HTMLElement>(sel);
      if (isVisible(candidate)) {
        return candidate;
      }
    }
    return null;
  };

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag);
    n.className = cls;
    if (text !== undefined) {
      n.textContent = text;
    }
    return n;
  };

  const getExams = (): LearningReminderExam[] => sortReminderExams(state.data?.exams);

  function fit(): void {
    const { node, host } = state;
    if (!node || !host) {
      return;
    }
    node.hidden = !node.children.length;
    if (node.hidden) {
      return;
    }
    const over = (): boolean =>
      node.scrollWidth > node.clientWidth + 1 || host.scrollWidth > host.clientWidth + 1;
    node.dataset.density = "full";
    if (over()) {
      node.dataset.density = "nearest";
    }
    if (over()) {
      node.hidden = true;
    }
  }

  function paint(): void {
    if (!state.node) {
      return;
    }
    const list = getExams();
    const parts: HTMLSpanElement[] = [];
    for (const [i, exam] of list.entries()) {
      const chip = el("span", "pinkie-learning-reminder__exam");
      chip.dataset.nearest = String(i === 0);
      const hasPositiveDays =
        typeof exam.daysLeft === "number" && Number.isFinite(exam.daysLeft) && exam.daysLeft > 0;
      chip.append(
        el("span", "pinkie-learning-reminder__name", exam.name),
        el(
          "b",
          "pinkie-learning-reminder__days",
          hasPositiveDays ? String(exam.daysLeft) : formatReminderDayLabel(exam),
        ),
      );
      if (hasPositiveDays) {
        chip.append(el("span", "pinkie-learning-reminder__unit", "天"));
      }
      if (exam.date) {
        chip.title = `${exam.name} ${exam.date}`;
      }
      parts.push(chip);
    }
    state.node.replaceChildren(...parts);
    state.node.dataset.stale = String(Boolean(state.error));
    state.node.setAttribute(
      "aria-label",
      `考试倒计时：${list.map((e) => `${e.name} ${formatReminderDayLabel(e)}`).join("，")}`,
    );
    fit();
  }

  function stopTimer(): void {
    if (state.timer !== undefined) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  function scheduleRead(): void {
    stopTimer();
    if (isActive() && !doc.hidden && root.dataset.pinkieStudyDesk !== "desk") {
      state.timer = setTimeout(() => void refresh(true), state.error ? 15_000 : 60_000);
    }
  }

  async function refresh(force = false): Promise<void> {
    if (!isActive() || doc.hidden || !state.node) {
      return;
    }
    if (state.pending || (!force && now() - state.readAt < 30_000)) {
      scheduleRead();
      return;
    }
    const sessionKey = state.key;
    const generation = state.generation;
    const pendingToken = {};
    state.pending = pendingToken;
    try {
      if (!options.request) {
        throw new Error("gateway not ready");
      }
      const result = await options.request("pinkie.learning.desk.today", { sessionKey }, 12_000);
      if (!result || !Array.isArray(result.exams)) {
        throw new Error("invalid desk response");
      }
      if (generation !== state.generation || sessionKey !== resolveKey() || !isActive()) {
        return;
      }
      state.data = result;
      state.error = "";
      state.readAt = now();
      paint();
    } catch (error) {
      if (generation !== state.generation || sessionKey !== resolveKey() || !isActive()) {
        return;
      }
      state.error = error instanceof Error && error.message ? error.message : "unavailable";
      paint();
    } finally {
      if (state.pending === pendingToken) {
        state.pending = null;
        scheduleRead();
      }
    }
  }

  const resizeObserver =
    typeof ResizeObserver === "function" ? new ResizeObserver(() => queue()) : null;

  /**
   * Drops the host class unless another reminder line is still in that header
   * (the legacy injection's, when this controller yields to it): that line
   * relies on the class and its owner will not add it again.
   */
  function releaseHost(host: HTMLElement | null): void {
    if (host && !host.querySelector(`#${ID}`)) {
      host.classList.remove("pinkie-learning-reminder-host");
    }
  }

  function remove(): void {
    stopTimer();
    resizeObserver?.disconnect();
    state.node?.remove();
    releaseHost(state.host);
    state.node = null;
    state.host = null;
  }

  function reconcile(): void {
    const currentKey = resolveKey();
    if (state.key !== currentKey) {
      state.generation++;
      state.key = currentKey;
      state.pending = null;
      state.data = null;
      state.error = "";
      state.readAt = 0;
      remove();
    }
    const host = isActive() && root.dataset.pinkieStudyDesk !== "desk" ? findHeader() : null;
    if (!host) {
      if (state.node) {
        remove();
      }
      return;
    }
    if (!state.node) {
      const line = (state.node = el("div", "pinkie-learning-reminder"));
      line.id = ID;
      line.setAttribute("role", "status");
      paint();
    }
    if (state.host !== host || state.node.parentNode !== host) {
      state.host?.classList.remove("pinkie-learning-reminder-host");
      state.host = host;
      host.classList.add("pinkie-learning-reminder-host");
      const usage = [...host.querySelectorAll<HTMLElement>(".laolao-usage")].find(
        (node) => node.parentElement === host,
      );
      const anchor =
        usage ??
        host.querySelector(
          ":scope > .dashboard-header__actions, :scope > .topnav-shell__actions, :scope > .pk-workspace-header__views",
        );
      host.insertBefore(state.node, anchor);
      resizeObserver?.disconnect();
      resizeObserver?.observe(host);
    }
    fit();
    void refresh();
  }

  function queue(): void {
    if (!state.frame) {
      state.frame = win.requestAnimationFrame(() => {
        state.frame = 0;
        reconcile();
      });
    }
  }

  const onLearningState = (): void => {
    if (isActive() && !doc.hidden) {
      state.readAt = 0;
      queue();
    }
  };
  const onVisibilityChange = (): void => {
    if (doc.hidden) {
      stopTimer();
    } else {
      state.readAt = 0;
      queue();
    }
  };
  const onPageHide = (): void => {
    state.generation++;
    state.pending = null;
    remove();
  };

  const syncEvents = [
    "pinkie:session-selected",
    "laolao:modechange",
    "popstate",
    "pinkie:study-desk-view",
    "pinkie:study-desk-mounted",
    "pinkie:desk-chat-ready",
    "resize",
  ] as const;

  for (const name of syncEvents) {
    win.addEventListener(name, queue);
  }
  win.addEventListener("pinkie:learning-state", onLearningState);
  doc.addEventListener("visibilitychange", onVisibilityChange);
  win.addEventListener("pagehide", onPageHide);

  function destroy(): void {
    if (state.frame) {
      win.cancelAnimationFrame(state.frame);
      state.frame = 0;
    }
    for (const name of syncEvents) {
      win.removeEventListener(name, queue);
    }
    win.removeEventListener("pinkie:learning-state", onLearningState);
    doc.removeEventListener("visibilitychange", onVisibilityChange);
    win.removeEventListener("pagehide", onPageHide);
    remove();
  }

  return {
    refresh,
    reconcile,
    queue,
    remove,
    getExams,
    destroy,
  };
}
