/**
 * Study desk lesson & course materials controller.
 * Migrated from legacy `laolao-study-desk-lesson.js` into native `cle-core` TypeScript.
 * Zero `MutationObserver` (uses explicit `notifyMessagesChanged()` signal instead),
 * zero global `window.__*` writes, zero module-load side effects.
 */

export type MaterialReadBy = "text" | "ocr" | "vision" | "transcript" | "unread" | string;

export interface MaterialSourcePage {
  ref: string;
  title: string;
  label?: string;
  citation?: string;
  subject?: string;
  chapters?: string[];
  readBy?: MaterialReadBy;
  original?: "available" | "offline" | string;
  text?: string;
  prevRef?: string | null;
  nextRef?: string | null;
  totalPages?: number;
}

export interface MaterialJob {
  kind: "scan" | "ocr" | "map" | "vision" | "transcribe" | string;
  done: number;
  total: number;
  state: "idle" | "running" | "waiting" | "paused" | string;
  reason?: string;
}

export interface MaterialRoot {
  id: string;
  label: string;
  path: string;
  mounted: boolean;
  lastScanAt?: number;
}

export interface MaterialsStatus {
  roots?: MaterialRoot[];
  files?: {
    total: number;
    indexed: number;
    pending: number;
    failed: number;
    unsupported: number;
  };
  pages?: {
    total: number;
    text: number;
    ocr: number;
    ocrPending: number;
    vision: number;
  };
  videos?: {
    total: number;
    transcribed: number;
    pending: number;
  };
  jobs?: MaterialJob[];
  tools?: Record<string, boolean>;
  storeBytes?: number;
  busy?: MaterialJob | null;
  mounted?: boolean;
  indexedFiles?: number;
  updatedAt?: number;
  visionBudget?: { used: number; limit: number };
}

export interface LessonPoint {
  subject?: string;
  subjectName?: string;
  chapter?: string;
  chapterTitle?: string;
  i?: number;
  text?: string;
  level?: string;
}

export interface LessonSegment {
  n?: number;
  title: string;
  goal: string;
  sources?: string[];
  lab?: string;
}

export interface LessonOutline {
  segments?: LessonSegment[];
  estMinutes?: number;
  opening?: string;
  watchOut?: string;
}

export interface LessonVideo {
  id: string;
  title: string;
  durationSec?: number;
  available?: boolean;
  transcript?: boolean;
}

export interface LessonUsage {
  total?: number;
  totalTokens?: number;
  input?: number;
  output?: number;
}

export type LessonModel = string | { name?: string; id?: string } | null | undefined;

export interface LessonData {
  lessonId: string;
  status: "ready" | "active" | "paused" | "done" | "abandoned" | string;
  point?: LessonPoint;
  item?: number;
  outline?: LessonOutline;
  sources?: MaterialSourcePage[];
  videos?: LessonVideo[];
  record?: {
    lessonCount?: number;
    lastStuck?: string | Array<string | { what?: string; title?: string }>;
    worked?: string[];
    failed?: string[];
  };
  segment?: number;
  checks?: { asked?: number; answered?: number; correct?: number };
  startedAt?: number;
  minutes?: number;
  model?: LessonModel;
  usage?: LessonUsage;
}

export interface LessonSummary {
  title?: string;
  keyPoints?: string[];
  formulas?: string[];
  pitfalls?: string[];
  stuck?: Array<{ segment?: number; what: string; resolved?: boolean }>;
  next?: string;
  checks?: { asked?: number; correct?: number };
}

export interface LessonFinishResult {
  status?: string;
  state?: string;
  failed?: boolean;
  noteId?: string | null;
  summary?: LessonSummary;
  next?: { kind?: string; k?: string; i?: number; size?: number };
  model?: LessonModel;
  usage?: LessonUsage;
}

export interface LessonSelection {
  k?: string;
  chapter?: string;
  i?: number;
  item?: number;
}

export interface LessonFocus {
  kind: string;
  payload?: LessonSelection;
}

export interface LessonTranscriptMessage {
  role: string;
  content?: string | Array<{ type?: string; text?: string }>;
  text?: string;
  timestamp?: number | string;
  at?: number | string;
  createdAt?: number | string;
}

export interface LessonTranscriptEntry {
  role: string;
  text: string;
  at: number;
}

export interface LessonUiState {
  mock: Set<string>;
  prepared: LessonData | null;
  current: LessonData | null;
  finishedLesson?: LessonData | null;
  result?: LessonFinishResult | null;
  selection?: { k?: string; i: number };
  begun?: { result: { status: string; message: string }; sent: boolean } | null;
  finishing?: boolean;
  finishError?: string;
  prepareError?: string;
  revision: number;
  fixture?: MaterialsStatus;
  mockCurrent?: LessonData | null;
}

export interface LessonDeskChatAdapter {
  active?: () => boolean;
  open?: () => void;
  messageColumn?: () => HTMLElement | null;
  lessonHost?: () => HTMLElement | null;
}

export interface LessonDeskAdapter {
  base?: string;
  icon: (name: string, opts?: { size?: string }) => HTMLElement;
  sticker?: (name: string) => string;
  local: () => Record<string, unknown>;
  pane?: () => { id?: string; host?: HTMLElement | null } | null;
  isActivePane?: () => boolean;
  isFocused?: () => boolean;
  sessionKey: () => string;
  request: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<T>;
  go: (view: string, params?: Record<string, unknown>) => void;
  back?: () => void;
  backView?: () => string | undefined;
  backName?: (view?: string) => string | undefined;
  refresh: () => void;
  switchStageMode: (mode: string) => Promise<void> | void;
  askBiqi: (message: string) => Promise<void> | void;
  startSet: (opts: { chapter?: string; item?: number; size?: number }) => void;
  claimHeavy?: (kind: string, pane: unknown) => false | (() => void) | undefined;
  motion?: { splitIn?: (node: Element | null, opts?: Record<string, unknown>) => void };
  chat?: LessonDeskChatAdapter;
  renderMath?: (nodes: HTMLElement[]) => Promise<void>;
}

export interface LessonController {
  open: (selection: LessonSelection) => Promise<void>;
  openFocus: (focus: LessonFocus) => Promise<void>;
  mountStatus: (host: HTMLElement, initial?: MaterialsStatus) => Promise<void>;
  openMaterials: () => Promise<void>;
  openPage: (source: MaterialSourcePage, sources?: MaterialSourcePage[]) => Promise<void>;
  transcript: (
    messages: LessonTranscriptMessage[] | undefined,
    startedAt: number | string | undefined,
  ) => LessonTranscriptEntry[];
  mount: (host: HTMLElement) => void;
  sync: () => void;
  notifyMessagesChanged: () => void;
  pause: (options?: { chat?: boolean; samePane?: boolean }) => void;
  place: () => void;
  unmount: () => void;
  resume: () => void;
  dispose: () => void;
}

const READ_BY_LABELS: Record<string, string> = {
  text: "原文",
  ocr: "识别",
  vision: "模型读过",
  transcript: "转写稿",
  unread: "还没读",
};

const BUSY_JOB_LABELS: Record<string, string> = {
  scan: "正在索引",
  ocr: "识别扫描页",
  map: "正在对齐",
  vision: "正在读页",
  transcribe: "正在转写",
};

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) {
    n.className = cls;
  }
  if (text != null) {
    n.textContent = text;
  }
  return n;
}

export function formatLessonUsage(u?: LessonUsage | null): string {
  return Number(u?.total ?? u?.totalTokens ?? (u?.input || 0) + (u?.output || 0)).toLocaleString();
}

export function formatLessonModel(m?: LessonModel): string {
  if (typeof m === "string") {
    return m;
  }
  return m?.name || m?.id || "简版课纲";
}

export function getLessonPointTitle(lesson?: LessonData | null): string {
  return lesson?.point?.text || "选择一个考点";
}

export function getMaterialReadLabel(readBy?: MaterialReadBy): string {
  return (readBy ? READ_BY_LABELS[readBy] : undefined) || "本机文字";
}

