import type { DrillBattleAdapter } from "../study-desk-views/drill.ts";
import {
  createHandbookController,
  type HandbookContext,
  type HandbookController,
  type HandbookControllerDeps,
  type HandbookKitAdapter,
  type HandbookTodayData,
} from "../study-desk-views/handbook.ts";
import type { LessonController, MaterialsStatus } from "../study-desk-views/lesson.ts";
/**
 * Native Study Desk shell controller (migrated from `laolao-study-desk.js`).
 *
 * Manages the scoped learning workspace, single-page + optional split chat-card
 * tiling, view & stage-mode registries, builtin today/stage/flashcard flows,
 * builtin model picker dialog, theme synchronization, focus-clock coordination,
 * and keyboard shortcuts.
 *
 * Strictly adheres to K6 constraints:
 * - ZERO `MutationObserver` (reconciliation is event-driven & explicit).
 * - ZERO new `window.__*` globals (all collaborators injected via options).
 * - ZERO module-load side effects (instantiated via `createStudyDeskController`).
 */
import {
  mountNotesView,
  type NotesViewContext,
  type NotesViewHandle,
} from "../study-desk-views/notes.ts";
import { createStudyDeskBoardViewSpec } from "./board.ts";
import { createDrillViewSpec } from "./drill-view.ts";
import { createModelPanel } from "./model-panel.ts";
import {
  GAME_PAGE_VIEWS,
  HAND_ICONS,
  ICON_ALIAS,
  ICON_SIZES,
  NOTE_ICONS,
  PLAYING_VIEWS,
  STUDY_DESK_CHAPTERS,
  STUDY_DESK_HINT_TEXT,
  formatQuestionFeedback,
  getBackViewName,
  getBackViewOf,
  handleMockDeskRequest,
  normalizeAnswerIds,
  parseQuestionStemParts,
  resolveOptionId,
  resolveSubjectIdForChapter,
  tileWorkspacePanes,
  type WorkspacePaneRect,
} from "./study-desk-data.ts";
import { mountTodayProgress, type TodayProgress } from "./today-progress.ts";
import type {
  StudyDeskHostBridge,
  StudyDeskKitApi,
  StudyDeskLocalSnapshot,
  StudyDeskMotionApi,
  StudyDeskRequestFn,
  StudyDeskViewContext,
  StudyDeskViewHandle,
  StudyDeskViewSpec,
} from "./types.ts";

const CONNECTING_PATTERN =
  /invalid handshake|first request must be connect|gateway socket unavailable|学习台正在连接/i;

const DESK_MUTATING_METHOD =
  /^pinkie\.learning\.(?:desk\.answer|notes\.(?:recall\.)?review|vocab\.review|desk\.lesson\.(?:begin|event|finish)|ref\.(?:collect|undo))$/;

const UNKNOWN_METHOD_PATTERN = /unknown method|method (?:not found|not registered)|未知方法/i;

const DESK_BLOCKED_TOAST = "这个模式还在开发中，碧琪先陪你在这里聊吧。";

export interface StudyDeskDomObserver {
  watch: (root: Element, options: MutationObserverInit) => void;
  disconnect: () => void;
}

export interface StudyDeskStageQuestion {
  id: string;
  k: string;
  i?: number;
  kind?: string;
  q: string;
  o?: Array<string | { id?: string; label?: string; text?: string }>;
  optionIds?: string[];
}

export interface StudyDeskStageAnswerResult {
  correct?: boolean;
  answer?: unknown;
  explanation?: string;
  independent?: boolean;
  lit?: boolean;
}

export interface StudyDeskStageState {
  set: { setId: string; title: string; questions: StudyDeskStageQuestion[] };
  index: number;
  selected: string[];
  blank?: string;
  confidence: number | null;
  hintUsed: boolean;
  results: Array<StudyDeskStageAnswerResult | undefined>;
  elapsed: number;
  activeAt: number;
  questionAt: number;
  streak: number;
  mode: string;
  pending?: boolean;
  summary?: boolean;
}

export interface StudyDeskPaneRecord {
  id: string;
  view: string;
  state: StudyDeskLocalSnapshot & {
    view: string;
    deskView: string;
    returnView?: string;
    gameStack?: string[];
    stageMode?: string;
    stage?: StudyDeskStageState;
    flash?: {
      notes: Array<Record<string, unknown>>;
      index: number;
      flipped: boolean;
      pending?: boolean;
    };
    inline?: Record<string, unknown>;
    notesRoute?: Record<string, unknown>;
    vocabRoute?: Record<string, unknown>;
    drillRoute?: Record<string, unknown>;
    rewardSummary?: Record<string, unknown>;
    entryRef?: string;
    loadingSet?: boolean;
    focusAsk?: boolean;
    demo?: boolean;
    boardRange?: string;
  };
  z: number;
  rect?: WorkspacePaneRect;
  host: HTMLElement | null;
  body?: HTMLDivElement;
  title?: HTMLSpanElement;
  runtime?:
    | (StudyDeskViewHandle & { resume?: () => void; keydown?: (e: KeyboardEvent) => void })
    | null;
  viewSpec?:
    | (StudyDeskViewSpec & { keydown?: (e: KeyboardEvent, ctx: StudyDeskViewContext) => void })
    | null;
  modeRuntime?: (StudyDeskViewHandle & { resume?: () => void }) | null;
  modeName?: string;
  heavy?: { kind: string } | false;
  timer?: ReturnType<typeof setInterval>;
  updateClock?: (() => void) | null;
  tuckBubble?: (() => void) | null;
}

interface WorkspaceRecord {
  panes: StudyDeskPaneRecord[];
  focus: number;
  chat: boolean;
  chatFocus: boolean;
  tiled: boolean;
  zTop: number;
  conversation?: string;
}

interface NotesBinding {
  mount: (pane: StudyDeskPaneRecord, host: HTMLElement) => NotesViewHandle;
  dispose: () => void;
}

export interface StudyDeskControllerOptions {
  mountInline?: (card: unknown, host: HTMLElement) => void;

  lessonFor?: (context: StudyDeskViewContext) => LessonController;
  gwRequest?: StudyDeskRequestFn;
  getSessionKey?: () => string;
  deskKit?: () => StudyDeskKitApi | null | undefined;
  extraIcons?: Record<string, string>;
  motion?: StudyDeskMotionApi;
  assetBaseUrl?: string;
  hasGameLayer?: () => boolean;
  onGameGoBack?: () => void;
  onSendDeskChat?: (text: string) => Promise<unknown>;
  onOpenSplit?: () => void;
  onRevealOrigin?: (origin: Record<string, unknown> | undefined) => void;
  onApplyNightTheme?: () => void;
  onMountLearningInline?: (payload: unknown, slot: HTMLElement) => void;
  onCloseDeskReader?: (host: HTMLElement) => void;
  onMountLibraryShelf?: () => Promise<void> | void;
  onStartDrill?: HandbookControllerDeps["startDrill"];
  onOpenLessonPoint?: HandbookControllerDeps["openLessonPoint"];
  onOpenMaterials?: HandbookControllerDeps["openMaterials"];
  onRetryWrongAttempt?: HandbookControllerDeps["retryWrongAttempt"];
  onOpenLibraryPage?: HandbookControllerDeps["openLibraryPage"];
  onQuizNotes?: NotesViewContext["quizNotes"];
  onRetryAttempt?: NotesViewContext["retryAttempt"];
  onAttachCorrection?: NotesViewContext["attachCorrection"];
  onOpenLibrary?: NotesViewContext["openLibrary"];
  onToast?: (message: string) => void;
  createDomObserver?: (callback: () => void) => StudyDeskDomObserver | null | undefined;
  storage?: Storage;
  document?: Document;
  window?: Window;
  now?: () => number;
  randomId?: () => string;
}

export interface StudyDeskController extends StudyDeskHostBridge {
  activeLesson?: () => LessonController | undefined;
  registerView: (id: string, spec: StudyDeskViewSpec) => () => void;
  registerStageMode: (id: string, spec: StudyDeskViewSpec) => void;
  backName: (view?: string) => string;
  backView: () => string;
  back: () => boolean | void;
  notice: (text: string, ms?: number) => void;
  handIcon: (name: string) => HTMLElement;
  motion: StudyDeskMotionApi;
  tokens: { get: (name: string) => string };
  askBiqi: (text: string) => Promise<void>;
  startSet: (params?: Record<string, unknown>, source?: HTMLButtonElement) => Promise<void>;
  switchStageMode: (mode: string) => Promise<void>;
  openBuiltinModel: () => void;
  openOtherPage: (id: string, opts?: Record<string, unknown>, fromRail?: boolean) => boolean | void;
  setLayout: (value: string) => boolean | void;
  tile: () => void;
  hasChat: () => boolean;
  toggleChat: (force?: boolean) => boolean | void;
  cards: () => Array<{ id: string; view: string; rect: WorkspacePaneRect; z: number }>;
  pages: () => Array<{ id: string; view: string; focused: boolean; state: StudyDeskLocalSnapshot }>;
  focusPane: (id: string) => void;
  claimHeavy: (kind: string, pane?: StudyDeskPaneRecord) => false | (() => void);
  readerContext: () => false | { host: Element | null; release: () => void };
  refresh: () => void;
  reconcile: () => void;
  syncTheme: () => void;
  toggleTheme: () => void;
  mount: () => void;
  unmount: () => void;
  isMounted: () => boolean;
  destroy: () => void;
}

