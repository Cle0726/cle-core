/**
 * Metre "Background Tasks" status-bar page — a read-only view of what this
 * session has running or finished in the background: shell commands sent to
 * the background, reasoning jobs (parallel answer/critique), and tier
 * children (sub-tasks). Ported 1:1 from the legacy
 * /Users/Admin/pinkie-mac/tmp-src/metre-tasks.js source; see that file for
 * the original behavior comments.
 *
 * Zero import-time side effects — nothing touches `document`/`window` until
 * `createMetreTasks(deps)` is called. All DOM and time access goes through
 * `deps` (no global `document`/`window`/`Date.now()` reads).
 */

export type RowKind = "bg" | "job" | "child";
export type RowState = "running" | "failed" | "done";

export const KIND: Record<RowKind, string> = { bg: "后台命令", job: "协作", child: "子任务" };
export const STATE: Record<RowState, string> = { running: "在跑", failed: "失败", done: "做完了" };
export const RANK: Record<RowState, number> = { running: 0, failed: 1, done: 2 };

export interface Row {
  key: string;
  kind: RowKind;
  id: string;
  state: RowState;
  title: string;
  model: string;
  what: string;
  note: string;
  startedAt: number;
  endedAt: number;
  hasOutput: boolean;
}

export interface BackgroundItem {
  id?: string | number;
  state?: string;
  command?: string;
  woke?: boolean;
  startedAt?: number;
  endedAt?: number;
}

export interface ReasoningJob {
  id?: string | number;
  state?: string;
  label?: string;
  model?: string;
  summary?: string;
  startedAt?: number;
  endedAt?: number;
  hasOutput?: boolean;
}

export interface TierChild {
  id?: string | number;
  state?: string;
  roleLabel?: string;
  model?: string;
  summary?: string;
  startedAt?: number;
  endedAt?: number;
  hasOutput?: boolean;
}

export interface WorkStatus {
  sessionKey?: string;
  background?: BackgroundItem[];
  reasoning?: { jobs?: ReasoningJob[] };
  tier?: { children?: TierChild[] };
}

export interface WorkDetailResult {
  found?: boolean;
  output?: string;
}

export function norm(state: unknown): RowState {
  const t = String(state || "").toLowerCase();
  if (/fail|error|abort|cancel/.test(t)) {
    return "failed";
  }
  return /^(running|queued|pending|armed|answering|reviewing|fixing)$/.test(t) ? "running" : "done";
}

export function model(ref: unknown): string {
  return (
    String(ref || "")
      .split("/")
      .pop() ?? ""
  );
}