export function formatMaterialStamp(at?: number | string | null): string {
  if (at == null) {
    return "尚未扫描";
  }
  const d = new Date(at);
  return Number.isFinite(d.getTime())
    ? `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    : "尚未扫描";
}

export function isLessonReadyForPractice(lesson?: LessonData | null): boolean {
  const segments = lesson?.outline?.segments || [];
  if (!segments.length) {
    return false;
  }
  const segment = Number(lesson?.segment) || 1;
  const answered = Number(lesson?.checks?.answered ?? lesson?.checks?.asked ?? 0);
  return segment >= segments.length && answered >= segments.length;
}

export function buildLessonTranscript(
  messages: LessonTranscriptMessage[] | undefined,
  startedAt: number | string | undefined,
): LessonTranscriptEntry[] {
  const start =
    typeof startedAt === "number"
      ? startedAt
      : typeof startedAt === "string"
        ? Date.parse(startedAt) || 0
        : 0;
  return (messages || [])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      const raw = m.timestamp ?? m.at ?? m.createdAt;
      const at =
        typeof raw === "number"
          ? raw < 1e11
            ? raw * 1000
            : raw
          : typeof raw === "string"
            ? Date.parse(raw) || 0
            : 0;
      const text =
        typeof m.content === "string"
          ? m.content
          : Array.isArray(m.content)
            ? m.content
                .filter((p) => p.type === "text")
                .map((p) => p.text || "")
                .join("\n")
            : String(m.text || "");
      return {
        role: m.role,
        text: text.replace(/```(?:learning_activity|json|tool)[\s\S]*?```/g, "[题卡：课堂练习]"),
        at,
      };
    })
    .filter((m) => m.at >= start && m.text.trim().length > 0);
}

export function createMockMaterialsFixture(now = Date.now()): MaterialsStatus {
  return {
    roots: [
      {
        id: "study",
        label: "专升本讲义",
        path: "学习 / 专升本",
        mounted: true,
        lastScanAt: now,
      },
    ],
    files: { total: 436, indexed: 412, pending: 17, failed: 7, unsupported: 7 },
    pages: { total: 8393, text: 4195, ocr: 1203, ocrPending: 2995, vision: 37 },
    videos: { total: 875, transcribed: 163, pending: 712 },
    jobs: [
      { kind: "scan", done: 412, total: 436, state: "idle" },
      { kind: "ocr", done: 1203, total: 4198, state: "running" },
      { kind: "map", done: 390, total: 412, state: "waiting" },
      { kind: "vision", done: 37, total: 200, state: "idle" },
      {
        kind: "transcribe",
        done: 163,
        total: 875,
        state: "waiting",
        reason: "夜间 23:30–07:00 运行",
      },
    ],
    tools: {
      pdftotext: true,
      pdftoppm: true,
      tesseract: true,
      ffmpeg: true,
      whisper: true,
    },
    storeBytes: 86 * 1024 * 1024,
  };
}

export function createLessonController(desk: LessonDeskAdapter): LessonController {
  const stageCleanups = new WeakMap<HTMLElement, () => void>();
  let bar: HTMLElement | null = null;
  let polling: ReturnType<typeof setInterval> | undefined;
  let statusPolling: ReturnType<typeof setInterval> | undefined;
  let messageDebounce: ReturnType<typeof setTimeout> | undefined;
  let resizeObserver: ResizeObserver | null = null;
  let padding: { node: HTMLElement; value: string } | null = null;
  let currentRevision = 0;
  let confirmKeys: AbortController | undefined;
  let openConfirm: { lessonId?: string; focused: boolean } | null = null;

  const data = (): LessonUiState => {
    const bag = desk.local();
    if (!bag.lessonUi) {
      bag.lessonUi = {
        mock: new Set<string>(),
        prepared: null,
        current: null,
        revision: 0,
      } satisfies LessonUiState;
    }
    return bag.lessonUi as LessonUiState;
  };

  const root = (): HTMLElement | null =>
    desk.pane?.()?.host ?? document.getElementById("pinkie-study-desk");

  const valid = (key: string, node?: Node | null): boolean =>
    desk.sessionKey() === key && Boolean(root()?.isConnected) && (!node || node.isConnected);

  const report = (node: HTMLElement | null, error: unknown): void => {
    const host = node?.closest("dialog,.lesson-paper,.lesson-bar") || root();
    if (!host) {
      return;
    }
    let line = host.querySelector<HTMLElement>(".lesson-error");
    if (!line) {
      line = createEl("p", "lesson-error");
      line.setAttribute("role", "status");
      host.append(line);
    }
    line.textContent = error instanceof Error ? error.message : String(error);
  };

  const btn = (
    text: string,
    action: (button: HTMLButtonElement) => unknown,
    cls = "lesson-secondary",
    mark?: string,
  ): HTMLButtonElement => {
    const n = createEl("button", cls);
    n.type = "button";
    if (mark && mark !== "arrow") {
      n.append(desk.icon(mark, { size: "xs" }));
    }
    n.append(createEl("span", "", text));
    if (mark === "arrow") {
      n.append(desk.icon(mark, { size: "xs" }));
    }
    n.addEventListener("click", () => {
      void Promise.resolve()
        .then(() => action(n))
        .catch((error) => report(n, error));
    });
    return n;
  };

  function markDemo(host: HTMLElement, local = data()): void {
    if (local.mock.size && !host.querySelector(".lesson-demo")) {
      host.append(createEl("small", "lesson-demo", "示意数据"));
    }
  }

  function mockRpc(method: string, params: Record<string, unknown>, local: LessonUiState): unknown {
    local.fixture ||= createMockMaterialsFixture();
    const mounted = Boolean(local.fixture.roots?.[0]?.mounted);
    const page: MaterialSourcePage = {
      ref: "m:demo:12",
      title: "动态电路讲义.pdf",
      label: "第 12 页",
      citation: "动态电路讲义.pdf · 第 12 页",
      subject: "ee",
      chapters: ["ee4"],
      readBy: "text",
      original: mounted ? "available" : "offline",
    };
    if (method === "materials.status") {
      return structuredClone(local.fixture);
    }
    if (method === "materials.unsupported") {
      return [{ path: "旧版课件.doc", reason: "旧版文档格式暂不支持" }];
    }
    if (method === "materials.scan") {
      return { queued: 17 };
    }
    if (method === "materials.jobs.control") {
      for (const j of local.fixture.jobs || []) {
        if (j.kind === params.kind) {
          j.state = params.action === "pause" ? "paused" : "running";
        }
      }
      return structuredClone(local.fixture.jobs || []);
    }
    if (method === "materials.read") {
      return {
        pages: [
          {
            ...page,
            ref: String(params.ref || page.ref),
            text: "换路瞬间，电容电压和电感电流不能突变。先找换路前的稳态，再列出初始条件。",
          },
        ],
        original: page.original,
      };
    }
    if (method === "materials.pageImage") {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1132"><rect width="800" height="1132" fill="#ffffff"/><text x="70" y="110" font-size="30" fill="#2E2236">换路定律 · 示意原页</text></svg>';
      return {
        dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        width: 800,
        height: 1132,
      };
    }
    if (method === "materials.reveal") {
      return { ok: true };
    }
    if (method === "lesson.current") {
      return local.mockCurrent || null;
    }
    if (method === "lesson.prepare") {
      const today = desk.local().today as
        | {
            mastery?: {
              subjects?: Array<{
                name: string;
                chapters?: Array<{
                  k: string;
                  t: string;
                  items?: Array<{ text?: string }>;
                  lv?: number[];
                }>;
              }>;
            };
          }
        | undefined;
      const subjects = today?.mastery?.subjects || [];
      let point: LessonPoint = {
        subject: "电工电子",
        chapter: String(params.k || "ee4"),
        chapterTitle: "动态电路",
        text: "换路定律",
        level: "掌握",
      };
      const idx = Number(params.i ?? 0);
      for (const s of subjects) {
        for (const ch of s.chapters || []) {
          if (ch.k === params.k) {
            point = {
              subject: s.name,
              chapter: ch.k,
              chapterTitle: ch.t,
              text: ch.items?.[idx]?.text || ch.t,
              level: ch.lv?.[idx] === 1 ? "了解" : "掌握",
            };
          }
        }
      }
      const id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      return {
        lessonId: `demo-${id}`,
        status: "ready",
        point,
        outline: {
          segments: [
            { n: 1, title: "先认清是什么", goal: "用自己的话说出定义", sources: [page.ref] },
            {
              n: 2,
              title: "动手看一看",
              goal: "观察变化前后的关系",
              sources: [page.ref],
              lab: "rc_transient",
            },
            { n: 3, title: "试着用一次", goal: "独立完成一个小例子", sources: [page.ref] },
          ],
          estMinutes: 15,
          opening: "我们先看清换路前后，哪些量不能突然改变。",
          watchOut: "先找初始条件，再计算。",
        },
        sources: [page],
        videos: [
          {
            id: "demo-video",
            title: "第 37 讲 换路定律",
            durationSec: 2520,
            available: page.original === "available",
            transcript: true,
          },
        ],
        record: {
          lessonCount: 1,
          lastStuck: "换路前后哪些量不能突变",
          worked: ["动手实验"],
          failed: ["水流类比"],
        },
        model: null,
        usage: { total: 0 },
      } satisfies LessonData;
    }
    if (method === "lesson.begin") {
      if (local.prepared) {
        local.mockCurrent = {
          ...local.prepared,
          status: "active",
          segment: 1,
          checks: { asked: 0, correct: 0 },
          startedAt: Date.now(),
          minutes: 0,
        };
      }
      return { status: "active", message: `开始上课：${getLessonPointTitle(local.prepared)}` };
    }
    if (method === "lesson.event") {
      if (!local.mockCurrent) {
        throw new Error("示意课程已结束");
      }
      if (params.type !== "stuck") {
        local.mockCurrent.status = params.type === "pause" ? "paused" : "active";
      }
      return structuredClone(local.mockCurrent);
    }
    if (method === "lesson.abandon") {
      local.mockCurrent = null;
      return { status: "abandoned" };
    }
    if (method === "lesson.finish") {
      local.mockCurrent = null;
      return {
        status: "done",
        state: "learned",
        noteId: null,
        summary: {
          title: `${getLessonPointTitle(local.prepared)} · 课后笔记`,
          keyPoints: [
            "先认清定义，再判断条件。",
            "每一步都说明使用的关系。",
            "用一道小题检查理解。",
          ],
          formulas: ["u_C(0^+)=u_C(0^-)"],
          pitfalls: ["初始条件需要从换路前求出。"],
          stuck: [{ segment: 2, what: "换路前后的量", resolved: true }],
          next: "先练 4 道，再看哪里需要补讲。",
        },
        next: {
          kind: "set",
          k: local.selection?.k || "ee4",
          i: local.selection?.i || 0,
          size: 4,
        },
        model: null,
        usage: { total: 0 },
      } satisfies LessonFinishResult;
    }
    throw new Error("示意数据不支持这个操作");
  }

  async function rpc<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    local = data(),
    key = desk.sessionKey(),
  ): Promise<T> {
    const family = method.startsWith("materials.") ? "materials" : "lesson";
    if (local.mock.has(family)) {
      return mockRpc(method, params, local) as T;
    }
    try {
      return await desk.request<T>(
        `pinkie.learning.${family === "lesson" ? "desk." : ""}${method}`,
        { sessionKey: key, ...params },
        50_000,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/unknown method|method (?:not found|not registered)|未知方法/i.test(message)) {
        throw error;
      }
      local.mock.add(family);
      return mockRpc(method, params, local) as T;
    }
  }

  function skeleton(host: HTMLElement, count = 4): void {
    const n = createEl("div", "lesson-skeleton");
    n.setAttribute("aria-label", "加载中");
    for (let i = 0; i < count; i++) {
      n.append(createEl("i"));
    }
    host.append(n);
  }

  function openDialog(title: string, cls = ""): HTMLDialogElement {
    const node = createEl("dialog", `lesson-dialog ${cls}`.trim());
    const header = createEl("header");
    const close = btn("关闭", () => node.close(), "lesson-icon", "x");
    close.setAttribute("aria-label", `关闭${title}`);
    node.setAttribute("aria-label", title);
    header.append(createEl("h2", "", title), close);
    node.append(header);
    const previous = document.activeElement as HTMLElement | null;
    root()?.append(node);
    node.addEventListener(
      "close",
      () => {
        node.remove();
        if (previous?.isConnected) {
          previous.focus();
        }
      },
      { once: true },
    );
    node.showModal?.();
    close.focus();
    return node;
  }

  async function mountStatus(host: HTMLElement, initial?: MaterialsStatus): Promise<void> {
    const local = data();
    const key = desk.sessionKey();
    const control = btn("讲义状态", openMaterials, "materials-status", "file-text");
    host.append(control);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    let hasJobs = false;
    const update = (m: MaterialsStatus) => {
      if (!valid(key, control)) {
        return;
      }
      const busy = m.busy || m.jobs?.find((j) => j.state === "running");
      const mounted = m.mounted ?? m.roots?.some((r) => r.mounted);
      hasJobs = Boolean(busy);
      if (!hasJobs) {
        clearInterval(statusPolling);
        statusPolling = undefined;
      }
      const label = busy
        ? `${BUSY_JOB_LABELS[busy.kind] || "正在处理"} ${Number(busy.done || 0).toLocaleString()} / ${Number(busy.total || 0).toLocaleString()}`
        : mounted
          ? `讲义 · 已索引 ${m.indexedFiles ?? m.files?.indexed ?? 0} 份 · ${formatMaterialStamp(m.updatedAt || m.roots?.[0]?.lastScanAt)} 更新`
          : "U盘未插 · 用本机索引";
      control.replaceChildren(
        desk.icon(mounted ? "usb" : "hard-drive", { size: "xs" }),
        createEl("span", "", label),
      );
      control.title = label;
      if (local.mock.has("materials")) {
        control.append(createEl("small", "status-demo", "讲义示意数据"));
      }
    };

    if (initial) {
      update(initial);
    } else {
      control.setAttribute("aria-busy", "true");
      try {
        update(await rpc<MaterialsStatus>("materials.status", {}, local, key));
      } catch (error) {
        if (valid(key, control)) {
          control.replaceChildren(createEl("span", "", "讲义状态未读到 · 点此重试"));
          control.title = error instanceof Error ? error.message : String(error);
        }
      } finally {
        control.removeAttribute("aria-busy");
      }
    }

    clearInterval(statusPolling);
    if (hasJobs && valid(key, control)) {
      statusPolling = setInterval(async () => {
        if (
          !valid(key, control) ||
          root()?.dataset.view !== "today" ||
          document.hidden ||
          (desk.isFocused && !desk.isFocused())
        ) {
          return;
        }
        try {
          update(await rpc<MaterialsStatus>("materials.status", {}, local, key));
        } catch (error) {
          if (valid(key, control)) {
            control.title = error instanceof Error ? error.message : String(error);
          }
        }
      }, 15_000);
    }
  }

  async function openMaterials(): Promise<void> {
    const node = openDialog("讲义", "materials-panel");
    const body = createEl("div");
    node.append(body);
    const key = desk.sessionKey();
    const local = data();
    let revision = 0;

    async function load(): Promise<void> {
      const token = ++revision;
      body.replaceChildren();
      skeleton(body, 6);
      try {
        const [status, unsupported] = await Promise.all([
          rpc<MaterialsStatus>("materials.status", {}, local, key),
          rpc<
            | Array<{ path: string; reason: string }>
            | { files?: Array<{ path: string; reason: string }>; error?: string }
          >("materials.unsupported", {}, local, key).catch((error) => ({
            error: error instanceof Error ? error.message : String(error),
          })),
        ]);
        if (!valid(key, node) || token !== revision) {
          return;
        }
        body.replaceChildren(
          createEl(
            "p",
            "lesson-meta",
            `原件留在U盘，本机只存文字和页码 · 占用 ${Math.round((status.storeBytes || 0) / 1_048_576)} MB`,
          ),
        );
        for (const r of status.roots || []) {
          const line = createEl("div", "material-root");
          line.append(
            desk.icon(r.mounted ? "usb" : "hard-drive", { size: "sm" }),
            createEl("strong", "", r.label),
            createEl(
              "small",
              "",
              r.mounted ? "已连接" : `未连接 · 上次 ${formatMaterialStamp(r.lastScanAt)}`,
            ),
            createEl("code", "", r.path),
          );
          body.append(line);
        }
        if (!status.roots?.length) {
          body.append(createEl("p", "lesson-banner", "尚未发现讲义目录，插上U盘后立即扫描。"));
        }
        const jobs = status.jobs || [];
        for (const [kind, title] of [
          ["scan", "索引"],
          ["ocr", "识别"],
          ["map", "对齐"],
          ["vision", "读页"],
          ["transcribe", "转写"],
        ] as const) {
          const j = jobs.find((item) => item.kind === kind) || {
            kind,
            done: 0,
            total: 0,
            state: "idle",
          };
          const row = createEl("div", "material-job");
          const meter = createEl("progress");
          meter.max = Math.max(1, j.total || 0);
          meter.value = j.done || 0;
          meter.setAttribute("aria-label", title);
          row.dataset.state = j.state;
          row.append(
            createEl("span", "", title),
            meter,
            createEl(
              "small",
              "",
              `${j.done || 0} / ${j.total || 0}${j.state === "paused" ? " · 已暂停" : ""}`,
            ),
          );
          if (j.reason) {
            row.append(createEl("p", "lesson-meta", j.reason));
          }
          if (kind === "vision") {
            row.append(
              createEl(
                "p",
                "lesson-meta",
                status.visionBudget
                  ? `今日读页额度 ${status.visionBudget.used} / ${status.visionBudget.limit}`
                  : "今日读页额度：服务端尚未提供",
              ),
            );
          }
          body.append(row);
        }
        const missing = Object.entries(status.tools || {})
          .filter(([, ok]) => !ok)
          .map(([name]) => name);
        if (missing.length) {
          body.append(
            createEl("p", "lesson-banner", `缺少 ${missing.join("、")}，对应任务暂不可用。`),
          );
        }
        const details = createEl("details");
        const list = Array.isArray(unsupported)
          ? unsupported
          : ("files" in unsupported ? unsupported.files : undefined) || [];
        details.append(createEl("summary", "", `读不出的资料 ${list.length}`));
        if (!Array.isArray(unsupported) && unsupported.error) {
          details.append(createEl("p", "", unsupported.error));
        }
        for (const item of list) {
          details.append(createEl("p", "lesson-meta", `${item.path} · ${item.reason}`));
        }
        body.append(details);

        const actions = createEl("footer", "lesson-actions");
        const control = async (
          button: HTMLButtonElement,
          method: string,
          params: Record<string, unknown>,
        ) => {
          button.disabled = true;
          try {
            await rpc(method, params, local, key);
            if (valid(key, node)) {
              await load();
            }
          } finally {
            button.disabled = false;
          }
        };
        actions.append(
          btn("立即扫描", (b) => control(b, "materials.scan", {})),
          btn("现在转写", (b) =>
            control(b, "materials.jobs.control", { kind: "transcribe", action: "now" }),
          ),
        );
        const paused = jobs.length > 0 && jobs.every((j) => j.state === "paused");
        actions.append(
          btn(
            paused ? "全部继续" : "全部暂停",
            async (b) => {
              b.disabled = true;
              try {
                for (const j of jobs) {
                  await rpc(
                    "materials.jobs.control",
                    { kind: j.kind, action: paused ? "resume" : "pause" },
                    local,
                    key,
                  );
                }
                if (valid(key, node)) {
                  await load();
                }
              } finally {
                b.disabled = false;
              }
            },
            "lesson-ghost",
          ),
        );
        body.append(actions);
        markDemo(body, local);
      } catch (error) {
        if (valid(key, node)) {
          body.replaceChildren(
            createEl("p", "lesson-error", error instanceof Error ? error.message : String(error)),
            btn("重试", load),
          );
        }
      }
    }
    await load();
  }

  function renderEmpty(host: HTMLElement): void {
    const node = createEl("div", "lesson-empty");
    const image = createEl("img", "pk-sticker");
    image.src =
      desk.sticker?.("thinking-pencil") ||
      `${desk.base || ""}laolao-pinkie-buddy-learning-working.png`;
    image.alt = "碧琪";
    node.append(
      image,
      createEl("h2", "", "先选一个想学的考点。"),
      createEl("p", "", "回到今日，点地图上的考点，就可以备课。"),
      btn("选择考点", () => desk.go("today"), "lesson-primary"),
      btn("回今日", () => desk.go("today"), "link"),
    );
    host.append(node);
  }

  async function openFocus(focus: LessonFocus): Promise<void> {
    if (focus.kind === "lesson") {
      const local = data();
      const key = desk.sessionKey();
      local.current = await rpc<LessonData | null>("lesson.current", {}, local, key);
      if (valid(key)) {
        if (local.current) {
          desk.chat?.open?.();
        } else {
          await open(focus.payload || {});
        }
      }
      return;
    }
    await open(focus.payload || {});
  }

  async function open(selection: LessonSelection): Promise<void> {
    const local = data();
    local.selection = {
      k: selection.k || selection.chapter,
      i: selection.i ?? selection.item ?? 0,
    };
    local.result = null;
    local.prepared = null;
    local.begun = null;
    local.prepareError = "";
    local.revision++;
    await desk.switchStageMode("learn");
  }

  function renderSide(host: HTMLElement, state: string, text: string): HTMLElement {
    const side = createEl("aside", "lesson-side");
    const image = createEl("img", "pk-sticker");
    const art =
      state === "working" ? "thinking-pencil" : state === "happy" ? "correct" : "lesson-chalk";
    image.src =
      desk.sticker?.(art) ||
      `${desk.base || ""}${state === "question" ? "laolao-learning-question.png" : `laolao-pinkie-buddy-learning-${state}.png`}`;
    image.alt = "碧琪";
    side.append(image, createEl("p", "lesson-speech", text));
    host.append(side);
    return side;
  }

  function showConflict(current: LessonData, proceed: () => Promise<void>): void {
    const node = openDialog("还有一节没上完", "lesson-conflict");
    node.append(
      createEl(
        "p",
        "",
        `「${getLessonPointTitle(current)}」上到第 ${current.segment || 1} / ${current.outline?.segments?.length || 1} 段。`,
      ),
    );
    const actions = createEl("div", "lesson-actions");
    const resumeBtn = btn(
      "继续那一节",
      () => {
        node.close();
        data().current = current;
        desk.chat?.open?.();
      },
      "lesson-primary",
    );
    actions.append(
      resumeBtn,
      btn("放弃它，开始这一节", async (b) => {
        b.disabled = true;
        await rpc("lesson.abandon", { lessonId: current.lessonId });
        node.close();
        await proceed();
      }),
    );
    node.append(actions);
    resumeBtn.focus();
  }

  function mount(host: HTMLElement): void {
    const local = data();
    const key = desk.sessionKey();
    const token = ++local.revision;
    const paper = createEl("article", "lesson-paper");
    host.append(paper);
    host.classList.add("lesson-stage");
    if (local.finishing) {
      skeleton(paper);
      renderSide(host, "working", "碧琪在整理笔记…");
      return;
    }
    if (local.result) {
      renderSummary(host, paper, local);
      return;
    }
    if (!local.selection?.k) {
      renderEmpty(paper);
      return;
    }
    if (local.prepared) {
      renderPrepared(host, paper, local);
      return;
    }

    skeleton(paper, 5);
    const side = renderSide(host, "typing", "碧琪在备课… 0 秒");
    const active = () => valid(key, host) && token === local.revision;
    const started = Date.now();
    let expired = false;
    const timer = setInterval(() => {
      if (!active()) {
        clearInterval(timer);
        return;
      }
      const sec = Math.floor((Date.now() - started) / 1000);
      const speech = side.querySelector("p");
      if (speech) {
        speech.textContent = `碧琪在备课… ${sec} 秒`;
      }
      if (sec >= 45) {
        expired = true;
        clearInterval(timer);
        local.revision++;
        paper.replaceChildren(
          createEl("p", "lesson-error", "备课超时，重试"),
          btn(
            "重试",
            () => {
              local.prepared = null;
              desk.refresh();
            },
            "lesson-secondary",
            "rotate-ccw",
          ),
        );
        if (speech) {
          speech.textContent = "备课超时了";
        }
      }
    }, 1000);
    stageCleanups.set(host, () => clearInterval(timer));
    paper.append(
      btn(
        "取消备课",
        () => {
          local.revision++;
          if (desk.back) {
            desk.back();
          } else {
            desk.go("today");
          }
        },
        "link",
      ),
    );

    const prepare = async () => {
      try {
        const result = await rpc<LessonData>("lesson.prepare", local.selection || {}, local, key);
        if (!active() || expired) {
          return;
        }
        clearInterval(timer);
        local.prepared = result;
        desk.refresh();
      } catch (error) {
        if (!active() || expired) {
          return;
        }
        clearInterval(timer);
        paper.replaceChildren(
          createEl("p", "lesson-error", error instanceof Error ? error.message : String(error)),
          btn("重试", () => desk.refresh()),
          btn(
            desk.backName?.(desk.backView?.()) || "回今日",
            () => (desk.back ? desk.back() : desk.go("today")),
            "link",
          ),
        );
        const speech = side.querySelector("p");
        if (speech) {
          speech.textContent = "备课暂时没完成，稍后再试。";
        }
      }
    };

    void rpc<LessonData | null>("lesson.current", {}, local, key)
      .then((current) => {
        if (!active()) {
          return;
        }
        if (current && (current.status === "active" || current.status === "paused")) {
          clearInterval(timer);
          showConflict(current, prepare);
        } else {
          void prepare();
        }
      })
      .catch((error) => {
        if (active()) {
          clearInterval(timer);
          paper.replaceChildren(
            createEl("p", "lesson-error", error instanceof Error ? error.message : String(error)),
            btn("重试", () => desk.refresh()),
          );
        }
      });
    markDemo(paper, local);
  }

  function renderPrepared(host: HTMLElement, paper: HTMLElement, local: LessonUiState): void {
    const lesson = local.prepared;
    if (!lesson) {
      return;
    }
    const key = desk.sessionKey();
    const outline = lesson.outline || {};
    paper.append(
      createEl(
        "p",
        "lesson-meta",
        `${lesson.point?.subjectName || lesson.point?.subject || ""} · ${lesson.point?.chapterTitle || ""} · 考纲：${lesson.point?.level || "了解"}`,
      ),
      createEl("h1", "", getLessonPointTitle(lesson)),
    );
    if (!lesson.model) {
      paper.append(createEl("p", "lesson-meta", "这次用的是简版课纲"));
    }
    const list = createEl("ol", "lesson-outline");
    for (const [index, seg] of (outline.segments || []).entries()) {
      const row = createEl("li");
      const copy = createEl("div");
      const title = createEl("h3", "", seg.title);
      if (seg.lab) {
        title.append(desk.icon("flask-conical", { size: "xs" }));
      }
      copy.append(title, createEl("p", "", seg.goal));
      row.append(createEl("b", "", String(seg.n || index + 1)), copy);
      list.append(row);
    }
    paper.append(list);
    if (outline.watchOut) {
      paper.append(createEl("p", "keyp", outline.watchOut));
    }
    if (lesson.sources?.some((s) => s.original === "offline")) {
      paper.append(
        createEl("p", "lesson-banner", "U盘未插 · 讲义用本机文字，原页和视频暂时打不开"),
      );
    }
    const sources = createEl("section", "lesson-sources");
    sources.append(createEl("h2", "", "讲义出处"));
    if (!lesson.sources?.length) {
      sources.append(createEl("p", "lesson-meta", "暂无对应讲义，可以照常上课。"));
    }
    let extra: HTMLDetailsElement | undefined;
    for (const [i, p] of (lesson.sources || []).entries()) {
      if (i === 4) {
        extra = createEl("details");
        extra.append(createEl("summary", "", `再看 ${lesson.sources!.length - 4} 条`));
        sources.append(extra);
      }
      const row = createEl("div", "lesson-source");
      row.append(
        desk.icon("file-text", { size: "xs" }),
        createEl("span", "", p.citation || `${p.title} · ${p.label || ""}`),
        createEl("small", "lesson-chip", getMaterialReadLabel(p.readBy)),
        btn("看原页", () => openPage(p, lesson.sources), "lesson-ghost", "eye"),
      );
      (i >= 4 && extra ? extra : sources).append(row);
    }
    paper.append(sources);

    for (const v of lesson.videos || []) {
      const row = createEl("div", "lesson-source");
      const openBtn = btn(
        "打开视频",
        () => rpc("materials.reveal", { videoId: v.id }),
        "lesson-ghost",
        "play",
      );
      openBtn.disabled = !v.available;
      if (!v.available) {
        openBtn.title = "插上U盘才能打开视频";
      }
      row.append(
        createEl(
          "span",
          "",
          `${v.title} · ${Math.round((v.durationSec || 0) / 60)} 分钟 · ${v.transcript ? "有转写稿" : "暂无转写稿"}`,
        ),
        openBtn,
      );
      paper.append(row);
    }

    const actions = createEl("footer", "lesson-actions");
    actions.append(
      createEl(
        "small",
        "lesson-meta",
        `预计 ${outline.estMinutes || 15} 分钟 · 备课 ${formatLessonModel(lesson.model)} · ${formatLessonUsage(lesson.usage)} tokens`,
      ),
      btn("换一个考点", () => desk.go("today")),
    );
    actions.append(
      btn(
        "开始上课",
        async (b) => {
          b.disabled = true;
          try {
            local.begun ||= {
              result: await rpc<{ status: string; message: string }>(
                "lesson.begin",
                { lessonId: lesson.lessonId },
                local,
                key,
              ),
              sent: false,
            };
            if (!valid(key, host)) {
              return;
            }
            local.current = { ...lesson, status: "active", startedAt: Date.now(), segment: 1 };
            if (local.mock.has("lesson") || local.begun.sent) {
              desk.chat?.open?.();
            } else {
              await desk.askBiqi(local.begun.result.message);
              local.begun.sent = true;
            }
          } finally {
            b.disabled = false;
          }
        },
        "lesson-pink",
      ),
    );
    paper.append(actions);
    markDemo(paper, local);

    const rawStuck = lesson.record?.lastStuck;
    const stuckList = (Array.isArray(rawStuck) ? rawStuck : rawStuck ? [rawStuck] : [])
      .map((item) => (typeof item === "string" ? item : item?.what || item?.title || ""))
      .filter(Boolean);
    const stuck = stuckList.join("、");
    renderSide(
      host,
      "question",
      (outline.opening || "我们先把这个考点学清楚。") +
        (stuck ? `\n上次我们卡在${stuck}，这次换个讲法。` : ""),
    );
    desk.motion?.splitIn?.(paper.querySelector("h1"));
  }

  async function openPage(
    source: MaterialSourcePage,
    sources: MaterialSourcePage[] = [source],
  ): Promise<void> {
    const release = desk.claimHeavy?.("pdf", desk.pane?.());
    if (release === false) {
      return;
    }
    const node = openDialog("原页", "lesson-viewer");
    const body = createEl("div", "page-body");
    const footer = createEl("footer", "lesson-actions");
    const key = desk.sessionKey();
    const local = data();
    let page: MaterialSourcePage = { ...source };
    let revision = 0;
    let zoom = 1;
    node.addEventListener(
      "close",
      () => {
        if (typeof release === "function") {
          release();
        }
      },
      { once: true },
    );

    const citation = createEl("p", "lesson-meta");
    node.insertBefore(citation, node.children[1] || null);
    node.append(body, footer);
    const tools = createEl("div", "page-tools");
    const scale = (delta: number) => {
      zoom = Math.max(1, Math.min(2, zoom + delta));
      const image = body.querySelector<HTMLImageElement>("img");
      if (image) {
        image.style.width = `${zoom * 100}%`;
      }
    };
    const reveal = btn(
      "在访达中显示",
      () => rpc("materials.reveal", { ref: page.ref }, local, key),
      "lesson-ghost",
      "folder-open",
    );
    tools.append(
      btn("缩小", () => scale(-0.5), "lesson-icon", "zoom-out"),
      btn("放大", () => scale(0.5), "lesson-icon", "zoom-in"),
      reveal,
    );
    node.insertBefore(tools, body);

    function adjacent(delta: number): void {
      const neighbor = delta < 0 ? page.prevRef : page.nextRef;
      if (neighbor) {
        page = {
          ref: neighbor,
          title: page.title,
          readBy: page.readBy,
          original: page.original,
        };
        void load();
        return;
      }
      const match = /^(m:[^:]+:)(\d+)$/.exec(page.ref);
      if (match) {
        const n = Number(match[2]) + delta;
        if (n < 1) {
          return;
        }
        page = {
          ...page,
          ref: `${match[1]}${n}`,
          label: `第 ${n} 页`,
          citation: `${page.title} · 第 ${n} 页`,
        };
      } else {
        const index = sources.findIndex((p) => p.ref === page.ref);
        if (!sources[index + delta]) {
          return;
        }
        page = { ...sources[index + delta] };
      }
      void load();
    }

    const previous = btn("上一页", () => adjacent(-1), "lesson-ghost", "chevron-left");
    const next = btn("下一页", () => adjacent(1), "lesson-ghost", "chevron-right");
    const number = createEl("span", "lesson-meta");
    footer.append(previous, number, next);

    async function load(): Promise<void> {
      const token = ++revision;
      zoom = 1;
      body.replaceChildren();
      skeleton(body, 5);
      citation.textContent = `${page.citation || page.title} · ${getMaterialReadLabel(page.readBy)}`;
      number.textContent = page.label || "";
      reveal.disabled = page.original === "offline";
      previous.disabled = page.ref.endsWith(":1");
      next.disabled = page.totalPages
        ? Number(page.ref.split(":").at(-1)) >= page.totalPages
        : false;
      try {
        const result = await rpc<{ pages?: MaterialSourcePage[]; original?: string }>(
          "materials.read",
          { ref: page.ref, span: 1, vision: "never" },
          local,
          key,
        );
        if (!valid(key, node) || token !== revision) {
          return;
        }
        const read = result.pages?.[0] || page;
        page = { ...page, ...read };
        const offline = result.original === "offline" || page.original === "offline";
        reveal.disabled = offline;
        previous.disabled = page.prevRef === null || page.ref.endsWith(":1");
        next.disabled =
          page.nextRef === null ||
          Boolean(page.totalPages && Number(page.ref.split(":").at(-1)) >= page.totalPages);
        citation.textContent = `${page.citation || page.title} · ${getMaterialReadLabel(page.readBy)}`;
        number.textContent = page.totalPages
          ? `${String(page.ref).split(":").at(-1)} / ${page.totalPages}`
          : page.label || "";
        body.replaceChildren();
        if (offline) {
          body.append(
            createEl(
              "p",
              "lesson-banner",
              "插上U盘可以看原页" +
                (read.readBy === "ocr"
                  ? " · 识别文字，公式以原页为准"
                  : read.readBy === "unread"
                    ? " · 这页还没认字"
                    : ""),
            ),
          );
        }
        const textOnly = /\.(?:pptx?|docx?)(?:\s|$|·)/i.test(page.title || page.citation || "");
        if (!offline && !textOnly) {
          const image = await rpc<{ dataUrl?: string }>(
            "materials.pageImage",
            { ref: page.ref },
            local,
            key,
          );
          if (!valid(key, node) || token !== revision) {
            return;
          }
          const img = createEl("img", "page-image");
          if (!/^data:image\/(?:png|jpeg|webp|svg\+xml)[;,]/i.test(image.dataUrl || "")) {
            throw new Error("原页图片格式不可用");
          }
          img.src = image.dataUrl!;
          img.alt = page.citation || page.title;
          body.append(img);
        } else {
          body.append(
            createEl("div", "page-text", read.text || "这页还没有本机文字，插上U盘后再试。"),
          );
        }
        markDemo(body, local);
      } catch (error) {
        if (valid(key, node) && token === revision) {
          body.replaceChildren(
            createEl("p", "lesson-error", error instanceof Error ? error.message : String(error)),
            btn("重试", load),
          );
        }
      }
    }

    node.addEventListener("keydown", (e) => {
      if (
        (e.target as HTMLElement | null)?.closest("input,textarea,select,[contenteditable=true]")
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        adjacent(-1);
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        adjacent(1);
      }
      if (e.key === "+" || e.key === "=" || e.key === "-") {
        e.preventDefault();
        scale(e.key === "-" ? -0.5 : 0.5);
      }
    });
    await load();
  }

  function rememberConfirm(): void {
    confirmKeys?.abort();
    if (!bar) {
      return;
    }
    const pop = bar.querySelector(".lesson-finish-confirm");
    openConfirm = pop
      ? { lessonId: bar.dataset.lessonId, focused: pop.contains(document.activeElement) }
      : null;
  }

  function releasePadding(): void {
    if (!padding) {
      return;
    }
    padding.node.removeAttribute("data-pinkie-lesson-space");
    if (padding.value) {
      padding.node.style.setProperty("--pinkie-lesson-base-padding", padding.value);
    } else {
      padding.node.style.removeProperty("--pinkie-lesson-base-padding");
    }
    padding = null;
  }

  function clearBar(keep = false): void {
    currentRevision++;
    clearInterval(polling);
    polling = undefined;
    clearTimeout(messageDebounce);
    messageDebounce = undefined;
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (keep) {
      return;
    }
    rememberConfirm();
    bar?.remove();
    bar = null;
    releasePadding();
  }

  function messageColumn(): HTMLElement | null {
    return (
      desk.chat?.messageColumn?.() ||
      document.querySelector<HTMLElement>(
        "openclaw-chat-pane[active] .chat-thread, openclaw-chat-pane .chat-thread, .agent-chat__messages, .chat-thread, .chat-messages",
      )
    );
  }

  function positionBar(): void {
    if (!bar) {
      return;
    }
    const shared = desk.chat?.lessonHost?.();
    if (shared) {
      releasePadding();
      if (bar.parentElement !== shared) {
        shared.append(bar);
      }
      bar.style.cssText = "";
      bar.classList.add("lesson-bar--shared");
      const width = shared.getBoundingClientRect().width;
      bar.classList.toggle("lesson-bar--narrow", width < 720);
      bar.classList.toggle("lesson-bar--compact", width < 560);
      shared.closest(".pk-tonight")?.classList.add("pk-tonight--lesson");
      return;
    }
    const column = messageColumn();
    const viewport = column?.getBoundingClientRect();
    const rect = (column?.querySelector(".chat-thread-inner") || column)?.getBoundingClientRect();
    const side = document
      .querySelector("aside.sidebar:not(.sidebar--collapsed)")
      ?.getBoundingClientRect();
    const left = rect && rect.width > 300 ? rect.left : Math.max(side?.right || 0, 110);
    const width = rect && rect.width > 300 ? rect.width : window.innerWidth - left - 24;
    const top = Math.max(
      viewport?.top || 0,
      document.querySelector(".dashboard-header")?.getBoundingClientRect().bottom || 64,
    );
    Object.assign(bar.style, {
      left: `${left}px`,
      width: `${Math.max(250, width)}px`,
      top: `${top}px`,
    });
    bar.classList.toggle("lesson-bar--narrow", width < 720);
    bar.classList.toggle("lesson-bar--compact", width < 560);
    if (column && padding?.node !== column) {
      releasePadding();
      padding = {
        node: column,
        value: column.style.getPropertyValue("--pinkie-lesson-base-padding"),
      };
      column.style.setProperty("--pinkie-lesson-base-padding", getComputedStyle(column).paddingTop);
      column.setAttribute("data-pinkie-lesson-space", "");
      resizeObserver?.observe(column);
    }
  }

  async function refreshCurrent(): Promise<void> {
    if (
      !root()?.isConnected ||
      !desk.chat?.active?.() ||
      document.hidden ||
      (desk.isActivePane && !desk.isActivePane())
    ) {
      return;
    }
    const key = desk.sessionKey();
    const local = data();
    const token = ++currentRevision;
    try {
      const current = await rpc<LessonData | null>("lesson.current", {}, local, key);
      if (!valid(key) || !desk.chat?.active?.() || token !== currentRevision) {
        return;
      }
      if (current) {
        const prepared = local.prepared?.lessonId === current.lessonId ? local.prepared : null;
        current.sources ||=
          prepared?.sources ||
          [...new Set((current.outline?.segments || []).flatMap((s) => s.sources || []))].map(
            (ref, i) => ({
              ref,
              title: `讲义出处 ${i + 1}`,
              citation: `讲义出处 ${i + 1}`,
            }),
          );
      }
      local.current = current;
      paintBar(current, local);
    } catch (error) {
      if (!valid(key) || !desk.chat?.active?.() || token !== currentRevision) {
        return;
      }
      if (!bar) {
        bar = createEl("section", "lesson-bar");
        bar.setAttribute("aria-label", "课程条");
        bar.append(
          createEl("span", "lesson-meta", "课程状态暂时没读到"),
          btn("重试", refreshCurrent),
        );
        root()?.append(bar);
        positionBar();
      }
      report(bar, error);
    }
  }

  function paintBar(lesson: LessonData | null, local: LessonUiState): void {
    if (!lesson || (lesson.status !== "active" && lesson.status !== "paused")) {
      confirmKeys?.abort();
      bar?.remove();
      bar = null;
      openConfirm = null;
      releasePadding();
      return;
    }
    const signature = JSON.stringify([
      lesson.lessonId,
      lesson.status,
      lesson.segment,
      lesson.checks,
      lesson.outline?.segments,
      lesson.sources,
    ]);
    if (bar?.dataset.signature === signature) {
      positionBar();
      return;
    }
    rememberConfirm();
    const reopen = openConfirm?.lessonId === lesson.lessonId ? openConfirm : null;
    openConfirm = null;
    let finishAnchor: HTMLButtonElement | null;
    bar?.remove();
    bar = createEl("section", "lesson-bar");
    bar.dataset.signature = signature;
    bar.dataset.lessonId = lesson.lessonId;
    bar.dataset.status = lesson.status;
    bar.setAttribute("aria-label", "课程条");
    const title = createEl("div", "lesson-bar-title");
    title.append(
      createEl("i", "lesson-state"),
      createEl("strong", "", getLessonPointTitle(lesson)),
    );
    bar.append(title);

    const segments = lesson.outline?.segments || [];
    const segment = Number(lesson.segment) || 1;
    const dots = createEl("div", "lesson-segments");
    for (const [i, seg] of segments.entries()) {
      const dot = createEl("i", i + 1 < segment ? "done" : i + 1 === segment ? "current" : "");
      dot.title = seg.title;
      dots.append(dot);
    }
    dots.append(createEl("span", "lesson-segment-count", `${segment} / ${segments.length}`));
    bar.append(dots);

    const actions = createEl("div", "lesson-bar-actions");
    const emitEvent = async (type: string, b: HTMLButtonElement) => {
      b.disabled = true;
      const key = desk.sessionKey();
      try {
        const result = await rpc<LessonData>(
          "lesson.event",
          { lessonId: lesson.lessonId, type, segment },
          local,
          key,
        );
        if (!valid(key)) {
          return;
        }
        local.current = result;
        if (type === "resume" || type === "stuck") {
          const text =
            type === "stuck"
              ? "这段没懂，换个讲法"
              : `继续上课：${getLessonPointTitle(lesson)}，从第 ${segment} 段「${segments[segment - 1]?.title || ""}」接着讲`;
          if (!local.mock.has("lesson")) {
            await desk.askBiqi(text);
          }
        }
        await refreshCurrent();
      } finally {
        b.disabled = false;
      }
    };

    if (lesson.status === "paused") {
      dots.replaceChildren(createEl("span", "", "已暂停"));
      finishAnchor = btn("下课", (b) => confirmFinish(lesson, b), "lesson-ghost");
      actions.append(
        btn("继续上课", (b) => emitEvent("resume", b), "lesson-primary", "play"),
        finishAnchor,
      );
    } else {
      const sourceButton = btn(
        `出处 ${(lesson.sources || []).length}`,
        () => {
          const existing = bar?.querySelector(".lesson-source-popover");
          if (existing) {
            existing.remove();
            return;
          }
          const pop = createEl("div", "lesson-source-popover");
          pop.setAttribute("role", "region");
          pop.setAttribute("aria-label", "本节出处");
          for (const p of lesson.sources || []) {
            pop.append(
              btn(p.citation || p.title, () => openPage(p, lesson.sources), "lesson-ghost"),
            );
          }
          if (!lesson.sources?.length) {
            pop.append(createEl("p", "lesson-meta", "这节课暂无讲义出处。"));
          }
          pop.append(btn("收起", () => pop.remove(), "link"));
          bar?.append(pop);
        },
        "lesson-ghost lesson-bar-source",
        "file-text",
      );
      sourceButton.title = "讲义出处";
      const stuck = btn(
        "没懂，换个讲法",
        (b) => emitEvent("stuck", b),
        "lesson-secondary lesson-bar-stuck",
        "rotate-ccw",
      );
      stuck.setAttribute("aria-label", "没懂，换个讲法");
      const pauseBtn = btn(
        "暂停",
        (b) => emitEvent("pause", b),
        "lesson-ghost lesson-bar-pause",
        "pause",
      );
      pauseBtn.title = "暂停上课";
      pauseBtn.setAttribute("aria-label", "暂停");
      const ready = isLessonReadyForPractice(lesson);
      finishAnchor = btn(
        "讲完了，去练",
        (b) => (ready ? finish(lesson, b) : confirmFinish(lesson, b)),
        ready ? "lesson-pink" : "lesson-secondary",
        "arrow",
      );
      actions.append(sourceButton, stuck, pauseBtn, finishAnchor);
    }
    bar.append(actions);
    if (local.mock.has("lesson")) {
      bar.dataset.demo = "true";
      title.append(createEl("small", "lesson-meta", "示意数据"));
    }
    root()?.append(bar);
    positionBar();
    if (reopen) {
      confirmFinish(lesson, finishAnchor, reopen.focused);
    }
  }

  function confirmFinish(lesson: LessonData, anchor: HTMLButtonElement | null, focus = true): void {
    confirmKeys?.abort();
    const keys = (confirmKeys = new AbortController());
    bar?.querySelector(".lesson-finish-confirm")?.remove();
    const pop = createEl("div", "lesson-finish-confirm");
    pop.setAttribute("role", "region");
    pop.setAttribute("aria-label", "确认下课");
    const yes = btn("下课", (b) => finish(lesson, b), "lesson-primary");
    const dismiss = () => {
      keys.abort();
      pop.remove();
      anchor?.focus();
    };
    pop.append(createEl("p", "", "还没讲完，确定下课吗？"), yes, btn("再听一会", dismiss, "link"));
    // Catch only this confirmation before the study desk's document-wide Escape handler.
    window.addEventListener(
      "keydown",
      (event) => {
        if (
          event.key !== "Escape" ||
          event.isComposing ||
          event.repeat ||
          event.defaultPrevented ||
          !pop.isConnected ||
          !(event.target instanceof Node) ||
          !pop.contains(event.target)
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      },
      { capture: true, signal: keys.signal },
    );
    bar?.append(pop);
    if (focus) {
      yes.focus();
    }
  }

  async function finish(lesson: LessonData, button?: HTMLButtonElement): Promise<void> {
    const local = data();
    const key = desk.sessionKey();
    if (local.finishing) {
      return;
    }
    local.finishing = true;
    if (button) {
      button.disabled = true;
    }
    local.finishedLesson = lesson;
    local.result = null;
    desk.local().stageMode = "learn";
    desk.go("stage");
    try {
      const history = local.mock.has("lesson")
        ? { messages: [] as LessonTranscriptMessage[] }
        : await desk.request<{ messages?: LessonTranscriptMessage[] }>("chat.history", {
            sessionKey: key,
            limit: 200,
          });
      const result = await rpc<LessonFinishResult>(
        "lesson.finish",
        {
          lessonId: lesson.lessonId,
          transcript: buildLessonTranscript(history.messages, lesson.startedAt),
        },
        local,
        key,
      );
      local.result = result;
      local.current = null;
    } catch (error) {
      local.finishError = error instanceof Error ? error.message : String(error);
      local.result = { failed: true };
    } finally {
      local.finishing = false;
      if (valid(key) && desk.local().view === "stage") {
        desk.refresh();
      }
    }
  }

  function renderSummary(host: HTMLElement, paper: HTMLElement, local: LessonUiState): void {
    const result = local.result || {};
    const lesson = local.finishedLesson || local.prepared || ({} as LessonData);
    const summary = result.summary || {};
    const checks = summary.checks || lesson.checks || { asked: 0, correct: 0 };
    paper.append(
      createEl(
        "p",
        "lesson-meta",
        `课后笔记 · ${formatMaterialStamp(Date.now())} · ${lesson.minutes || 0} 分钟`,
      ),
    );
    const title = createEl("h1", "lesson-summary-title");
    title.append(
      createEl("i", "dot learned"),
      document.createTextNode(summary.title || `${getLessonPointTitle(lesson)} · 课后笔记`),
    );
    paper.append(title);

    if (!summary.keyPoints?.length) {
      const failure = createEl("section", "lesson-note-failed");
      failure.append(
        createEl(
          "p",
          "",
          result.failed
            ? "下课暂时没完成，对话记录仍然保留。"
            : "这次没生成笔记，对话记录已经保存。",
        ),
        btn("再试一次", (b) => finish(lesson, b), "link"),
      );
      if (local.finishError) {
        failure.append(createEl("p", "lesson-meta", local.finishError));
      }
      paper.append(failure);
    } else {
      const points = createEl("ol", "lesson-keypoints");
      for (const text of summary.keyPoints) {
        points.append(createEl("li", "", text));
      }
      paper.append(points);
    }

    const formulas: HTMLElement[] = [];
    for (const tex of (summary.formulas || []).slice(0, 3)) {
      const n = createEl("div", "lesson-formula", tex);
      n.dataset.tex = tex;
      formulas.push(n);
      paper.append(n);
    }
    if (formulas.length && desk.renderMath) {
      void desk.renderMath(formulas).catch((error) => {
        if (paper.isConnected) {
          paper.append(
            createEl("p", "lesson-meta", error instanceof Error ? error.message : String(error)),
          );
        }
      });
    }
    for (const text of summary.pitfalls || []) {
      paper.append(createEl("p", "keyp", text));
    }
    for (const stuck of summary.stuck || []) {
      const n = createEl("p", `lesson-stuck${stuck.resolved ? "" : " unresolved"}`);
      n.append(
        desk.icon(stuck.resolved ? "circle-check" : "circle-dot", { size: "xs" }),
        document.createTextNode(`${stuck.what}${stuck.resolved ? "" : " · 下次先讲这里"}`),
      );
      paper.append(n);
    }

    const checkRow = createEl("div", "lesson-checks");
    const asked = Number(checks.asked) || 0;
    const correct = Number(checks.correct) || 0;
    checkRow.append(createEl("span", "lesson-meta", `理解检查 ${correct} / ${asked}`));
    for (let i = 0; i < Math.min(50, asked); i++) {
      const dot = createEl("i", i < correct ? "correct" : "");
      dot.setAttribute("aria-hidden", "true");
      checkRow.append(dot);
    }
    paper.append(
      checkRow,
      createEl(
        "p",
        "lesson-meta",
        `小结 ${formatLessonModel(result.model)} · ${formatLessonUsage(result.usage)} tokens`,
      ),
    );

    const actions = createEl("footer", "lesson-actions");
    const next = result.next;
    if (!result.failed) {
      actions.append(
        btn(
          next?.kind === "chat" ? "让碧琪出题" : "去练 4 道",
          () => {
            if (next?.kind === "chat") {
              return desk.askBiqi(
                `请围绕「${getLessonPointTitle(lesson)}」出一道理解练习题，一次只出一题。`,
              );
            }
            return desk.startSet({
              chapter: next?.k || local.selection?.k,
              item: next?.i ?? local.selection?.i,
              size: 4,
            });
          },
          "lesson-primary",
          "arrow",
        ),
      );
    }
    const notes = btn(
      "看笔记",
      () => desk.go("notes", { noteId: result.noteId }),
      "lesson-secondary",
      "notes",
    );
    notes.disabled = !result.noteId;
    actions.append(
      notes,
      btn(
        desk.backName?.(desk.backView?.()) || "回今日",
        () => (desk.back ? desk.back() : desk.go("today")),
        "link",
      ),
    );
    paper.append(actions);
    if (lesson.sources?.length) {
      paper.append(
        btn(
          "查看本节出处",
          () => openPage(lesson.sources![0], lesson.sources),
          "lesson-ghost",
          "file-text",
        ),
      );
    }
    markDemo(paper, local);
    renderSide(
      host,
      result.failed ? "working" : "happy",
      summary.next ||
        (result.failed ? "课程还在，稍后可以再试一次。" : "这节课学过了，接着试一小组。"),
    );
  }

  function notifyMessagesChanged(): void {
    if (messageDebounce !== undefined) {
      return;
    }
    messageDebounce = setTimeout(() => {
      messageDebounce = undefined;
      void refreshCurrent();
    }, 250);
  }

  function sync(): void {
    const todayFocus = (desk.local().today as { focus?: { kind?: string } } | undefined)?.focus;
    const live = Boolean(
      root()?.isConnected &&
      desk.chat?.active?.() &&
      !document.hidden &&
      (!desk.isActivePane || desk.isActivePane()),
    );
    const hasLesson = Boolean(data().current || data().prepared || todayFocus?.kind === "lesson");
    clearBar(live && hasLesson);
    if (root()?.dataset.view !== "today") {
      clearInterval(statusPolling);
      statusPolling = undefined;
    }
    if (!live) {
      return;
    }
    if (hasLesson) {
      void refreshCurrent();
    }
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(positionBar);
      const column = messageColumn();
      if (column) {
        resizeObserver.observe(column);
      }
      const sidebar = document.querySelector("aside.sidebar");
      if (sidebar) {
        resizeObserver.observe(sidebar);
      }
    }
  }

  const pause = (options: { chat?: boolean; samePane?: boolean } = {}) => {
    clearInterval(statusPolling);
    statusPolling = undefined;
    if (!options.chat || !options.samePane) {
      clearBar();
    }
  };

  return {
    open,
    openFocus,
    mountStatus,
    openMaterials,
    openPage,
    transcript: buildLessonTranscript,
    mount,
    sync,
    notifyMessagesChanged,
    pause,
    place: positionBar,
    unmount() {
      const stage = root()?.querySelector<HTMLElement>(".lesson-stage");
      if (stage) {
        stageCleanups.get(stage)?.();
        stageCleanups.delete(stage);
      }
      pause();
    },
    resume() {
      sync();
    },
    dispose() {
      data().revision++;
      pause();
      for (const d of root()?.querySelectorAll<HTMLDialogElement>(".lesson-dialog") || []) {
        d.close();
        d.remove();
      }
    },
  };
}