export function createStudyDeskController(
  options: StudyDeskControllerOptions = {},
): StudyDeskController {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const docEl = doc.documentElement;
  const storage =
    options.storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  const now = options.now ?? (() => Date.now());
  const randomId =
    options.randomId ??
    (() =>
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${now()}-${Math.random().toString(16).slice(2)}`);
  const baseUrl = options.assetBaseUrl ?? "/";

  const views = new Map<
    string,
    StudyDeskViewSpec & { keydown?: (e: KeyboardEvent, ctx: StudyDeskViewContext) => void }
  >();
  const stageModes = new Map<string, StudyDeskViewSpec>();
  const sessions = new Map<string, WorkspaceRecord>();
  const readJobs = new Map<string, Promise<unknown>>();
  const warnedIcons = new Set<string>();

  const state: {
    root: HTMLDivElement | null;
    active: string;
    key: string;
    controller: AbortController | null;
    generation: number;
    native: Map<HTMLElement, boolean>;
    entryObserver: StudyDeskDomObserver | null;
  } = {
    root: null,
    active: "",
    key: "",
    controller: null,
    generation: 0,
    native: new Map(),
    entryObserver: null,
  };

  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let focusQueue: Promise<void> = Promise.resolve();
  let focusOwned: { owner: string; key: string; id: string } | null = null;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | number,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = String(text);
    }
    return node;
  };

  const button = (label: string, action: (e: MouseEvent) => void, cls = ""): HTMLButtonElement => {
    const node = el("button", cls, label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  };

  const getSessionKey = (): string => {
    if (options.getSessionKey) {
      return options.getSessionKey();
    }
    try {
      const fromUrl = new URL(win.location.href).searchParams.get("session");
      if (fromUrl) {
        return fromUrl;
      }
    } catch {
      // ignore invalid URL in test environments
    }
    return (
      doc.querySelector<HTMLElement>(".sidebar-recent-session--active[data-session-key]")?.dataset
        .sessionKey ?? ""
    );
  };

  const inLearning = (): boolean => {
    const owner = /^agent:([^:]+):/.exec(getSessionKey())?.[1];
    const mode = docEl.dataset.laolaoMode;
    return mode ? mode === "learning" && (!owner || owner === "learning") : owner === "learning";
  };

  const workspace = (): WorkspaceRecord => {
    let w = sessions.get(state.key);
    if (!w) {
      let saved: { panes?: Array<Record<string, unknown>> } | null;
      try {
        saved = JSON.parse(storage?.getItem(`pinkie-desk-pages:${state.key}`) ?? "null") as {
          panes?: Array<Record<string, unknown>>;
        } | null;
      } catch {
        saved = null;
      }
      const all = Array.isArray(saved?.panes)
        ? saved.panes.filter((c) => c && typeof c === "object")
        : [];
      const page = all
        .filter((c) => c.view !== "deskchat")
        .toSorted((a, b) => (Number(b.z) || 0) - (Number(a.z) || 0))[0] ?? { view: "today" };
      const configs = [
        page,
        ...(all.some((c) => c.view === "deskchat") ? [{ view: "deskchat" }] : []),
      ];
      const panes: StudyDeskPaneRecord[] = configs.map((config, i) => {
        const rawView = typeof config.view === "string" && config.view ? config.view : "today";
        const normalizedView = rawView === "chat" ? "today" : rawView;
        return {
          id: `page-${i}`,
          view: normalizedView,
          state: {
            view: rawView,
            deskView: rawView,
            notesRoute: config.notesRoute as Record<string, unknown> | undefined,
            vocabRoute: config.vocabRoute as Record<string, unknown> | undefined,
            rewardSummary: config.rewardSummary as Record<string, unknown> | undefined,
          },
          z: i + 1,
          host: null,
        };
      });
      w = { panes, focus: 0, chat: true, chatFocus: false, tiled: true, zTop: panes.length };
      tileWorkspacePanes(w);
      sessions.set(state.key, w);
    }
    return w;
  };

  const mainPage = (w: WorkspaceRecord): StudyDeskPaneRecord | undefined =>
    w.panes.find((p) => p.view !== "deskchat");
  const focusedPane = (): StudyDeskPaneRecord => {
    const w = workspace();
    return w.panes[w.focus] ?? w.panes[0];
  };
  const current = () => focusedPane().state;
  const chatCard = (): StudyDeskPaneRecord | undefined =>
    workspace().panes.find((p) => p.view === "deskchat");
  const isFocused = (pane: StudyDeskPaneRecord): boolean =>
    Boolean(state.root) &&
    !workspace().chat &&
    !workspace().chatFocus &&
    focusedPane() === pane &&
    !doc.hidden;

  const conversationKey = (): string => {
    const storageKey = `pinkie-desk-conversation:${state.key}`;
    const w = workspace();
    if (w.conversation) {
      return w.conversation;
    }
    try {
      const saved = storage?.getItem(storageKey);
      if (saved && /^agent:learning:desk-chat:[a-f0-9-]+$/.test(saved)) {
        w.conversation = saved;
      }
    } catch {
      // ignore storage errors
    }
    w.conversation ||= `agent:learning:desk-chat:${randomId()}`;
    try {
      storage?.setItem(storageKey, w.conversation);
    } catch {
      // ignore storage errors
    }
    return w.conversation;
  };

  const saveWorkspace = (): void => {
    try {
      const w = workspace();
      storage?.setItem(
        `pinkie-desk-pages:${state.key}`,
        JSON.stringify({
          focus: w.focus,
          panes: w.panes.map((p) => ({
            view: p.view,
            notesRoute: p.state.notesRoute,
            vocabRoute: p.state.vocabRoute,
            rewardSummary: p.view === "reward" ? p.state.rewardSummary : undefined,
            z: p.z,
          })),
        }),
      );
    } catch {
      // ignore quota/private mode errors
    }
  };

  const request: StudyDeskRequestFn = <T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 20_000,
  ): Promise<T> => {
    const payload = {
      sessionKey: state.root && !workspace().chat ? conversationKey() : getSessionKey(),
      ...params,
    };
    const dedupeKey =
      method === "pinkie.learning.desk.today" ? `${method}:${String(payload.sessionKey)}` : null;
    if (dedupeKey && readJobs.has(dedupeKey)) {
      return readJobs.get(dedupeKey) as Promise<T>;
    }
    const job = (async (): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        try {
          if (!options.gwRequest) {
            throw new Error("学习台正在连接，请稍后再试");
          }
          const result = await options.gwRequest<T>(method, payload, timeoutMs);
          if (DESK_MUTATING_METHOD.test(method)) {
            win.dispatchEvent(
              new CustomEvent("pinkie:desk-changed", {
                detail: { sessionKey: payload.sessionKey },
              }),
            );
          }
          return result;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          if (attempt >= 4 || !CONNECTING_PATTERN.test(msg)) {
            throw error;
          }
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 400 * (attempt + 1));
          });
        }
      }
    })();
    if (dedupeKey) {
      readJobs.set(dedupeKey, job);
      void job
        .finally(() => {
          if (readJobs.get(dedupeKey) === job) {
            readJobs.delete(dedupeKey);
          }
        })
        .catch(() => {});
    }
    return job;
  };

  const tokens = {
    get: (name: string): string =>
      state.root
        ? win
            .getComputedStyle(state.root)
            .getPropertyValue(name.startsWith("--") ? name : `--${name}`)
            .trim()
        : "",
  };

  const motion: StudyDeskMotionApi = options.motion ?? {
    get reduced(): boolean {
      return Boolean(
        typeof win.matchMedia === "function" &&
        win.matchMedia("(prefers-reduced-motion: reduce)").matches,
      );
    },
  };

  const icon = (
    name: string,
    cfg: { size?: string; label?: string; value?: number } = {},
  ): HTMLSpanElement => {
    const size = cfg.size ?? "md";
    const holder = el("span", `desk-icon desk-icon--${size}`);
    const [px, stroke] = ICON_SIZES[size] ?? ICON_SIZES.md;
    holder.style.width = holder.style.height = `${px}px`;
    if (cfg.label) {
      holder.setAttribute("role", "img");
      holder.setAttribute("aria-label", cfg.label);
    } else {
      holder.setAttribute("aria-hidden", "true");
    }
    const open = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">`;
    const set: Record<string, string> = { ...NOTE_ICONS, ...options.extraIcons };
    const mapped = ICON_ALIAS[name] ?? name;
    let body: string | null = null;
    if (name === "pinkie:brand" && set.star) {
      body = set.star.replace("<path ", '<path fill="currentColor" ');
    } else if (name === "pinkie:progress") {
      const c = 2 * Math.PI * 9;
      const done = Math.max(0, Math.min(1, Number(cfg.value) || 0));
      body = `<circle cx="12" cy="12" r="9" stroke="var(--hair-2)"/><circle cx="12" cy="12" r="9" transform="rotate(-90 12 12)" stroke-dasharray="${(c * done).toFixed(2)} ${c.toFixed(2)}" style="transition:stroke-dasharray .2s"/>`;
    } else if (set[mapped]) {
      body = set[mapped];
    }
    if (!body) {
      warnedIcons.add(name);
      return holder;
    }
    holder.innerHTML = `${open}${body}</svg>`;
    return holder;
  };

  const sticker = (name: string): string => `${baseUrl}study-desk/stickers/${name}.webp`;

  const handIcon = (name: string): HTMLElement => {
    if (!HAND_ICONS[name]) {
      return icon(name);
    }
    const holder = el("span", "desk-icon pk-hand-icon");
    holder.setAttribute("aria-hidden", "true");
    holder.innerHTML = `<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${HAND_ICONS[name]}</svg>`;
    return holder;
  };

  const notice = (text: string, ms = 3600): void => {
    if (!state.root) {
      return;
    }
    const node = state.root.querySelector<HTMLElement>(".desk-status");
    if (!node) {
      return;
    }
    node.textContent = text || "";
    node.classList.toggle("show", Boolean(text));
    if (noticeTimer !== undefined) {
      clearTimeout(noticeTimer);
    }
    if (text) {
      noticeTimer = setTimeout(() => node.classList.remove("show"), ms);
    }
  };

  function syncFocusClock(): void {
    focusQueue = focusQueue
      .then(async () => {
        const pane = state.root ? focusedPane() : null;
        const wanted = Boolean(
          pane && isFocused(pane) && pane.view === "stage" && !pane.state.stage?.summary,
        );
        const owner = wanted && pane ? `${state.key}/${pane.id}` : "";
        if (focusOwned && focusOwned.owner !== owner) {
          const prev = focusOwned;
          focusOwned = null;
          await request("pinkie.learning.focus.stop", { sessionKey: prev.key, id: prev.id });
        }
        if (!wanted || focusOwned || !pane) {
          return;
        }
        const key = state.key;
        const chapter = pane.state.stage?.set.questions[pane.state.stage.index]?.k ?? "";
        const subjects = pane.state.today?.mastery?.subjects as
          | Array<{ id: string; chapters: Array<{ k: string }> }>
          | undefined;
        const subject = resolveSubjectIdForChapter(chapter, subjects);
        const existing = await request<{ active?: boolean }>("pinkie.learning.focus.status", {
          sessionKey: key,
        });
        if (!existing.active && state.key === key && isFocused(pane)) {
          const goals = (pane.state.today as { goals?: { minutes?: number } } | undefined)?.goals;
          const result = await request<{ focus?: { id?: string } }>("pinkie.learning.focus.start", {
            sessionKey: key,
            minutes: goals?.minutes ?? 30,
            ...(chapter ? { chapter } : {}),
            ...(subject ? { subject } : {}),
          });
          if (result.focus?.id) {
            focusOwned = { owner, key, id: result.focus.id };
          }
        }
      })
      .catch((error: unknown) => {
        if (state.root) {
          notice(`专注记录：${error instanceof Error ? error.message : String(error)}`);
        }
      });
  }

  async function deskRequest<T = Record<string, unknown>>(
    pane: StudyDeskPaneRecord,
    suffix: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    const method = `pinkie.learning.desk.${suffix}`;
    try {
      const result = await request<T>(method, params);
      pane.state.demo = false;
      return result;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!UNKNOWN_METHOD_PATTERN.test(msg)) {
        throw error;
      }
      pane.state.demo = true;
      return handleMockDeskRequest(method, params, pane.state, now()) as T;
    }
  }

  async function askBiqi(message: string): Promise<void> {
    const trimmed = message.trim();
    if (!trimmed) {
      return;
    }
    if (options.onSendDeskChat) {
      await options.onSendDeskChat(trimmed);
      return;
    }
    await request(
      "chat.send",
      {
        sessionKey: conversationKey(),
        message: trimmed,
        idempotencyKey: randomId(),
      },
      30_000,
    );
    options.onOpenSplit?.();
  }

  function pauseStage(pane: StudyDeskPaneRecord): void {
    if (pane.timer !== undefined) {
      clearInterval(pane.timer);
      pane.timer = undefined;
    }
    const stage = pane.state.stage;
    if (stage?.activeAt) {
      stage.elapsed += performance.now() - stage.activeAt;
      stage.activeAt = 0;
    }
  }

  /** Legacy laolao-study-desk.js builtin stage resume(): restart the clock when the stage regains focus. */
  function resumeStage(pane: StudyDeskPaneRecord): void {
    if (pane.view !== "stage" || !isFocused(pane)) {
      return;
    }
    const stage = pane.state.stage;
    if (stage && !stage.summary && !stage.activeAt) {
      stage.activeAt = performance.now();
    }
    if (pane.timer !== undefined) {
      clearInterval(pane.timer);
      pane.timer = undefined;
    }
    if (pane.updateClock) {
      pane.updateClock();
      pane.timer = setInterval(pane.updateClock, 1000);
    }
  }

  async function startSetForPane(
    pane: StudyDeskPaneRecord,
    params: Record<string, unknown> = {},
    source?: HTMLButtonElement,
  ): Promise<void> {
    if (pane.state.loadingSet) {
      return;
    }
    const key = state.key;
    const generation = state.generation;
    pane.state.loadingSet = true;
    if (source) {
      source.disabled = true;
    }
    try {
      const set = await deskRequest<{
        setId: string;
        title: string;
        questions?: StudyDeskStageQuestion[];
      }>(pane, "set", { size: 6, mode: "practice", ...params });
      if (!state.root || key !== state.key || generation !== state.generation) {
        return;
      }
      if (!set.questions?.length) {
        throw new Error("这组暂时没有可用题目，换个考点试试");
      }
      pane.state.stageMode = "practice";
      pane.state.stage = {
        set: { setId: set.setId, title: set.title, questions: set.questions },
        index: 0,
        selected: [],
        confidence: null,
        hintUsed: false,
        results: [],
        elapsed: 0,
        activeAt: 0,
        questionAt: now(),
        streak: 0,
        mode: "practice",
      };
      goPane(pane, "stage");
    } catch (error) {
      if (key === state.key) {
        notice(error instanceof Error ? error.message : String(error));
      }
    } finally {
      pane.state.loadingSet = false;
      if (source) {
        source.disabled = false;
      }
    }
  }

  async function switchStageModeForPane(pane: StudyDeskPaneRecord, mode: string): Promise<void> {
    const heavyBuiltin = ["mock", "experiment"].includes(mode);
    if ((!heavyBuiltin || isHeavyStageMode(mode)) && !allowHeavy(pane, mode)) {
      return;
    }
    pane.state.stageMode = mode;
    if (mode === "practice" && !pane.state.stage) {
      await startSetForPane(pane);
      return;
    }
    goPane(pane, "stage");
  }

  function buildViewContext(pane: StudyDeskPaneRecord): StudyDeskViewContext {
    return {
      request,
      sessionKey: conversationKey,
      go: (id, opts) => goPane(pane, id, opts),
      pane: { state: pane.state, builtin: { mountToday: (host) => mountTodayView(pane, host) } },
      motion,
      icon,
      sticker,
      deskKit: options.deskKit?.() ?? undefined,
      local: () => pane.state,
      startSet: (opts) => startSetForPane(pane, opts),
    };
  }

  function mountTodayView(pane: StudyDeskPaneRecord, host: HTMLElement): void {
    host.classList.add("home");
    host.setAttribute("aria-busy", "true");
    const loading = el("p", "desk-loading", "正在打开今日学习…");
    host.append(loading);
    void deskRequest<Record<string, unknown>>(pane, "today")
      .then((data) => {
        if (!host.isConnected) {
          return;
        }
        pane.state.today = data as StudyDeskLocalSnapshot["today"];
        host.replaceChildren();
        host.setAttribute("aria-busy", "false");
        const focus =
          (data.focus as
            | {
                kind?: string;
                title?: string;
                subtitle?: string;
                payload?: Record<string, unknown>;
              }
            | undefined) ?? {};
        const title = focus.title || "今日练习";
        const left = el("div", "h-left");
        const right = el("div", "h-right");
        // Page header: the date sits in .desk-date-row, where the handbook adds 本月 → / 剪报本.
        const rawDate = String(data.date ?? "");
        const date = new Date(`${rawDate}T12:00:00+08:00`);
        const dateLabel = Number.isFinite(date.getTime())
          ? `${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日 · 星期${"日一二三四五六"[date.getUTCDay()]}`
          : rawDate;
        const dateRow = el("div", "desk-date-row");
        dateRow.append(el("div", "date", dateLabel));
        const almanac = data.almanac as
          | {
              hour?: number;
              protagonist?: { greeting?: string; late?: boolean; quiet?: boolean };
              notes?: string[];
              period?: { label?: string };
            }
          | undefined;
        const hero = almanac?.protagonist;
        const hour =
          almanac?.hour ??
          Number(
            new Intl.DateTimeFormat("en-GB", {
              timeZone: "Asia/Shanghai",
              hour: "numeric",
              hourCycle: "h23",
            }).format(new Date()),
          );
        const night = hour >= 18 || hour < 5;
        const period = night ? "晚上" : hour < 12 ? "早上" : "下午";
        const greeting = hero?.greeting?.replace(/，先生$/, "") || period + "好";
        const heading = el("h2", "greet", greeting + "。");
        heading.append(
          el(
            "span",
            "greet-sub",
            hero?.late
              ? "剩下的明天再做，早点睡。"
              : hero?.quiet
                ? "今晚只做这一件。"
                : night
                  ? "今晚只做一件事就好。"
                  : "今天只做一件事就好。",
          ),
        );
        dateRow.firstElementChild?.append(" · " + (almanac?.period?.label || period));
        if (almanac?.notes?.length) {
          dateRow.firstElementChild?.append(el("span", "pk-alm", almanac.notes.join(" · ")));
        }
        host.append(el("span", "pk-stamp pk-mstamp", `第 ${data.studyDay || 1} 天`));
        const lesson = options.lessonFor?.(buildViewContext(pane));
        if (lesson) {
          void lesson
            .mountStatus(dateRow, data.materials as MaterialsStatus | undefined)
            .catch((error) => {
              if (host.isConnected) {
                notice(String(error));
              }
            });
        }
        const kind = focus.kind ?? "set";
        const startBtn = button(
          "",
          () => {
            if (focus.payload?.practiceInChat) {
              startBtn.disabled = true;
              void askBiqi(`请围绕「${title}」出一道理解练习题，一次只出一题。`)
                .catch((error) => notice(error.message))
                .finally(() => {
                  startBtn.disabled = false;
                });
            } else if (lesson && (kind === "lesson" || kind === "learn")) {
              void lesson
                .openFocus({ kind, payload: focus.payload })
                .catch((error) => notice(error.message));
            } else {
              void startSetForPane(pane, focus.payload, startBtn);
            }
          },
          "task",
        );
        if (focus.title) {
          startBtn.append(
            el(
              "h3",
              "",
              /^(?:学|继续|继续上课)\s*·/.test(title)
                ? title
                : (kind === "learn" ? "学 · " : kind === "lesson" ? "继续 · " : "") + title,
            ),
          );
        }
        startBtn.dataset.kind = kind;
        startBtn.setAttribute("aria-label", "开始：" + title);
        startBtn.append(
          el("span", "go", kind === "lesson" ? "继续" : kind === "learn" ? "去学" : "开始练习"),
        );
        left.append(
          dateRow,
          heading,
          el("p", "home-subtitle", focus.subtitle || "先从一小组开始。"),
          startBtn,
        );
        const ask = el("form", "ask"),
          input = el("input"),
          send = el("button", "ask-send"),
          errorText = el("p", "ask-error");
        input.placeholder = "问碧琪，或者说「出 3 道 RC 暂态」";
        input.setAttribute("aria-label", "问碧琪");
        send.type = "submit";
        send.disabled = true;
        send.setAttribute("aria-label", "发送");
        send.append(icon("arrow-up", { size: "sm" }));
        errorText.setAttribute("role", "alert");
        errorText.hidden = true;
        ask.append(
          input,
          el("kbd", "", /Mac/.test(win.navigator.platform) ? "⌘K" : "Ctrl K"),
          send,
        );
        input.addEventListener("input", () => {
          errorText.hidden = true;
          send.disabled = input.readOnly || !input.value.trim();
        });
        ask.addEventListener("click", (event) => {
          if (!send.contains(event.target as Node)) {
            input.focus();
          }
        });
        ask.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (input.readOnly || !input.value.trim()) {
            return;
          }
          input.readOnly = send.disabled = errorText.hidden = true;
          ask.classList.add("sending");
          send.replaceChildren(icon("loader-circle", { size: "sm", label: "发送中" }));
          try {
            await askBiqi(input.value);
            input.value = "";
          } catch (error) {
            errorText.textContent =
              "没发出去：" +
              (error instanceof Error ? error.message : "连接断了") +
              "。文字还在，再按一次发送。";
            errorText.hidden = false;
          } finally {
            input.readOnly = false;
            send.disabled = !input.value.trim();
            ask.classList.remove("sending");
            send.replaceChildren(icon("arrow-up", { size: "sm" }));
          }
        });
        left.append(ask, errorText);
        mountTodayProgress(host, right, data as TodayProgress, {
          kit: options.deskKit?.(),
          lesson,
          request,
          refresh: () => renderPane(pane, "today"),
          startSet: (params) => void startSetForPane(pane, params, startBtn),
          icon,
          el,
          button,
        });
        host.append(left, right);
        if (pane.state.focusAsk && isFocused(pane)) {
          pane.state.focusAsk = false;
          input.focus();
        }
        if (pane.state.demo) {
          host.append(el("small", "demo-label", "示意数据"));
        }
        const hb = getHandbook();
        if (hb && host.isConnected) {
          try {
            hb.mountToday(host, data as HandbookTodayData, handbookContext(pane));
          } catch (error) {
            console.warn("[study-desk] handbook", error);
          }
        }
      })
      .catch((error: unknown) => {
        if (!host.isConnected) {
          return;
        }
        loading.textContent = error instanceof Error ? error.message : String(error);
        host.append(button("重试", () => renderPane(pane, "today"), "link"));
        host.setAttribute("aria-busy", "false");
      });
  }

  const BUILTIN_STAGE_MODES: ReadonlyArray<readonly [string, string]> = [
    ["practice", "刷题"],
    ["flashcard", "闪卡"],
    ["experiment", "实验"],
    ["mock", "模拟考"],
  ];

  function stageSeconds(stage: StudyDeskStageState): number {
    const live = stage.activeAt ? performance.now() - stage.activeAt : 0;
    return Math.max(0, Math.floor((stage.elapsed + live) / 1000));
  }

  /** Stage top bar (legacy laolao-study-desk.js stageHeader): back, crumb, progress, clock, modes. */
  function mountStageHeader(
    pane: StudyDeskPaneRecord,
    host: HTMLElement,
    stage?: StudyDeskStageState,
  ): void {
    const backTo = getBackViewOf(pane.state);
    const backLabel = getBackViewName(backTo, Boolean(options.hasGameLayer?.()));
    const top = el("header", "s-top");
    const back = button("", () => goPane(pane, backTo), "back");
    back.setAttribute("aria-label", backLabel);
    back.title = backLabel;
    back.append(icon("arrow-left"));
    const heading = el("div", "s-heading");
    heading.append(el("div", "crumb", `舞台 · ${stage?.set?.title || "学习舞台"}`));
    if (stage?.set && !stage.summary) {
      heading.append(el("h2", "s-number", `第 ${stage.index + 1} 题`));
    }
    top.append(back, heading);
    if (stage?.set) {
      const kit = options.deskKit?.();
      const segs = el("div", "segs");
      stage.set.questions.forEach((_q, i) => {
        const result = stage.results[i];
        const seg = el(
          "i",
          result ? (result.correct ? "ok" : "no") : i === stage.index ? "cur" : "",
        );
        seg.setAttribute(
          "aria-label",
          `第 ${i + 1} 题${result ? (result.correct ? "答对" : "待复测") : ""}`,
        );
        const star = kit?.star?.(result ? (result.correct ? "full" : "half") : "");
        if (star) {
          seg.append(star);
        }
        segs.append(seg);
      });
      top.append(
        segs,
        el(
          "span",
          stage.streak >= 2 ? "streak on" : "streak",
          stage.streak >= 2 ? `连对 ${stage.streak}` : "",
        ),
      );
    }
    const clock = el("span", "clock");
    top.append(clock);
    const update = (): void => {
      const seconds = stage ? stageSeconds(stage) : 0;
      clock.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    };
    update();
    if (stage && !stage.summary) {
      pane.updateClock = update;
      if (isFocused(pane)) {
        if (!stage.activeAt) {
          stage.activeAt = performance.now();
        }
        if (pane.timer !== undefined) {
          clearInterval(pane.timer);
        }
        pane.timer = setInterval(update, 1000);
      }
    } else {
      pane.updateClock = null;
    }
    const active = stage?.mode || pane.state.stageMode || "practice";
    const modes = el("div", "modes");
    const seen = new Set<string>();
    const entries: Array<readonly [string, string]> = [
      ...[...stageModes].map(([id, spec]) => [id, spec.title || id] as const),
      ...BUILTIN_STAGE_MODES,
    ];
    for (const [id, title] of entries) {
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      const b = button(
        title,
        () => void switchStageModeForPane(pane, id),
        active === id ? "on" : "",
      );
      b.dataset.mode = id;
      modes.append(b);
    }
    const menu = button(
      "模式",
      () => {
        top.classList.toggle("s-modes-open");
        menu.setAttribute("aria-expanded", String(top.classList.contains("s-modes-open")));
      },
      "s-mode-toggle",
    );
    menu.setAttribute("aria-expanded", "false");
    top.append(menu, modes);
    host.append(top);
  }

  function mountOtherStage(pane: StudyDeskPaneRecord, host: HTMLElement) {
    function emptyState(title: string, detail: string, actions: HTMLElement[]) {
      const box = el("div", "stage-empty");
      box.append(el("h3", "", title), el("p", "", detail), ...actions);
      return box;
    }
    async function rateCard(rating: string) {
      const local = pane.state,
        flash = local.flash;
      if (!flash || !flash.flipped || flash.pending) {
        return;
      }
      const note = flash.notes[flash.index];
      if (!note) {
        return;
      }
      flash.pending = true;
      try {
        await request(
          note.recallId ? "pinkie.learning.notes.recall.review" : "pinkie.learning.notes.review",
          {
            sessionKey: "agent:learning:notes-library",
            id: note.id,
            recallId: note.recallId,
            rating,
          },
        );
        flash.index++;
        flash.flipped = false;
        flash.pending = false;
        if (pane.state === local && pane.view === "stage" && local.stageMode === "flashcard") {
          renderPane(pane, "stage");
        }
      } catch (error) {
        flash.pending = false;
        notice(error instanceof Error ? error.message : String(error));
      }
    }
    function flipCard() {
      const flash = pane.state.flash;
      if (!flash || flash.pending) {
        return;
      }
      flash.flipped = !flash.flipped;
      renderPane(pane, "stage");
    }
    let inlineRevision = 0;
    async function loadInline(kind: string, visual: Record<string, unknown>) {
      const local = pane.state,
        mode = local.stageMode!,
        key = state.key;
      const slot = host.querySelector<HTMLElement>(".desk-inline-slot");
      if (!slot) {
        return;
      }
      const revision = ++inlineRevision;
      slot.textContent = "正在准备…";
      try {
        const data = await request("pinkie.learning.practice.open", { kind, visual });
        if (
          revision !== inlineRevision ||
          !slot.isConnected ||
          state.key !== key ||
          pane.state.stageMode !== mode
        ) {
          return;
        }
        local.inline ||= {};
        local.inline[mode] = data.inline;
        slot.replaceChildren();
        if (!options.mountInline) {
          throw new Error("互动卡片组件正在连接，请稍后重试");
        }
        options.mountInline(data.inline, slot);
      } catch (error) {
        if (slot.isConnected && revision === inlineRevision) {
          slot.textContent = error instanceof Error ? error.message : String(error);
          slot.append(button("重试", () => void loadInline(kind, visual), "link"));
        }
      }
    }

    const local = pane.state,
      mode = local.stageMode!;
    mountStageHeader(pane, host);
    const body = el("div", "other-stage");
    host.append(body);
    if (mode === "flashcard") {
      const render = () => {
        if (!host.isConnected) {
          return;
        }
        const flash = local.flash,
          note = flash?.notes[flash.index] as Record<string, string> | undefined;
        body.replaceChildren();
        if (!flash || !note) {
          body.append(
            emptyState(
              flash?.notes.length ? "这一轮复习完成。" : "今天没有到期闪卡。",
              flash?.notes.length ? "这些卡片会按记忆曲线再回来。" : "到期的卡片会自动出现在这里。",
              [button("回到今日", () => goPane(pane, "today"), "link")],
            ),
          );
          return;
        }
        body.append(el("div", "q-meta", `闪卡 ${flash.index + 1} / ${flash.notes.length}`));
        const card = button("", flipCard, "flashcard" + (flash.flipped ? " flipped" : ""));
        card.setAttribute("aria-label", flash.flipped ? "查看闪卡正面" : "翻开闪卡");
        if (flash.flipped) {
          card.append(
            el("p", "", note.recallAnswer || note.meaning || note.content || ""),
            el("small", "", note.example || note.note || ""),
          );
        } else {
          card.append(
            el(
              "h2",
              "",
              note.recallQuestion ||
                (note.cue && /[?？]|什么|怎么|如何|哪/.test(note.cue)
                  ? note.cue
                  : "请回忆这条笔记的关键知识点。"),
            ),
            el("p", "", "先在心里回忆，再按空格翻面。"),
          );
        }
        body.append(card);
        if (flash.flipped) {
          body.append(el("p", "hint", "对照原笔记自评"));
          const grades = el("div", "flash-grades");
          for (const [i, [rating, label]] of [
            ["forgot", "忘了"],
            ["fuzzy", "模糊"],
            ["remembered", "记得"],
          ].entries()) {
            const b = button(`${i + 1} · ${label}`, () => void rateCard(rating), "confirm");
            b.disabled = Boolean(flash.pending);
            grades.append(b);
          }
          body.append(grades);
        }
      };
      if (local.flash) {
        render();
        return;
      }
      body.textContent = "正在读取闪卡…";
      request<{ notes?: Record<string, string>[] }>("pinkie.learning.notes.recall.queue", {
        sessionKey: "agent:learning:notes-library",
        limit: 10,
      })
        .then((data) => {
          if (!body.isConnected) {
            return;
          }
          local.flash = { notes: data.notes || [], index: 0, flipped: false };
          render();
        })
        .catch((error) => {
          if (body.isConnected) {
            body.textContent = error.message;
            body.append(button("重试", () => renderPane(pane, "stage"), "link"));
          }
        });
      return;
    }
    const tabs = el("div", "inline-tabs");
    if (mode === "experiment") {
      for (const [label, kind, visual] of [
        ["RC 暂态", "concept_lab", { concept: "rc_transient" }],
        ["指针内存", "memory_lab", {}],
        ["C 语言", "c_program", {}],
        ["电路", "circuit_lab", {}],
        ["网络", "network_lab", {}],
        ["数学", "math_check", {}],
      ] as const) {
        tabs.append(button(label, () => void loadInline(kind, visual), "link"));
      }
    } else {
      for (const [paper, label] of [
        ["pro", "专业综合"],
        ["c", "C 语言"],
        ["ee", "电工电子"],
        ["net", "网络"],
        ["math", "高数"],
        ["en", "英语"],
      ]) {
        tabs.append(button(label, () => void loadInline("mock_exam", { bank: { paper } }), "link"));
      }
    }
    const slot = el("div", "desk-inline-slot");
    body.append(tabs, slot);
    if (local.inline?.[mode] && options.mountInline) {
      options.mountInline(local.inline[mode], slot);
    } else {
      void loadInline(
        mode === "mock" ? "mock_exam" : "concept_lab",
        mode === "mock" ? { bank: { paper: "pro" } } : { concept: "rc_transient" },
      );
    }
  }
  function mountStageView(pane: StudyDeskPaneRecord, host: HTMLElement): void {
    host.classList.add("stage");
    const customMode = pane.state.stageMode ? stageModes.get(pane.state.stageMode) : undefined;
    if (customMode) {
      mountStageHeader(pane, host);
      customMode.mount(host, buildViewContext(pane));
      return;
    }
    if (["flashcard", "experiment", "mock"].includes(pane.state.stageMode ?? "")) {
      return mountOtherStage(pane, host);
    }
    const stage = pane.state.stage;
    if (!stage) {
      mountStageHeader(pane, host);
      const startBtn = button("开始练习", () => void startSetForPane(pane), "confirm");
      const empty = el("div", "stage-empty", "先从一小组开始。");
      empty.append(startBtn);
      host.append(empty);
      return;
    }
    mountStageHeader(pane, host, stage);
    const q = stage.set.questions[stage.index];
    if (!q || stage.summary) {
      const correctCount = stage.results.filter((r) => r?.correct).length;
      host.append(
        el("h3", "summary on", `这一组，答对 ${correctCount} 题。`),
        button(
          getBackViewName(getBackViewOf(pane.state), Boolean(options.hasGameLayer?.())),
          () => goPane(pane, getBackViewOf(pane.state)),
          "link",
        ),
      );
      return;
    }
    const { stem, code, judge, part } = parseQuestionStemParts(q);
    const questionColumn = el("div", "qcol");
    const side = el("aside", "side");
    const figure = el("div", "fig");
    const buddy = el("img", "pk-sticker");
    buddy.alt = "碧琪";
    buddy.src = sticker("stage-thinking");
    figure.append(buddy);
    const note = el("div", "say");
    function speak(...lines: string[]) {
      note.replaceChildren(el("div", "who", "碧琪写在页边"));
      lines.forEach((line, index) => {
        const paragraph = el("p");
        const span = el("span", "ln", line);
        span.style.animationDelay = index * 90 + "ms";
        paragraph.append(span);
        note.append(paragraph);
      });
    }
    speak(`这组有 ${stage.set.questions.length} 道题。`, "先把已知条件写在草稿上～");
    const more = el("div", "more");
    for (const label of ["换个说法讲", "画执行过程"]) {
      more.append(
        button(label, () => {
          const result = stage.results[stage.index];
          const choices = (q.o ?? [])
            .map(
              (o, i) =>
                `${q.optionIds?.[i] ?? resolveOptionId(o, i)}. ${typeof o === "object" ? (o.label ?? o.text) : o}`,
            )
            .join("\n");
          const status = result
            ? `我选了：${stage.selected.join("、") || stage.blank || ""}\n核对结果：${result.correct ? "答对" : "待复测"}\n解析：${result.explanation || ""}`
            : "我还没提交答案，请先引导，不要直接给答案。";
          void askBiqi(
            `${label}。请结合这道题讲给我听。\n\n正在学习：${stage.set.title}\n题目：${q.q}\n${choices}\n${status}\n\n我可以点左侧「学习台」回到原题。`,
          ).catch((error) => notice(error.message));
        }),
      );
    }
    side.append(figure, note, more);
    host.append(questionColumn, side);
    const text = el("div", "q-text");
    stem.split("\n").forEach((line, index) => {
      if (index) {
        text.append(el("br"));
      }
      text.append(line);
    });
    questionColumn.append(
      el(
        "div",
        "q-meta",
        `第 ${stage.index + 1} 题 · ${judge ? "判断" : q.kind === "blank" ? "填空" : q.kind === "multi" ? "多选" : "单选"} · ${STUDY_DESK_CHAPTERS.get(q.k) ?? q.k}`,
      ),
      text,
    );
    if (code) {
      questionColumn.append(el("pre", "q-code", code));
    }
    const blank = el("input", "blank-answer");
    if (q.kind === "blank") {
      if (part) {
        questionColumn.append(el("div", "q-part", /^[①-⑳]$/.test(part) ? `填第 ${part} 空` : part));
      }
      blank.setAttribute("aria-label", "你的答案");
      blank.value = stage.blank ?? "";
      blank.addEventListener("input", () => {
        stage.blank = blank.value;
      });
      blank.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.repeat && !event.isComposing) {
          event.preventDefault();
          if (!stage.results[stage.index]) {
            submitBtn.click();
          }
        }
      });
    }
    const opts = el("ol", "opts");
    (q.o ?? []).forEach((opt, i) => {
      const optId = q.optionIds?.[i] ?? resolveOptionId(opt, i);
      const label = typeof opt === "object" ? (opt.label ?? opt.text ?? "") : opt;
      const btn = button(
        `${i + 1}. ${label}`,
        () => {
          if (stage.pending || stage.results[stage.index]) {
            return;
          }
          stage.selected =
            q.kind !== "multi"
              ? [optId]
              : stage.selected.includes(optId)
                ? stage.selected.filter((id) => id !== optId)
                : [...stage.selected, optId];
          opts.querySelectorAll("button").forEach((n) => {
            n.classList.toggle("sel", stage.selected.includes(n.dataset.option ?? ""));
          });
        },
        `opt${stage.selected.includes(optId) ? " sel" : ""}`,
      );
      btn.dataset.option = optId;
      const li = el("li");
      li.append(btn);
      opts.append(li);
    });
    const confidence = el("div", "conf");
    for (const [value, label] of [
      [40, "没把握"],
      [70, "有点把握"],
      [95, "很确定"],
    ] as const) {
      const control = button(label, () => {
        if (stage.pending || stage.results[stage.index]) {
          return;
        }
        stage.confidence = value;
        for (const item of confidence.querySelectorAll("button")) {
          item.setAttribute("aria-pressed", String(item === control));
        }
      });
      control.setAttribute("aria-pressed", String(stage.confidence === value));
      confidence.append(control);
    }
    const feedbackEl = el("div", "say");
    feedbackEl.setAttribute("role", "status");
    const submitBtn = button(
      "提交",
      () => {
        if (stage.pending) {
          return;
        }
        if (stage.results[stage.index]) {
          if (stage.index + 1 >= stage.set.questions.length) {
            stage.summary = true;
          } else {
            stage.index++;
            stage.selected = [];
            stage.blank = "";
            stage.confidence = null;
            stage.hintUsed = false;
            stage.questionAt = now();
          }
          renderPane(pane, "stage");
          return;
        }
        if (q.kind === "blank" ? !blank.value.trim() : !stage.selected.length) {
          feedbackEl.textContent = "先写下你的答案";
          return;
        }
        stage.pending = true;
        submitBtn.disabled = blank.disabled = true;
        submitBtn.textContent = "正在核对…";
        opts.querySelectorAll("button").forEach((option) => {
          option.disabled = true;
        });
        void deskRequest<StudyDeskStageAnswerResult>(pane, "answer", {
          setId: stage.set.setId,
          questionId: q.id,
          answer:
            q.kind === "blank"
              ? blank.value.trim()
              : q.kind === "multi"
                ? [...stage.selected].toSorted()
                : stage.selected[0],
          ms: Math.max(0, now() - stage.questionAt),
          confidence: stage.confidence,
          hintUsed: stage.hintUsed,
        })
          .then((result) => {
            stage.results[stage.index] = result;
            stage.streak = result.correct ? stage.streak + 1 : 0;
            stage.pending = false;
            // Legacy laolao-study-desk.js:661-662: refresh the top bar's progress cell and streak in place.
            const seg = host.querySelectorAll<HTMLElement>(".s-top .segs i")[stage.index];
            if (seg) {
              seg.className = result.correct ? "ok" : "no";
              const star = options.deskKit?.()?.star?.(result.correct ? "full" : "half");
              seg.replaceChildren(...(star ? [star] : []));
              seg.setAttribute(
                "aria-label",
                `第 ${stage.index + 1} 题${result.correct ? "答对" : "待复测"}`,
              );
            }
            const streakEl = host.querySelector<HTMLElement>(".s-top .streak");
            if (streakEl) {
              streakEl.classList.toggle("on", stage.streak >= 2);
              streakEl.textContent = stage.streak >= 2 ? `连对 ${stage.streak}` : "";
            }
            if (pane.state.stage === stage && pane.view === "stage") {
              if (host.isConnected) {
                paint(result);
              } else {
                renderPane(pane, "stage");
              }
            }
          })
          .catch((error: unknown) => {
            stage.pending = false;
            opts.querySelectorAll("button").forEach((option) => {
              option.disabled = false;
            });
            submitBtn.disabled = blank.disabled = false;
            submitBtn.textContent = "提交";
            feedbackEl.textContent = error instanceof Error ? error.message : String(error);
          });
      },
      "confirm confirm-answer",
    );
    const hintBtn = button(
      "提示 H",
      () => {
        stage.hintUsed = true;
        speak(STUDY_DESK_HINT_TEXT, "已记录使用提示，这次答对后先不算独立掌握。");
      },
      "link",
    );
    function paint(result: StudyDeskStageAnswerResult) {
      submitBtn.disabled = false;
      blank.disabled = true;
      hintBtn.disabled = true;
      submitBtn.textContent =
        stage!.index + 1 >= stage!.set.questions.length ? "看看这一组" : "下一题";
      buddy.src = sticker(result.correct ? "correct" : "wrong-eraser");
      speak(formatQuestionFeedback(stage!, result, q));
      feedbackEl.textContent = "";
      const expected = normalizeAnswerIds(result.answer);
      opts.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
        const id = b.dataset.option ?? "";
        b.disabled = true;
        b.classList.add("answered");
        if (expected.includes(id)) {
          b.classList.add(result.correct ? "ok" : "rev");
        } else if (stage!.selected.includes(id)) {
          b.classList.add("no");
        }
      });
    }
    submitBtn.addEventListener("keydown", (event) => {
      if (event.repeat && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
      }
    });
    questionColumn.append(
      q.kind === "blank" ? blank : opts,
      confidence,
      submitBtn,
      hintBtn,
      feedbackEl,
    );
    const prior = stage.results[stage.index];
    if (prior) {
      paint(prior);
    } else if (stage.pending) {
      submitBtn.disabled = blank.disabled = true;
    }
  }

  /** Built-in mock / experiment only take the heavy slot once a stage mode actually mounts them. */
  function isHeavyStageMode(mode: string | undefined): boolean {
    return Boolean(
      mode &&
      ["mock", "experiment"].includes(mode) &&
      (stageModes.has(mode) || options.mountInline),
    );
  }

  function isHeavy(pane: StudyDeskPaneRecord, mode = pane.state.stageMode): boolean {
    return Boolean(
      pane.view === "library" || (pane.view === "stage" && isHeavyStageMode(mode)) || pane.heavy,
    );
  }

  function allowHeavy(pane: StudyDeskPaneRecord, mode: string): boolean {
    if (!["mock", "experiment", "library", "pdf"].includes(mode)) {
      return true;
    }
    if (workspace().panes.some((p) => p !== pane && isHeavy(p))) {
      notice("先合上另一页的书架、模拟考或实验，再打开这一页。");
      return false;
    }
    return true;
  }

  function unmountPane(pane: StudyDeskPaneRecord): void {
    pauseStage(pane);
    pane.runtime?.unmount?.();
    pane.runtime = null;
    pane.viewSpec = null;
    pane.modeRuntime?.unmount?.();
    pane.modeRuntime = null;
    pane.modeName = "";
    pane.updateClock = null;
  }

  function loadPaper(root: HTMLElement, file: string, property: string, theme?: string) {
    const image = doc.createElement("img");
    image.addEventListener(
      "load",
      () => {
        if (root !== state.root || (theme && root.dataset.theme !== theme)) {
          return;
        }
        root.style.setProperty(property, `url("${image.src}")`);
        if (theme) {
          root.dataset.backplate = "true";
        }
      },
      { once: true },
    );
    image.src = baseUrl + "study-desk/" + file;
  }
  function syncTheme(): void {
    if (!state.root) {
      return;
    }
    const night = docEl.hasAttribute("data-pinkie-night") || docEl.dataset.themeMode === "dark";
    const root = state.root;
    const theme = night ? "night" : "day";
    if (root.dataset.theme !== theme || root.dataset.backplate === undefined) {
      root.dataset.theme = theme;
      root.dataset.backplate = "false";
      root.style.removeProperty("--desk-backplate");
      loadPaper(root, "backplate-" + theme + ".webp", "--desk-backplate", theme);
    }
    const toggleBtn = state.root.querySelector<HTMLButtonElement>("[data-theme-toggle]");
    if (toggleBtn) {
      toggleBtn.replaceChildren(
        handIcon(night ? "sun" : "moon"),
        el("span", "nav-tip", night ? "切到日间" : "切到夜间"),
      );
      toggleBtn.setAttribute("aria-pressed", String(night));
    }
  }

  function toggleTheme(): void {
    const night = state.root?.dataset.theme !== "night";
    docEl.dataset.themeMode = night ? "dark" : "light";
    docEl.toggleAttribute("data-pinkie-night", night);
    options.onApplyNightTheme?.();
    syncTheme();
  }

  function setNativeChat(show: boolean): void {
    for (const node of doc.querySelectorAll<HTMLElement>(".shell, openclaw-app-shell")) {
      if (state.root && node.contains(state.root)) {
        continue;
      }
      if (!state.native.has(node)) {
        state.native.set(node, node.inert);
      }
      node.inert = state.native.get(node) ?? false;
    }
    docEl.dataset.pinkieStudyDesk = show ? "chat" : "desk";
    if (state.root) {
      state.root.dataset.view = show ? "chat" : current().view;
    }
    syncEntry(show);
  }

  const deskPreview = (): boolean => docEl.hasAttribute("data-pinkie-desk-preview");

  function notifyToast(message: string): void {
    if (options.onToast) {
      options.onToast(message);
      return;
    }
    const legacyToast = Reflect.get(win, "__laolaoToast");
    if (typeof legacyToast === "function") {
      (legacyToast as (text: string) => void)(message);
      return;
    }
    if (typeof CustomEvent !== "undefined") {
      win.dispatchEvent?.(new CustomEvent("laolao:toast", { detail: { message } }));
    }
  }

  function blockDeskEntry(): boolean {
    if (deskPreview()) {
      return false;
    }
    notifyToast(DESK_BLOCKED_TOAST);
    return true;
  }

  const createDomObserver = (callback: () => void): StudyDeskDomObserver | null | undefined => {
    if (options.createDomObserver) {
      return options.createDomObserver(callback);
    }
    const registry = (
      win as unknown as {
        Pinkie?: { domWatch?: { createObserver?: (fn: () => void) => StudyDeskDomObserver } };
      }
    ).Pinkie;
    return registry?.domWatch?.createObserver?.(callback);
  };

  // 展开时只放一个学习台入口，收起时挪到面包屑；没有宿主时保留细导航。
  const entryHost = (): Element | null =>
    doc.querySelector("aside.sidebar:not(.sidebar--collapsed) .sidebar-nav .nav-section__items") ||
    doc.querySelector(".dashboard-header__breadcrumb");

  function syncEntry(show: boolean): void {
    let entry = doc.querySelector<HTMLButtonElement>(".pinkie-desk-entry");
    if (!show) {
      entry?.remove();
      state.entryObserver?.disconnect();
      state.entryObserver = null;
      docEl.removeAttribute("data-pinkie-desk-entry");
      return;
    }
    const host = entryHost();
    if (entry && entry.parentElement !== host) {
      entry.remove();
      entry = null;
    }
    if (host && !entry) {
      const inSidebar = host.classList.contains("nav-section__items");
      entry = el(
        "button",
        inSidebar ? "nav-item pinkie-desk-entry" : "pinkie-desk-entry pinkie-desk-entry--crumb",
      );
      entry.type = "button";
      entry.title = deskPreview() ? "回到学习台" : "学习台（开发中）";
      const mark = icon("star", { size: "sm" });
      mark.className = inSidebar ? "nav-item__icon" : "pinkie-desk-entry__icon";
      mark.setAttribute("aria-hidden", "true");
      entry.append(mark, el("span", inSidebar ? "nav-item__text" : "", "学习台"));
      entry.addEventListener("click", (event) => {
        event.preventDefault();
        go(current().deskView || "today");
      });
      if (inSidebar) {
        host.prepend(entry);
      } else {
        host.append(entry);
      }
    } else if (entry) {
      entry.title = deskPreview() ? "回到学习台" : "学习台（开发中）";
    }
    docEl.toggleAttribute("data-pinkie-desk-entry", Boolean(host));
    if (!state.entryObserver && doc.body) {
      // 原生页面由 Lit 重绘，侧栏也会收起或展开；入口被冲掉或位置不对时补回。
      const observer = createDomObserver(() => {
        if (docEl.dataset.pinkieStudyDesk !== "chat") {
          return;
        }
        const found = doc.querySelector(".pinkie-desk-entry");
        if (!found || found.parentElement !== entryHost()) {
          syncEntry(true);
        }
      });
      if (observer) {
        state.entryObserver = observer;
        observer.watch(doc.body, {
          childList: true,
          attributes: true,
          attributeFilter: ["class"],
        });
      }
    }
  }

  function focusPage(
    pane: StudyDeskPaneRecord,
    cfg: { chat?: boolean; resume?: boolean } = {},
  ): void {
    if (!state.root) {
      return;
    }
    let target = pane;
    let chat = Boolean(cfg.chat);
    const w = workspace();
    if (target.view === "deskchat") {
      const page =
        focusedPane().view !== "deskchat"
          ? focusedPane()
          : w.panes.filter((p) => p.view !== "deskchat").toSorted((a, b) => b.z - a.z)[0];
      if (target.z !== w.zTop) {
        target.z = ++w.zTop;
        if (target.host) {
          target.host.style.zIndex = String(target.z);
        }
      }
      if (page) {
        target = page;
        chat = true;
      }
    }
    const previous = focusedPane();
    const changed =
      previous !== target ||
      w.chatFocus !== chat ||
      (!w.chat && !chat && !target.host?.hasAttribute("data-focused"));
    if (previous !== target || w.chatFocus !== chat) {
      pauseStage(previous);
      previous.runtime?.pause?.();
      previous.modeRuntime?.pause?.();
    }
    w.focus = Math.max(0, w.panes.indexOf(target));
    w.chatFocus = chat;
    if (!chat && target.z !== w.zTop) {
      target.z = ++w.zTop;
      if (target.host) {
        target.host.style.zIndex = String(target.z);
      }
    }
    state.active = w.chat ? "chat" : target.view;
    for (const p of w.panes) {
      const on = !chat && !w.chat && p === target;
      p.host?.toggleAttribute("data-focused", on);
      if (p.host) {
        p.host.dataset.reduced = String(Boolean(motion.reduced) || !on);
      }
      if (!on) {
        pauseStage(p);
        p.runtime?.pause?.();
        p.modeRuntime?.pause?.();
      }
    }
    if (!chat && !w.chat && (changed || cfg.resume)) {
      resumeStage(target);
      target.runtime?.resume?.();
      target.modeRuntime?.resume?.();
    }
    for (const b of state.root.querySelectorAll<HTMLElement>("[data-go]")) {
      const on = b.dataset.go === (w.chat ? "chat" : target.view);
      b.classList.toggle("on", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    }
    state.root.dataset.view = w.chat ? "chat" : target.view;
    saveWorkspace();
    syncFocusClock();
    if (changed) {
      win.dispatchEvent(
        new CustomEvent("pinkie:study-desk-focus", {
          detail: { paneId: target.id, chat, sessionKey: state.key },
        }),
      );
    }
  }

  function createPane(pane: StudyDeskPaneRecord): StudyDeskPaneRecord {
    const host = (pane.host = el("article", "desk-page"));
    host.dataset.pane = pane.id;
    host.setAttribute("aria-label", "学习手账页");
    const tools = el("header", "desk-page-tools");
    pane.title = el("span", "desk-page-title");
    const close = button("", () => closePage(pane), "desk-page-action");
    close.setAttribute("aria-label", "合上这一页");
    close.append(icon("x", { size: "xs" }));
    tools.append(pane.title, close);
    pane.body = el("div", "desk-page-body");
    host.append(tools, pane.body);
    host.addEventListener("pointerdown", () => focusPage(pane), { capture: true });
    host.addEventListener("focusin", () => focusPage(pane), { capture: true });
    return pane;
  }

  function applyRect(pane: StudyDeskPaneRecord): void {
    const r = pane.rect ?? { x: 0, y: 0, w: 1, h: 1 };
    const s = pane.host?.style;
    if (!s) {
      return;
    }
    s.left = `${r.x * 100}%`;
    s.top = `${r.y * 100}%`;
    s.width = `${r.w * 100}%`;
    s.height = `${r.h * 100}%`;
    s.zIndex = String(pane.z || 1);
    s.transform = "";
  }

  function renderPane(pane: StudyDeskPaneRecord, id = pane.view): void {
    if (!state.root || !pane.host || !pane.body || !pane.title) {
      return;
    }
    unmountPane(pane);
    pane.view = id;
    pane.state.view = id;
    pane.state.deskView = id;
    pane.host.dataset.view = id;
    pane.body.replaceChildren();
    pane.title.textContent = views.get(id)?.title ?? { library: "书架", stage: "舞台" }[id] ?? id;
    const spec = views.get(id);
    if (!spec) {
      return;
    }
    pane.viewSpec = spec;
    const host = el("section", "view glass in");
    host.dataset.view = id;
    host.setAttribute("aria-label", spec.title || id);
    pane.body.append(host);
    pane.host.dataset.reduced = String(Boolean(motion.reduced) || !isFocused(pane));
    try {
      const result = spec.mount(host, buildViewContext(pane));
      pane.runtime = result ?? null;
    } catch (error) {
      notice(error instanceof Error ? error.message : String(error));
    }
    saveWorkspace();
  }

  function renderWorkspace(): void {
    if (!state.root) {
      return;
    }
    const w = workspace();
    const container = state.root.querySelector<HTMLElement>(".desk-content");
    if (!container) {
      return;
    }
    for (const pane of w.panes) {
      if (!pane.host) {
        createPane(pane);
      }
      if (pane.host && pane.host.parentElement !== container) {
        container.append(pane.host);
      }
      applyRect(pane);
      if (!w.chat && pane.body && !pane.body.childElementCount) {
        renderPane(pane);
      }
    }
    state.root.dataset.pages = String(w.panes.filter((p) => p.view !== "deskchat").length);
    state.root.toggleAttribute("data-chat-card", Boolean(chatCard()));
    state.root.dataset.tiled = "true";
    setNativeChat(w.chat);
    focusPage(focusedPane(), { chat: w.chatFocus });
    win.dispatchEvent(
      new CustomEvent("pinkie:desk-split-changed", { detail: { open: Boolean(chatCard()) } }),
    );
  }

  function addCard(view: string): StudyDeskPaneRecord {
    const w = workspace();
    const existingMain = mainPage(w);
    if (view !== "deskchat" && existingMain) {
      return existingMain;
    }
    const pane: StudyDeskPaneRecord = {
      id: `page-${randomId()}`,
      view,
      state: { view, deskView: view },
      z: ++w.zTop,
      host: null,
    };
    w.panes.push(pane);
    tileWorkspacePanes(w);
    return pane;
  }

  function closePage(pane: StudyDeskPaneRecord): void {
    const w = workspace();
    if (pane.view !== "deskchat") {
      goPane(pane, "today");
      return;
    }
    const idx = w.panes.indexOf(pane);
    unmountPane(pane);
    pane.host?.remove();
    if (idx >= 0) {
      w.panes.splice(idx, 1);
    }
    w.focus = 0;
    tileWorkspacePanes(w);
    renderWorkspace();
    saveWorkspace();
  }

  function toggleChat(force?: boolean): boolean | void {
    if (!state.root) {
      return;
    }
    if (blockDeskEntry()) {
      return false;
    }
    const w = workspace();
    const card = chatCard();
    const on = typeof force === "boolean" ? force : !card;
    if (w.chat) {
      w.chat = false;
      renderWorkspace();
    }
    if (!on) {
      if (card) {
        closePage(card);
      }
      return;
    }
    if (card) {
      focusPage(card, {});
      return;
    }
    const pane = addCard("deskchat");
    w.focus = w.panes.indexOf(pane);
    renderWorkspace();
    goPane(pane, "deskchat");
  }

  function goPane(
    pane: StudyDeskPaneRecord,
    rawId: string,
    opts?: Record<string, unknown>,
  ): boolean | void {
    const id = rawId === "home" ? "today" : rawId;
    if (!state.root) {
      return;
    }
    if (id !== "chat" && blockDeskEntry()) {
      return false;
    }
    const w = workspace();
    if (id === "chat") {
      w.chat = true;
      pane.state.view = "chat";
      pane.state.deskView = pane.view;
      for (const p of w.panes) {
        unmountPane(p);
        p.body?.replaceChildren();
      }
      renderWorkspace();
    } else {
      if (!allowHeavy(pane, id)) {
        return;
      }
      const playingList = PLAYING_VIEWS as readonly string[];
      if (
        pane.view &&
        pane.view !== id &&
        playingList.includes(id) &&
        !playingList.includes(pane.view)
      ) {
        pane.state.returnView = pane.view;
      }
      const gameList = GAME_PAGE_VIEWS as readonly string[];
      if (
        gameList.includes(id) &&
        pane.view !== id &&
        !(playingList.includes(pane.view) && !gameList.includes(pane.view))
      ) {
        const stack = (pane.state.gameStack ||= []);
        if (!gameList.includes(pane.view)) {
          stack.length = 0;
        } else if (stack[stack.length - 1] === id) {
          stack.pop();
        } else {
          stack.push(pane.view);
        }
      }
      const existingChat = id === "deskchat" ? chatCard() : undefined;
      if (existingChat && existingChat !== pane) {
        focusPage(existingChat);
        return;
      }
      w.chat = false;
      w.chatFocus = false;
      w.focus = Math.max(0, w.panes.indexOf(pane));
      if (!pane.host) {
        createPane(pane);
      }
      if (id === "notes" && opts) {
        pane.state.notesRoute =
          opts.view === "review" && !opts.from && pane.view !== "notes"
            ? { ...opts, from: pane.view }
            : opts;
      }
      if (id === "vocab" && opts) {
        pane.state.vocabRoute =
          opts.review && !opts.from && pane.view !== "vocab" ? { ...opts, from: pane.view } : opts;
      }
      if (id === "entry" && opts && typeof opts.ref === "string") {
        pane.state.entryRef = opts.ref;
      }
      if (id === "drill" && opts) {
        pane.state.drillRoute = opts;
      }
      if (id === "reward" && opts) {
        pane.state.rewardSummary = opts;
      }
      if (!views.has(id)) {
        notice("这一页正在准备，请稍后再试");
        return;
      }
      renderPane(pane, id);
      renderWorkspace();
    }
    win.dispatchEvent(
      new CustomEvent("pinkie:study-desk-view", {
        detail: { view: id, paneId: pane.id, sessionKey: state.key },
      }),
    );
  }

  const go = (id: string, opts?: Record<string, unknown>): boolean | void =>
    goPane(focusedPane(), id, opts);

  function registerView(id: string, spec: StudyDeskViewSpec): () => void {
    if (!id || typeof spec?.mount !== "function") {
      throw new TypeError("学习台视图需要 mount()");
    }
    views.set(id, spec);
    if (state.root && !workspace().chat) {
      for (const pane of workspace().panes) {
        if (pane.view === id) {
          renderPane(pane, id);
        }
      }
    }
    return () => {
      if (views.get(id) !== spec) {
        return;
      }
      if (state.root) {
        for (const pane of workspace().panes) {
          if (pane.view === id) {
            goPane(pane, "today");
          }
        }
      }
      views.delete(id);
      spec.dispose?.();
    };
  }

  const { openBuiltinModel, builtinModelMark } = createModelPanel({
    state,
    el,
    button,
    request,
    doc,
  });
  function onKey(event: KeyboardEvent): void {
    if (state.root?.querySelector("dialog[open]")) {
      return;
    }
    if (event.defaultPrevented || event.repeat || event.isComposing) {
      return;
    }
    // A restored pane still names its saved view while native chat is visible.
    // Let chat own its shortcuts instead of navigating the hidden desk.
    if (workspace().chat) {
      return;
    }
    const mac = /Mac/.test(win.navigator.platform);
    if (
      event.altKey &&
      !event.shiftKey &&
      event.code === "KeyB" &&
      (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.code === "KeyK") {
      current().focusAsk = true;
      if (current().view !== "today") {
        go("today");
      }
      const askInput = state.root?.querySelector<HTMLInputElement>(".ask input");
      if (askInput) {
        current().focusAsk = false;
        askInput.focus();
      }
      event.preventDefault();
      return;
    }
    const target = event.target as Element | null;
    if (
      target?.closest?.(
        'input, textarea, select, [contenteditable="true"], dialog, .pinkie-library, .laolao-learning-notes',
      )
    ) {
      return;
    }
    if (event.key === "Escape") {
      focusedPane().runtime?.keydown?.(event);
      if (event.defaultPrevented) {
        return;
      }
      if (current().view !== "chat") {
        event.preventDefault();
        const isGamePage = (GAME_PAGE_VIEWS as readonly string[]).includes(current().view);
        const isPlaying = (PLAYING_VIEWS as readonly string[]).includes(current().view);
        if (isGamePage && !isPlaying && options.onGameGoBack) {
          options.onGameGoBack();
          return;
        }
        go(getBackViewOf(current()));
        return;
      }
    }
    if (workspace().chatFocus) {
      return;
    }
    const pane = focusedPane();
    if (
      pane.view === "stage" &&
      pane.state.stageMode === "practice" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      const key = event.key;
      const action = /^[1-9]$/.test(key)
        ? pane.body?.querySelectorAll<HTMLButtonElement>(".opt")[Number(key) - 1]
        : key === "Enter"
          ? pane.body?.querySelector<HTMLButtonElement>(".confirm-answer")
          : null;
      if (action) {
        event.preventDefault();
        if (!event.repeat && !event.isComposing) {
          action.click();
        }
        return;
      }
    }
    if (
      pane.view === "stage" &&
      pane.state.stageMode === "flashcard" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const action =
        event.key === " " && !target?.closest?.("button")
          ? pane.body?.querySelector<HTMLButtonElement>(".flashcard")
          : /^[1-3]$/.test(event.key)
            ? pane.body?.querySelectorAll<HTMLButtonElement>(".flash-grades button")[
                Number(event.key) - 1
              ]
            : null;
      if (action) {
        event.preventDefault();
        action.click();
        return;
      }
    }
    (pane.runtime?.keydown ?? views.get(pane.view)?.keydown)?.(event, buildViewContext(pane));
  }

  function mount(): void {
    state.key = getSessionKey();
    state.generation++;
    state.controller = new AbortController();
    workspace().chat = true;

    const root = (state.root = el("div", "pk-ink"));
    root.id = "pinkie-study-desk";
    loadPaper(root, "grain.png", "--grain");
    loadPaper(root, "paper.webp", "--paper-texture");
    const updateMotion = () => {
      root.dataset.reduced = String(Boolean(motion.reduced));
      if (motion.reduced) {
        for (const animation of root.getAnimations?.({ subtree: true }) ?? []) {
          if ("transitionProperty" in animation || "animationName" in animation) {
            animation.cancel();
          }
        }
      }
    };
    updateMotion();
    win.addEventListener("pinkie:motion-change", updateMotion, { signal: state.controller.signal });
    root.setAttribute("aria-label", "碧琪学习台");
    const plate = el("div", "plate");
    plate.setAttribute("aria-hidden", "true");
    const rail = el("nav", "rail glass");
    rail.setAttribute("aria-label", "学习导航");
    const nav = el("div", "rail-nav");
    for (const [id, label] of [
      ["today", "今日"],
      ["stage", "舞台"],
      ["board", "看板"],
      ["library", "书架"],
      ["notes", "笔记本"],
      ["vocab", "生词本"],
      ["chat", "对话"],
    ] as const) {
      const target = id === "chat" ? "deskchat" : id;
      const b = button("", () => {
        openOtherPage(target, undefined, true);
      });
      b.dataset.go = target;
      b.setAttribute("aria-label", label);
      b.append(handIcon(id), el("span", "nav-tip", label));
      nav.append(b);
    }
    const foot = el("div", "rail-foot");
    const themeBtn = button("", toggleTheme);
    themeBtn.dataset.themeToggle = "";
    themeBtn.setAttribute("aria-label", "切换日间和夜间");
    const modelBtn = button("", openBuiltinModel);
    modelBtn.dataset.builtinModel = "";
    modelBtn.setAttribute("aria-label", "切换内置模型");
    modelBtn.title = "内置模型";
    modelBtn.append(builtinModelMark(), el("span", "nav-tip", "内置模型"));
    const avatar = el("img");
    avatar.alt = "碧琪";
    const fitAvatar = () => {
      const limit = (avatar.clientWidth || 40) * Math.min(win.devicePixelRatio || 1, 2);
      const size = [480, 384, 320, 240, 192, 128, 96, 64, 36].find((n) => n <= limit + 1) || 36;
      const next = `${baseUrl}study-desk/stickers/responsive/split-peek@${size}.webp`;
      if (avatar.getAttribute("src") !== next) {
        avatar.src = next;
      }
    };
    fitAvatar();
    foot.append(themeBtn, modelBtn, avatar);
    const logo = button(
      "",
      () => {
        go("chat");
        doc.querySelector<HTMLElement>(".laolao-mode-switcher, .laolao-mode-button")?.click();
      },
      "logo",
    );
    logo.setAttribute("aria-label", "切换模式");
    logo.append(icon("pinkie:brand", { size: "sm" }), el("span", "nav-tip", "切换模式"));
    rail.append(logo, nav, foot);

    const status = el("div", "desk-status");
    status.setAttribute("role", "status");
    const canvas = el("canvas", "party");
    canvas.setAttribute("aria-hidden", "true");
    const content = el("div", "desk-content");

    root.dataset.view = "chat";
    root.dataset.theme =
      docEl.hasAttribute("data-pinkie-night") || docEl.dataset.themeMode === "dark"
        ? "night"
        : "day";
    root.append(plate, rail, content, canvas, status);
    doc.body.append(root);

    doc.addEventListener("keydown", onKey, { capture: true, signal: state.controller.signal });
    win.addEventListener("resize", renderWorkspace, { signal: state.controller.signal });
    win.addEventListener("resize", fitAvatar, { signal: state.controller.signal });
    fitAvatar();
    syncTheme();
    renderWorkspace();
    win.dispatchEvent(
      new CustomEvent("pinkie:study-desk-mounted", { detail: { sessionKey: state.key } }),
    );
  }

  // 导轨和「在另一页打开」共用主页面；重复点击当前导轨项只拉回焦点。
  function openOtherPage(
    id: string,
    opts?: Record<string, unknown>,
    fromRail = false,
  ): boolean | void {
    if (id === "deskchat") {
      return toggleChat(fromRail ? undefined : true);
    }
    const w = workspace();
    const page = mainPage(w);
    if (!page) {
      return;
    }
    if (fromRail && page.view === id && !w.chat) {
      focusPage(page);
      return;
    }
    return goPane(page, id, opts);
  }

  function unmount(): void {
    win.dispatchEvent(
      new CustomEvent("pinkie:study-desk-unmount", { detail: { sessionKey: state.key } }),
    );
    for (const pane of workspace().panes) {
      unmountPane(pane);
      pane.host = null;
    }
    workspace().chat = true;
    syncFocusClock();
    state.generation++;
    state.controller?.abort();
    state.controller = null;
    if (noticeTimer !== undefined) {
      clearTimeout(noticeTimer);
      noticeTimer = undefined;
    }
    syncEntry(false);
    for (const [node, inert] of state.native) {
      node.inert = inert;
    }
    state.native.clear();
    state.root?.remove();
    state.root = null;
    state.key = "";
    delete docEl.dataset.pinkieStudyDesk;
  }

  function reconcile(): void {
    if (!inLearning()) {
      if (state.root) {
        unmount();
      }
      return;
    }
    if (state.root && state.key !== getSessionKey()) {
      unmount();
    }
    if (!state.root && doc.body) {
      mount();
    } else {
      syncTheme();
    }
  }

  const onSessionSelected = (event: Event): void => {
    const detail = (event as CustomEvent<{ sessionKey?: string }>).detail;
    if (detail?.sessionKey && detail.sessionKey !== getSessionKey()) {
      return;
    }
    reconcile();
    if (state.root) {
      go("chat");
    }
  };
  const onReconcile = (): void => reconcile();
  const onPageHide = (): void => {
    if (state.root) {
      unmount();
    }
  };

  const handbookKit = (): HandbookKitAdapter | null => {
    const kit = options.deskKit?.();
    return kit ? (kit as unknown as HandbookKitAdapter) : null;
  };
  let handbook: HandbookController | null = null;
  const getHandbook = (): HandbookController | null => {
    const kit = handbookKit();
    if (!kit) {
      return null;
    }
    handbook ??= createHandbookController({
      kit,
      startDrill: options.onStartDrill,
      revealOrigin: options.onRevealOrigin
        ? (origin) => options.onRevealOrigin?.(origin)
        : undefined,
      openLessonPoint: options.onOpenLessonPoint,
      openMaterials: options.onOpenMaterials,
      retryWrongAttempt: options.onRetryWrongAttempt,
      openLibraryPage: options.onOpenLibraryPage,
    });
    return handbook;
  };
  const handbookContext = (pane: StudyDeskPaneRecord): HandbookContext => ({
    pane,
    motion,
    local: () => pane.state,
    request: (method, params, timeout) => request(method, params ?? {}, timeout) as Promise<never>,
    go: (id, opts) => goPane(pane, id, opts),
    desk: {
      askRef: (ref, title) => void askBiqi(`${title}\n${ref}`),
      startSet: (opts) => void startSetForPane(pane, opts),
    },
  });
  const registerHandbookView = (id: "month" | "clippings" | "entry", title: string): void => {
    registerView(id, {
      title,
      mount: (host) => {
        const hb = getHandbook();
        if (!hb) {
          host.append(el("p", "desk-empty", "手账正在连接"));
          return;
        }
        const ctx = handbookContext(focusedPane());
        if (id === "month") {
          hb.mountMonth(host, ctx);
          return;
        }
        return id === "clippings" ? hb.mountClippingsView(host, ctx) : hb.mountEntryView(host, ctx);
      },
    });
  };
  registerHandbookView("month", "本月");
  registerHandbookView("clippings", "剪报本");
  registerHandbookView("entry", "手账条目");
  async function revealNoteRef(ref: string): Promise<void> {
    try {
      const resolved = await request<{ cards?: Array<{ origin?: Record<string, unknown> }> }>(
        "pinkie.learning.ref.resolve",
        { refs: [ref] },
      );
      options.onRevealOrigin?.(resolved.cards?.[0]?.origin);
    } catch (error) {
      notice(error instanceof Error ? error.message : String(error));
    }
  }

  function buildNotesContext(pane: StudyDeskPaneRecord): NotesViewContext {
    return {
      desk: {
        icon,
        sticker,
        local: () => pane.state,
        isFocused: () => isFocused(pane),
        askRef: (ref, label) => {
          void askBiqi(`请帮我讲清楚「${label}」，先引导我回忆。\n\n[[DESK_REF_V1 ${ref}]]`).catch(
            (error: unknown) => notice(error instanceof Error ? error.message : String(error)),
          );
        },
        revealRef: (ref) => void revealNoteRef(ref),
        openBuiltinModel,
      },
      pane: { state: pane.state },
      motion,
      local: () => pane.state,
      sessionKey: conversationKey,
      request,
      startDrill: (opts) => goPane(pane, "drill", { ...opts }),
      openConversation: () => toggleChat(true),
      quizNotes: options.onQuizNotes,
      retryAttempt: options.onRetryAttempt,
      attachCorrection: options.onAttachCorrection,
      openLibrary: options.onOpenLibrary,
    };
  }

  // Notebook view (from laolao-study-desk-notes.js): created on first mount, disposed by destroy().
  let notes: NotesBinding | null = null;
  const notesBinding = (): NotesBinding => {
    if (notes) {
      return notes;
    }
    const live = new Set<NotesViewHandle>();
    notes = {
      mount: (pane, host) => {
        const handle = mountNotesView(host, buildNotesContext(pane));
        live.add(handle);
        return {
          keydown: (event) => handle.keydown(event),
          pause: () => handle.pause(),
          resume: () => handle.resume(),
          unmount: () => {
            live.delete(handle);
            handle.unmount();
          },
        };
      },
      dispose: () => {
        for (const handle of live) {
          handle.unmount();
        }
        live.clear();
      },
    };
    return notes;
  };

  registerView("today", {
    title: "今日",
    mount: (host) => mountTodayView(focusedPane(), host),
  });
  registerView("stage", {
    title: "舞台",
    mount: (host) => mountStageView(focusedPane(), host),
  });
  registerView("board", createStudyDeskBoardViewSpec({ document: doc, window: win }));
  const drillSpec = createDrillViewSpec({
    isFocused: (viewCtx) => !viewCtx.pane || focusedPane().state === viewCtx.pane.state,
    backName: (view) => getBackViewName(view, Boolean(options.hasGameLayer?.())),
    openBuiltinModel: () => openBuiltinModel(),
    // Battle boot may register after the desk controller; resolve the existing
    // bridge on each drill visit, not during controller creation.
    battle: () => Reflect.get(win, "__pinkieGameBattle") as DrillBattleAdapter | undefined,
    storage,
    getStickerSrc: sticker,
  });
  registerView("drill", drillSpec);
  registerView("library", {
    title: "书架",
    mount: (host) => {
      if (!options.onMountLibraryShelf) {
        host.append(el("p", "desk-loading", "书架正在连接"));
        return;
      }
      let drawer: HTMLElement | null = null;
      let original: HTMLElement | null = null;
      let disposed = false;
      const reveal = () => {
        if (!disposed && host.isConnected && drawer) {
          drawer.hidden = false;
          drawer.inert = false;
        }
      };
      win.addEventListener("pinkie:library-closed", reveal);
      void Promise.resolve()
        .then(() => (disposed ? undefined : options.onMountLibraryShelf?.()))
        .then(() => {
          if (disposed || !host.isConnected) {
            return;
          }
          drawer = doc.querySelector<HTMLElement>(".pinkie-library");
          if (drawer) {
            original = drawer.parentElement;
            host.append(drawer);
            reveal();
          }
        })
        .catch((error: unknown) => {
          if (!disposed) {
            notice(error instanceof Error ? error.message : String(error));
          }
        });
      return {
        unmount() {
          disposed = true;
          win.removeEventListener("pinkie:library-closed", reveal);
          options.onCloseDeskReader?.(host);
          if (drawer && drawer.parentElement === host) {
            drawer.hidden = true;
            drawer.inert = true;
            original?.append(drawer);
          }
        },
      };
    },
  });

  registerView("notes", {
    title: "笔记本",
    icon: "notebook-text",
    mount: (host, ctx) =>
      notesBinding().mount(
        workspace().panes.find((p) => p.state === ctx.pane?.state) ?? focusedPane(),
        host,
      ),
  });

  win.addEventListener("pinkie:session-selected", onSessionSelected);
  win.addEventListener("laolao:modechange", onReconcile);
  win.addEventListener("popstate", onReconcile);
  win.addEventListener("pinkie:night", onReconcile);
  win.addEventListener("pagehide", onPageHide);

  function setLayout(value: string): boolean | void {
    if (blockDeskEntry()) {
      return false;
    }
    const withChat = String(value).endsWith("-chat");
    const w = workspace();
    const card = chatCard();
    if (!withChat && card) {
      unmountPane(card);
      card.host?.remove();
      w.panes.splice(w.panes.indexOf(card), 1);
    }
    if (withChat && !card) {
      w.panes.push({
        id: `page-${randomId()}`,
        view: "deskchat",
        state: { view: "deskchat", deskView: "deskchat" },
        z: ++w.zTop,
        host: null,
      });
    }
    const page = mainPage(w);
    w.focus = page ? Math.max(0, w.panes.indexOf(page)) : 0;
    w.chat = false;
    w.chatFocus = false;
    tileWorkspacePanes(w);
    renderWorkspace();
    saveWorkspace();
  }

  let destroyed = false;
  function destroy(): void {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (state.root) {
      unmount();
    }
    notes?.dispose();
    notes = null;
    win.removeEventListener("pinkie:session-selected", onSessionSelected);
    win.removeEventListener("laolao:modechange", onReconcile);
    win.removeEventListener("popstate", onReconcile);
    win.removeEventListener("pinkie:night", onReconcile);
    win.removeEventListener("pagehide", onPageHide);
    // The native drill can be replaced in the registry but remains owned by this host.
    for (const spec of new Set([drillSpec, ...views.values()])) {
      spec.dispose?.();
    }
    views.clear();
    handbook?.dispose();
    handbook = null;
  }

  return {
    registerView,
    registerStageMode: (id, spec) => {
      stageModes.set(id, spec);
    },
    request,
    go,
    backName: (view) => getBackViewName(view, Boolean(options.hasGameLayer?.())),
    backView: () => getBackViewOf(current()),
    back: () => go(getBackViewOf(current())),
    notice,
    sessionKey: getSessionKey,
    conversationKey,
    motion,
    tokens,
    icon,
    handIcon,
    sticker,
    local: current,
    activeLesson: () => options.lessonFor?.(buildViewContext(focusedPane())),
    askBiqi,
    startSet: (params, source) => startSetForPane(focusedPane(), params, source),
    switchStageMode: (mode) => switchStageModeForPane(focusedPane(), mode),
    openBuiltinModel,
    openOtherPage,
    setLayout,
    tile: () => {
      tileWorkspacePanes(workspace());
      renderWorkspace();
    },
    toggleChat,
    hasChat: () => Boolean(state.root && chatCard()),
    cards: () =>
      workspace().panes.map((p) => ({
        id: p.id,
        view: p.view,
        rect: { ...(p.rect ?? { x: 0, y: 0, w: 1, h: 1 }) },
        z: p.z,
      })),
    pages: () =>
      workspace().panes.map((p) => ({
        id: p.id,
        view: p.view,
        focused: isFocused(p),
        state: p.state,
      })),
    focusPane: (id) => {
      const p = workspace().panes.find((item) => item.id === id);
      if (p) {
        focusPage(p);
      }
    },
    claimHeavy: (kind, pane = focusedPane()) => {
      if (!allowHeavy(pane, kind)) {
        return false;
      }
      const token = { kind };
      pane.heavy = token;
      return () => {
        if (pane.heavy === token) {
          pane.heavy = false;
        }
      };
    },
    readerContext: () => {
      const pane = focusedPane();
      if (!allowHeavy(pane, "pdf")) {
        return false;
      }
      if ((pane.view !== "library" || workspace().chat) && goPane(pane, "library") === false) {
        return false;
      }
      const token = { kind: "pdf" };
      pane.heavy = token;
      return {
        host: pane.body?.querySelector(".view") ?? null,
        release: () => {
          if (pane.heavy === token) {
            pane.heavy = false;
          }
        },
      };
    },
    refresh: () => renderPane(focusedPane(), focusedPane().view),
    reconcile,
    syncTheme,
    toggleTheme,
    mount,
    unmount,
    isMounted: () => Boolean(state.root),
    destroy,
  };
}