export function clock(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

export function stamp(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export function countLine(list: Row[]): string {
  const order: RowState[] = ["running", "failed", "done"];
  const n = (k: RowState): number => list.filter((r) => r.state === k).length;
  const bits = order
    .map((k) => [k, n(k)] as const)
    .filter(([, c]) => c)
    .map(([k, c]) => `${c} 个${STATE[k]}`);
  return `共 ${list.length} 项` + (bits.length ? "：" + bits.join("、") : "");
}

// 后端那一份 → 一张表的行（纯函数）。在跑的排前面，同一档里新开始的在上面。
export function rows(status: WorkStatus | null | undefined): Row[] {
  const out: Row[] = [];
  for (const b of status?.background || []) {
    out.push({
      key: "bg:" + b.id,
      kind: "bg",
      id: String(b.id || ""),
      state: b.state === "running" ? "running" : "done",
      title: KIND.bg,
      model: "",
      what: String(b.command || ""),
      note: b.state !== "running" && b.woke ? "已接着做" : "",
      startedAt: Number(b.startedAt) || 0,
      endedAt: Number(b.endedAt) || 0,
      hasOutput: false,
    });
  }
  for (const j of status?.reasoning?.jobs || []) {
    out.push({
      key: "job:" + j.id,
      kind: "job",
      id: String(j.id || ""),
      state: norm(j.state),
      title: String(j.label || KIND.job),
      model: model(j.model),
      what: String(j.summary || ""),
      note: "",
      startedAt: Number(j.startedAt) || 0,
      endedAt: Number(j.endedAt) || 0,
      hasOutput: Boolean(j.hasOutput),
    });
  }
  for (const c of status?.tier?.children || []) {
    out.push({
      key: "child:" + c.id,
      kind: "child",
      id: String(c.id || ""),
      state: norm(c.state),
      title: String(c.roleLabel || KIND.child),
      model: model(c.model),
      what: String(c.summary || ""),
      note: "",
      startedAt: Number(c.startedAt) || 0,
      endedAt: Number(c.endedAt) || 0,
      hasOutput: Boolean(c.hasOutput),
    });
  }
  return out.toSorted((a, b) => RANK[a.state] - RANK[b.state] || b.startedAt - a.startedAt);
}

export interface Workbench {
  rpc?: (method: string, params: unknown, timeout?: number) => Promise<unknown>;
  state?: { key?: string };
  openPage?: (
    id: string,
    title: string,
    icon: string,
    render: (box: HTMLElement) => void,
  ) => Promise<void> | void;
  renderTabs?: () => void;
  refreshPage?: (id: string) => void;
  tabActions?: Map<string, (tab?: unknown) => HTMLElement | null>;
}

export interface MetreTasksDeps {
  doc: Document;
  win: Window;
  workbench: () => Workbench | undefined | null;
  now?: () => number;
}

export interface MetreTasksState {
  data: WorkStatus | null;
  error: string;
  busy: boolean;
  at: number;
  open: string;
  detail: string;
  detailBusy: boolean;
}

export interface MetreTasksApi {
  state: MetreTasksState;
  current: () => Row[] | null;
  load: () => Promise<void>;
  showDetail: (row: Row) => Promise<void>;
  render: (box: HTMLElement) => void;
  open: () => Promise<void>;
  tabAction: () => HTMLButtonElement | null;
  attach: () => void;
  detach: () => void;
}

export function createMetreTasks(deps: MetreTasksDeps): MetreTasksApi {
  const state: MetreTasksState = {
    data: null,
    error: "",
    busy: false,
    at: 0,
    open: "",
    detail: "",
    detailBusy: false,
  };

  const now = (): number => deps.now?.() ?? Date.now();
  const isMetre = (): boolean =>
    deps.doc.documentElement.getAttribute("data-laolao-mode") === "metre";

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const n = deps.doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  }

  function btn(label: string, run: (event: MouseEvent) => void, cls = ""): HTMLButtonElement {
    const b = el("button", "pk-mtask__btn" + (cls ? " " + cls : ""), label);
    b.type = "button";
    b.addEventListener("click", run);
    return b;
  }

  const wb = (): Workbench | undefined | null => deps.workbench();
  // The workbench clears the page host before rendering. Remember the control
  // focused at each redraw, not the one that first started the async read.
  type Control = { box: HTMLElement; session: string; key: string };
  const controls = new WeakMap<Element, Control>();
  // A pending read still redraws after detach, but no longer owns focus.
  // Repeated attach (e.g. a late workbench) keeps the same generation.
  let focusOwner: symbol | null = Symbol();

  function uniqueButton(control: Control): HTMLButtonElement | undefined {
    const { box, session, key } = control;
    const matches = Array.from(box.querySelectorAll<HTMLButtonElement>(".pk-mtask__btn")).filter(
      (button) => {
        const target = controls.get(button);
        return target?.box === box && target.session === session && target.key === key;
      },
    );
    return matches.length === 1 ? matches[0] : undefined;
  }

  function refresh(owner: symbol | null): void {
    const active = deps.doc.activeElement;
    const control = active && controls.get(active);
    const before = control && uniqueButton(control) === active ? control : null;
    wb()?.refreshPage?.("tasks");
    if (
      owner !== null &&
      owner === focusOwner &&
      before &&
      !active?.isConnected &&
      before.box.isConnected &&
      deps.doc.activeElement === deps.doc.body &&
      isMetre() &&
      before.session === wb()?.state?.key
    ) {
      uniqueButton(before)?.focus({ preventScroll: true });
    }
  }

  // 只认当前会话的那一份：换了会话，旧的不再显示
  function current(): Row[] | null {
    return state.data && state.data.sessionKey && state.data.sessionKey === wb()?.state?.key
      ? rows(state.data)
      : null;
  }

  const load = (): Promise<void> => loadFor(focusOwner);

  async function loadFor(owner: symbol | null): Promise<void> {
    const w = wb();
    if (!w?.rpc || state.busy) {
      return;
    }
    state.busy = true;
    state.error = "";
    refresh(owner);
    try {
      const r = await w.rpc("pinkie.work.status", {}, 8000);
      if (r && typeof r === "object" && (r as WorkStatus).sessionKey) {
        state.data = r as WorkStatus;
        state.at = now();
      } else {
        state.data = null;
        state.error = "后台没给出这个会话的任务状态。";
      }
    } catch (error) {
      state.data = null;
      state.error = "读不到后台任务：" + String((error as { message?: unknown })?.message ?? error);
    } finally {
      state.busy = false;
      wb()?.renderTabs?.();
      refresh(owner);
    }
  }

  async function showDetail(row: Row): Promise<void> {
    const owner = focusOwner;
    if (state.open === row.key) {
      state.open = "";
      refresh(owner);
      return;
    }
    state.open = row.key;
    state.detail = "";
    state.detailBusy = true;
    refresh(owner);
    try {
      const r = (await wb()?.rpc?.("pinkie.work.detail", { kind: row.kind, id: row.id }, 10000)) as
        | WorkDetailResult
        | undefined;
      if (state.open === row.key) {
        state.detail = r?.found ? r.output || "（没有内容）" : "这一项的结果已经清理掉了";
      }
    } catch {
      if (state.open === row.key) {
        state.detail = "暂时读不到结果";
      }
    } finally {
      if (state.open === row.key) {
        state.detailBusy = false;
        refresh(owner);
      }
    }
  }

  function render(box: HTMLElement): void {
    const page = el("div", "pk-wb-page pk-mtask");
    page.append(el("h1", "pk-wb-page__title", "后台任务"));
    const list = current();
    const bar = el("div", "pk-mtask__bar");
    const session = wb()?.state?.key;
    const reload = btn("刷新", () => void load());
    if (session) {
      controls.set(reload, { box, session, key: "refresh" });
    }
    bar.append(reload);
    if (state.busy) {
      bar.append(el("span", "pk-mtask__meta", "正在问后台…"));
    } else if (list) {
      bar.append(el("span", "pk-mtask__meta", `${countLine(list)} · ${stamp(state.at)} 取的`));
    }
    page.append(bar);
    if (state.error) {
      page.append(el("p", "pk-mtask__msg pk-mtask__msg--error", state.error));
    }
    if (!list) {
      if (!state.busy && !state.error) {
        page.append(el("p", "pk-mtask__msg", "还没取到状态，点「刷新」。"));
      }
      box.append(page);
      return;
    }
    if (!list.length) {
      page.append(el("p", "pk-mtask__msg pk-mtask__empty", "暂无任务"));
      box.append(page);
      return;
    }
    const ol = el("ol", "pk-mtask__list");
    ol.setAttribute("aria-label", "后台任务");
    const nowMs = now();
    // A row without a result button can gain one on the next redraw. Count
    // every logical row, not just the buttons, before registering focus keys.
    const keyCounts = new Map<string, number>();
    for (const row of list) {
      keyCounts.set(row.key, (keyCounts.get(row.key) ?? 0) + 1);
    }
    for (const r of list) {
      const li = el("li", "pk-mtask__row");
      li.dataset.state = r.state;
      li.dataset.kind = r.kind;
      const head = el("div", "pk-mtask__head");
      const time = r.startedAt
        ? (r.state === "running" ? "已跑 " : "用时 ") + clock((r.endedAt || nowMs) - r.startedAt)
        : "";
      head.append(
        el("span", "pk-mtask__state", STATE[r.state]),
        el("strong", "pk-mtask__name", r.model ? `${r.title} · ${r.model}` : r.title),
        el("span", "pk-mtask__clock", time),
      );
      li.append(head);
      if (r.what) {
        li.append(
          r.kind === "bg"
            ? el("code", "pk-mtask__what pk-mtask__what--cmd", r.what)
            : el("p", "pk-mtask__what", r.what),
        );
      }
      if (r.note) {
        li.append(el("p", "pk-mtask__note", r.note));
      }
      if (r.hasOutput) {
        const opened = state.open === r.key;
        const more = btn(
          opened ? "收起结果" : "看结果",
          () => void showDetail(r),
          "pk-mtask__more",
        );
        if (session && r.id && keyCounts.get(r.key) === 1) {
          controls.set(more, { box, session, key: r.key });
        }
        more.setAttribute("aria-expanded", String(opened));
        li.append(more);
        if (opened) {
          li.append(el("pre", "pk-mtask__detail", state.detailBusy ? "读取中…" : state.detail));
        }
      }
      ol.append(li);
    }
    page.append(ol);
    box.append(page);
  }

  async function open(): Promise<void> {
    const w = wb();
    if (!isMetre() || !w?.openPage) {
      return;
    }
    const owner = focusOwner;
    await w.openPage("tasks", "后台任务", "server-process", render);
    await loadFor(owner);
  }

  function tabAction(): HTMLButtonElement | null {
    if (!isMetre()) {
      return null;
    }
    const list = current();
    const running = list ? list.filter((r) => r.state === "running").length : 0;
    const label = running ? `后台任务（${running} 个在跑）` : "后台任务";
    const b = el("button", "pk-wb-icon pk-mtask__entry");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    const i = el("i", "codicon codicon-server-process");
    i.setAttribute("aria-hidden", "true");
    b.append(i);
    if (running) {
      b.append(el("span", "pk-mtask__count", String(running)));
    }
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      void open();
    });
    return b;
  }

  const onSessionSelected = (): void => {
    state.data = null;
    state.error = "";
    state.open = "";
    state.detail = "";
  };

  function attach(): void {
    focusOwner ??= Symbol();
    const w = wb();
    if (w?.tabActions && !w.tabActions.has("tasks")) {
      w.tabActions.set("tasks", tabAction as (tab?: unknown) => HTMLElement | null);
      w.renderTabs?.();
    }
    deps.win.addEventListener("pinkie:session-selected", onSessionSelected);
  }

  function detach(): void {
    focusOwner = null;
    wb()?.tabActions?.delete("tasks");
    deps.win.removeEventListener("pinkie:session-selected", onSessionSelected);
  }

  return { state, current, load, showDetail, render, open, tabAction, attach, detach };
}
