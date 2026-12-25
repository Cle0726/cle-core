/**
 * K6-20 startup-home-controller: native TypeScript controller for Pinkie's
 * startup home ("首屏") migrated from `laolao-startup-home.js`.
 *
 * Design invariants:
 * - Explicit `createStartupHomeController(options)` with full DI.
 * - Zero module-load side effects, zero DOM mutation observers, zero legacy globals.
 * - Clean `start()`, `leave()` / `dismiss()`, and `destroy()` teardown with zero leaked
 *   listeners, timers, or rAF callbacks.
 */

import type { SideBySideView } from "../../pages/chat/side-by-side-helpers.ts";
import { pendingWebGptBeforeSend } from "../composer-extensions/web-gpt-collab-send-hook.ts";
import {
  STARTUP_HOME_FESTIVAL_KEY,
  STARTUP_HOME_MODE_HANDOFF_KEY,
  STARTUP_HOME_MODE_NAMES,
  STARTUP_HOME_ONCE_KEY,
  STARTUP_HOME_SKIP_SPLASH_KEY,
  agentForMode,
  decideStartupHomeLaunch,
  deriveRecentSessionTitle,
  formatDayKey,
  formatRelativeWhen,
  greeting,
  isBlankDraftSession,
  isCompanionMode,
  isImeComposingKeyEvent,
  isKnownStartupMode,
  isStartupSendButton,
  type BlankSessionCandidate,
  type FestivalInfo,
  type RecentSessionRaw,
  type StartupHomeLaunchDecision,
  type StartupHomeMode,
  type StoredFestivalDay,
} from "./startup-home-data.ts";

export type StartupHomeStorage = Pick<Storage, "getItem" | "setItem">;

export type StartupHomeRpcFn = (
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

export type StartupHomeChatPaneElement = HTMLElement & {
  active?: boolean;
  updateComplete?: Promise<unknown>;
  requestUpdate?: () => void;
  state?: {
    sessionKey?: string;
    chatLoading?: boolean;
    chatSending?: boolean;
    chatRunId?: string | null;
    chatMessages?: Array<{ role?: string }>;
    chatAttachments?: unknown[];
  };
};

export type StartupHomeChatPageElement = HTMLElement & {
  data?: {
    sessionKey?: string;
  };
};

export type StartupHomeRecentEntry = {
  readonly key: string;
  readonly title: string;
  readonly at: number;
};

export type StartupHomeDraftState = "pending" | "ready" | "failed";

export type StartupHomeDraftSummary = {
  readonly key: string;
  readonly state: StartupHomeDraftState;
  readonly mode: StartupHomeMode;
};

export type StartupHomeStatus = {
  readonly active: boolean;
  readonly busy: boolean;
  readonly ready: boolean;
  readonly started: boolean;
  readonly launchDecision: StartupHomeLaunchDecision | null;
  readonly mode: StartupHomeMode;
  readonly sessionKey: string;
  readonly draft: StartupHomeDraftSummary | null;
};

export type NativeSendPreparationResult = {
  readonly status?: "ok" | "blocked" | "cancelled" | "web-direct" | "side-by-side";
  /** A side-by-side owner supplies its own submission and clears only its own draft. */
  readonly submission?: Promise<boolean | SideBySideView | null>;
  readonly reason?: string;
  readonly notified?: boolean;
};

export type NativeSendPrepareFn = (
  replay: () => boolean,
  isCurrent: () => boolean,
  context: { text: string; input: HTMLTextAreaElement },
) => Promise<NativeSendPreparationResult | undefined> | NativeSendPreparationResult | undefined;

export type StartupHomeDispatchFn = (context: {
  input: HTMLTextAreaElement;
  pane: StartupHomeChatPaneElement;
  button: HTMLButtonElement;
}) => Promise<void> | void;

export interface StartupHomeControllerOptions {
  readonly document?: Document;
  readonly window?: Window;
  readonly sessionStorage?: StartupHomeStorage | null;
  readonly localStorage?: StartupHomeStorage | null;
  readonly getHref?: () => string;
  readonly getNavigationType?: () => string | undefined;
  readonly clock?: () => Date;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly gwRequest?: StartupHomeRpcFn | null;
  readonly createSession?:
    | ((options?: { quiet?: boolean; stay?: boolean }) => Promise<string | null | undefined>)
    | null;
  readonly navigateSession?: ((key: string) => void) | null;
  readonly getSidebarMode?: () => string | undefined;
  readonly isDispatchSavePending?: (sessionKey: string) => boolean;
  readonly isSideBySideArmed?: (sessionKey: string) => boolean;
  readonly notify?: (message: string) => void;
}

export interface StartupHomeController {
  readonly active: boolean;
  readonly busy: boolean;
  start(): StartupHomeLaunchDecision;
  mount(): void;
  enter(): void;
  leave(): void;
  dismiss(): void;
  prepareReveal(): void;
  materialize(): void;
  openSession(key: string): void;
  sendFromHome(
    input: HTMLTextAreaElement | null | undefined,
    pane: StartupHomeChatPaneElement | null | undefined,
    dispatch?: StartupHomeDispatchFn,
  ): Promise<boolean>;
  delegateNativeSend(button: HTMLButtonElement, prepare: NativeSendPrepareFn): boolean;
  refreshRecent(): void;
  getStatus(): StartupHomeStatus;
  destroy(): void;
}

type DraftEntry = {
  mode: StartupHomeMode;
  key: string;
  state: StartupHomeDraftState;
  promise: Promise<boolean> | null;
  initialText: string;
};

type NativeRequestRecord = {
  token: number;
  mode: StartupHomeMode;
  key: string;
  pane: StartupHomeChatPaneElement;
  input: HTMLTextAreaElement;
  button: HTMLButtonElement;
  text: string;
  preparations: Array<Promise<NativeSendPreparationResult | undefined>>;
};

type TaggedError = Error & { notified?: boolean };

const CHAT_GLYPH =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0.5A2.5 2.5 0 0 1 5 12.5Z"/></svg>';

const CARRY_SETTING_PREFIXES = Object.freeze([
  "pinkie:effort-choice:v1:",
  "laolao:reasoning-enhance:v1:",
  "laolao:deep-think-tier:",
]);

function readSafeStorage(
  kind: "localStorage" | "sessionStorage",
  win: Window,
): StartupHomeStorage | null {
  try {
    return win[kind];
  } catch {
    return null;
  }
}

function defaultNavigationType(win: Window): string | undefined {
  try {
    const entries = win.performance?.getEntriesByType?.("navigation") as
      | Array<{ type?: string }>
      | undefined;
    return entries?.[0]?.type;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readStoredFestival(storage: StartupHomeStorage | null): StoredFestivalDay | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(STARTUP_HOME_FESTIVAL_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.day !== "string" || typeof parsed.name !== "string") {
      return null;
    }
    return {
      day: parsed.day,
      name: parsed.name,
      greeted: Boolean(parsed.greeted),
    };
  } catch {
    return null;
  }
}

function pathMatch<T extends Element>(event: Event, selector: string): T | null {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  for (const node of path) {
    if (node instanceof Element && node.matches(selector)) {
      return node as T;
    }
  }
  if (event.target instanceof Element) {
    return event.target.closest<T>(selector);
  }
  return null;
}

export function createStartupHomeController(
  options: StartupHomeControllerOptions = {},
): StartupHomeController {
  const win = options.window ?? window;
  const doc = options.document ?? win.document;
  const root = doc.documentElement;
  const sessionStore =
    options.sessionStorage === undefined
      ? readSafeStorage("sessionStorage", win)
      : options.sessionStorage;
  const localStore =
    options.localStorage === undefined
      ? readSafeStorage("localStorage", win)
      : options.localStorage;
  const getHref = options.getHref ?? (() => win.location.href);
  const getNavType = options.getNavigationType ?? (() => defaultNavigationType(win));
  const clock = options.clock ?? (() => new Date());
  const nowFn = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const notify =
    options.notify ??
    ((message: string) => {
      win.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
    });

  const greetingCache = new Map<string, string>();
  const previous = new Map<StartupHomeMode, string>();
  const recent = new Map<StartupHomeMode, StartupHomeRecentEntry[]>();
  const loadingRecent = new Set<StartupHomeMode>();
  const recentFocus = new WeakMap<
    Element,
    { list: HTMLElement; mode: StartupHomeMode; route: string; key: string }
  >();
  const disposers: Array<() => void> = [];
  const activeTimers = new Set<ReturnType<typeof win.setTimeout>>();

  let started = false;
  let destroyed = false;
  let active = false;
  let busy = false;
  let ready = false;
  let operation = 0;
  let scheduled = false;
  let scheduledRafId = 0;
  let materializeRafId = 0;
  let materializeTimer: ReturnType<typeof win.setTimeout> | null = null;
  let sendingNative = false;
  let creatingNative = false;
  let handedOff = false;
  let expectedModeSession = "";
  let pendingDraft: {
    text: string;
    input: HTMLTextAreaElement;
    sourceKey: string;
    sourcePane: StartupHomeChatPaneElement | null;
    next?: { key: string; pane: StartupHomeChatPaneElement; input: HTMLTextAreaElement };
    selectedWhileCreating: Set<string>;
  } | null = null;
  let nativeRequest: NativeRequestRecord | null = null;
  let draft: DraftEntry | null = null;
  let switchingSince = 0;
  let launchDecision: StartupHomeLaunchDecision | null = null;
  let festivalDay: StoredFestivalDay | null = readStoredFestival(localStore);
  let loadingFestival = false;

  const trackTimeout = (fn: () => void, ms: number): ReturnType<typeof win.setTimeout> => {
    const id = win.setTimeout(() => {
      activeTimers.delete(id);
      fn();
    }, ms);
    activeTimers.add(id);
    return id;
  };

  const clearTrackedTimeout = (id: ReturnType<typeof win.setTimeout> | null): void => {
    if (id === null) {
      return;
    }
    win.clearTimeout(id);
    activeTimers.delete(id);
  };

  const pause = (milliseconds: number): Promise<void> =>
    new Promise((resolve) => {
      trackTimeout(resolve, milliseconds);
    });

  const addListener = <K extends keyof WindowEventMap>(
    target: EventTarget,
    type: K | string,
    listener: EventListenerOrEventListenerObject,
    opts?: AddEventListenerOptions | boolean,
  ): void => {
    target.addEventListener(type, listener, opts);
    disposers.push(() => {
      target.removeEventListener(type, listener, opts);
    });
  };

  const currentUrl = (): URL => new URL(getHref(), "http://localhost/");

  const docked = (): boolean =>
    currentUrl().searchParams.get("laolao-dock") === "1" ||
    root.getAttribute("data-laolao-workspace-dock") === "1";

  const currentSessionKey = (): string => currentUrl().searchParams.get("session") ?? "";

  const currentMode = (): StartupHomeMode => {
    const selected = root.getAttribute("data-laolao-mode");
    if (isKnownStartupMode(selected)) {
      return selected;
    }
    const session = currentSessionKey();
    const agent = /^agent:([^:]+):/.exec(session)?.[1];
    if (agent === "main") {
      return "chat";
    }
    return isKnownStartupMode(agent) ? agent : "chat";
  };

  const remember = (): void => {
    const selected = currentMode();
    const key = currentSessionKey();
    if (key.startsWith(`agent:${agentForMode(selected)}:`)) {
      previous.set(selected, key);
    }
  };

  const todayFestival = (): FestivalInfo | null => {
    const day = formatDayKey(clock());
    if (!festivalDay || festivalDay.day !== day || !festivalDay.name) {
      return null;
    }
    return { name: festivalDay.name, first: !festivalDay.greeted };
  };

  const markFestivalGreeted = (): void => {
    if (!festivalDay || festivalDay.greeted) {
      return;
    }
    festivalDay = { ...festivalDay, greeted: true };
    try {
      localStore?.setItem(STARTUP_HOME_FESTIVAL_KEY, JSON.stringify(festivalDay));
    } catch {
      // 只影响「当天第一句」
    }
  };

  const schedule = (): void => {
    if (!active || scheduled || destroyed) {
      return;
    }
    scheduled = true;
    scheduledRafId = win.requestAnimationFrame(() => {
      scheduled = false;
      scheduledRafId = 0;
      if (!destroyed) {
        mount();
      }
    });
  };

  const requestFestival = (): void => {
    const day = formatDayKey(clock());
    if ((festivalDay && festivalDay.day === day) || loadingFestival || !options.gwRequest) {
      return;
    }
    loadingFestival = true;
    void options
      .gwRequest("pinkie.metre.today", { date: day })
      .then((raw) => {
        if (destroyed) {
          return;
        }
        const result = isRecord(raw) ? raw : {};
        const list = Array.isArray(result.festivals)
          ? (result.festivals as Array<{ kind?: string; name?: string }>)
          : [];
        const pick = list.find((item) => item.kind === "big" || item.kind === "term") ?? list[0];
        const holiday = typeof result.holiday === "string" ? result.holiday : "";
        festivalDay = { day, name: pick?.name || holiday || "", greeted: false };
        try {
          localStore?.setItem(STARTUP_HOME_FESTIVAL_KEY, JSON.stringify(festivalDay));
        } catch {
          // 下次再问
        }
        if (festivalDay.name) {
          schedule();
        }
      })
      .catch(() => {
        // 没数据就照常问候
      })
      .finally(() => {
        loadingFestival = false;
      });
  };

  const requestRecent = (selected: StartupHomeMode): void => {
    if (recent.has(selected) || loadingRecent.has(selected) || !options.gwRequest) {
      return;
    }
    loadingRecent.add(selected);
    const agent = agentForMode(selected);
    void options
      .gwRequest("sessions.list", { agentId: agent, includeDerivedTitles: true, limit: 60 })
      .then((raw) => {
        if (destroyed) {
          return;
        }
        const result = isRecord(raw) ? raw : {};
        const sessions = Array.isArray(result.sessions)
          ? (result.sessions as RecentSessionRaw[])
          : [];
        const rows = sessions
          .filter(
            (item) =>
              typeof item.key === "string" &&
              item.key.startsWith(`agent:${agent}:`) &&
              !item.key.includes(":subagent:") &&
              !item.archived,
          )
          .map((item) => ({
            key: item.key ?? "",
            title: deriveRecentSessionTitle(item),
            at: Number(item.updatedAt) || 0,
          }))
          .filter((item) => Boolean(item.title) && item.key !== draft?.key)
          .toSorted((x, y) => y.at - x.at)
          .slice(0, 4);
        recent.set(selected, rows);
        schedule();
      })
      .catch(() => {
        recent.set(selected, []);
        const focused = doc.activeElement;
        const held = focused ? recentFocus.get(focused) : undefined;
        if (focused && held?.list === focused && held.mode === selected) {
          recentFocus.delete(focused);
        }
      })
      .finally(() => {
        loadingRecent.delete(selected);
      });
  };

  const setDraftText = (input: HTMLTextAreaElement | null | undefined, text: string): boolean => {
    if (!input) {
      return false;
    }
    const proto = (win as Window & { HTMLTextAreaElement?: typeof HTMLTextAreaElement })
      .HTMLTextAreaElement?.prototype;
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
    if (setter) {
      setter.call(input, text);
    } else {
      input.value = text;
    }
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    return true;
  };

  const activePane = (key: string = currentSessionKey()): StartupHomeChatPaneElement | null => {
    const panes = Array.from(
      doc.querySelectorAll<StartupHomeChatPaneElement>("openclaw-chat-pane"),
    );
    const matching = panes.filter((pane) => pane.state?.sessionKey === key);
    return (
      matching.find((pane) => pane.active === true) ??
      matching[0] ??
      panes.find((pane) => pane.active === true) ??
      panes[0] ??
      null
    );
  };

  const currentInput = (
    pane: StartupHomeChatPaneElement | null = activePane(),
  ): HTMLTextAreaElement | null =>
    pane?.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea") ?? null;

  const findSendButton = (pane: StartupHomeChatPaneElement | null): HTMLButtonElement | null => {
    const buttons = Array.from(pane?.querySelectorAll<HTMLButtonElement>(".chat-send-btn") ?? []);
    return buttons.find((node) => isStartupSendButton(node)) ?? null;
  };

  const paneReady = (pane: StartupHomeChatPaneElement | null, key: string): boolean => {
    const state = pane?.state;
    const pages = Array.from(
      doc.querySelectorAll<StartupHomeChatPageElement>("openclaw-chat-page"),
    );
    const page =
      pane?.closest<StartupHomeChatPageElement>("openclaw-chat-page") ??
      pages.find((entry) => entry.data?.sessionKey === key) ??
      pages[0] ??
      null;
    const pageKey = page?.data?.sessionKey;
    return (
      activePane(key) === pane &&
      state?.sessionKey === key &&
      (!pageKey || pageKey === key) &&
      !state.chatLoading &&
      !state.chatSending &&
      !state.chatRunId &&
      (!state.chatMessages || state.chatMessages.length === 0)
    );
  };

  const releaseDraft = (): void => {
    if (!pendingDraft) {
      return;
    }
    const pending = pendingDraft;
    pendingDraft = null;
    pending.input.readOnly = false;
    if (pending.next) {
      pending.next.input.readOnly = false;
    }
    // Session changes may reuse the exact same DOM textarea. Restore only to
    // the still selected, owned pane and never overwrite a new draft.
    const key = currentSessionKey();
    const selectedPane =
      key === pending.next?.key
        ? pending.next.pane
        : key === pending.sourceKey
          ? pending.sourcePane
          : null;
    const input = currentInput(selectedPane);
    if (
      selectedPane?.state?.sessionKey === key &&
      activePane(key) === selectedPane &&
      input &&
      !input.value
    ) {
      setDraftText(input, pending.text);
    }
  };

  const transitioning = (): boolean =>
    (switchingSince > 0 && nowFn() - switchingSince < 45_000) ||
    root.hasAttribute("data-laolao-mode-pending") ||
    Boolean(doc.querySelector(".laolao-mode-transition"));

  const draftLive = (): boolean =>
    Boolean(
      draft &&
      draft.state === "ready" &&
      draft.mode === currentMode() &&
      currentSessionKey() === draft.key,
    );

  const findOrCreateBlank = async (selected: StartupHomeMode): Promise<string> => {
    if (!options.gwRequest || !options.createSession) {
      throw new Error("新会话没有建起来");
    }
    const agent = agentForMode(selected);
    const listedRaw = await options.gwRequest(
      "sessions.list",
      { agentId: agent, includeLastMessage: true, limit: 200 },
      15_000,
    );
    const listed = isRecord(listedRaw) ? listedRaw : {};
    const sessions = Array.isArray(listed.sessions)
      ? (listed.sessions as BlankSessionCandidate[])
      : [];
    const blanks = sessions
      .filter((item) => isBlankDraftSession(item, agent))
      .toSorted((x, y) => (Number(y.updatedAt) || 0) - (Number(x.updatedAt) || 0))
      .slice(0, 2);

    for (const item of blanks) {
      if (!item.key) {
        continue;
      }
      try {
        const historyRaw = await options.gwRequest(
          "chat.history",
          { sessionKey: item.key, limit: 1 },
          8000,
        );
        const history = isRecord(historyRaw) ? historyRaw : {};
        const messages = Array.isArray(history.messages) ? history.messages : [];
        if (messages.length === 0) {
          return item.key;
        }
      } catch {
        // 读不到就不用它。
      }
    }
    const key = await options.createSession({ quiet: true, stay: true });
    if (!key) {
      throw new Error("新会话没有建起来");
    }
    return key;
  };

  const adoptDraft = async (entry: DraftEntry): Promise<boolean> => {
    const isCurrent = (): boolean =>
      active && !destroyed && draft === entry && currentMode() === entry.mode;
    for (let waited = 0; isCurrent() && transitioning() && waited < 40_000; waited += 80) {
      await pause(80);
    }
    if (!isCurrent()) {
      return false;
    }
    if (currentSessionKey() !== entry.key) {
      const before = activePane();
      const input = currentInput(before);
      const typed = input && input.value !== entry.initialText ? input.value : "";
      const files =
        typed &&
        Array.isArray(before?.state?.chatAttachments) &&
        before.state.chatAttachments.length > 0
          ? [...before.state.chatAttachments]
          : null;
      if (typed) {
        setDraftText(input, entry.initialText || "");
      }
      options.navigateSession?.(entry.key);
      let pane: StartupHomeChatPaneElement | null = null;
      for (let waited = 0; isCurrent() && waited < 20_000; waited += 40) {
        const live = activePane(entry.key);
        if (currentSessionKey() === entry.key && paneReady(live, entry.key) && currentInput(live)) {
          pane = live;
          break;
        }
        await pause(40);
      }
      if (!isCurrent()) {
        return false;
      }
      if (!pane) {
        throw new Error("新会话没有打开");
      }
      const nextInput = currentInput(pane);
      if (typed && nextInput && !nextInput.value) {
        setDraftText(nextInput, typed);
      }
      if (files && pane.state) {
        pane.state.chatAttachments = files;
        pane.requestUpdate?.();
      }
    }
    return true;
  };

  const ensureDraft = (): void => {
    if (!active || busy || handedOff || docked() || transitioning() || destroyed) {
      return;
    }
    const selected = currentMode();
    if (draft && draft.mode === selected) {
      return;
    }
    if (!options.gwRequest || !options.createSession || !options.navigateSession) {
      return;
    }
    const sidebarMode = options.getSidebarMode?.();
    if (
      !currentSessionKey().startsWith(`agent:${agentForMode(selected)}:`) ||
      (sidebarMode && sidebarMode !== selected)
    ) {
      return;
    }
    const entry: DraftEntry = {
      mode: selected,
      key: "",
      state: "pending",
      promise: null,
      initialText: currentInput()?.value ?? "",
    };
    draft = entry;
    entry.promise = (async () => {
      entry.key = await findOrCreateBlank(selected);
      if (!(await adoptDraft(entry))) {
        return false;
      }
      entry.state = "ready";
      recent.delete(selected);
      schedule();
      return true;
    })().catch(() => {
      if (draft === entry) {
        entry.state = "failed";
      }
      return false;
    });
  };

  const carrySettings = async (
    from: string,
    to: string,
    selected: StartupHomeMode,
    isCurrent: () => boolean,
  ): Promise<void> => {
    if (!from || !to || from === to || !isCurrent()) {
      return;
    }
    try {
      for (const prefix of CARRY_SETTING_PREFIXES) {
        const value = localStore?.getItem(prefix + from);
        if (value !== null && value !== undefined) {
          localStore?.setItem(prefix + to, value);
        }
      }
    } catch {
      // 存不了就只带后端那一份。
    }
    if (options.gwRequest) {
      try {
        const agent = agentForMode(selected);
        const listedRaw = await options.gwRequest(
          "sessions.list",
          { agentId: agent, limit: 1000 },
          15_000,
        );
        const listed = isRecord(listedRaw) ? listedRaw : {};
        const sessions = Array.isArray(listed.sessions)
          ? (listed.sessions as Array<{
              key?: string;
              model?: string;
              modelProvider?: string;
              thinkingLevel?: string;
            }>)
          : [];
        const row = sessions.find((item) => item.key === from);
        const patch: Record<string, unknown> = {};
        if (row?.model) {
          patch.model = (row.modelProvider ? `${row.modelProvider}/` : "") + row.model;
        }
        if (row?.thinkingLevel) {
          patch.thinkingLevel = row.thinkingLevel;
        }
        if (isCurrent() && Object.keys(patch).length > 0) {
          await options.gwRequest("sessions.patch", { key: to, agentId: agent, ...patch }, 15_000);
        }
      } catch {
        // 带不过去时新会话用默认模型，消息照发。
      }
    }
    if (selected === "metre" && options.gwRequest && isCurrent()) {
      const prefsRaw = await options.gwRequest("pinkie.session.prefs.get", { key: from }, 8000);
      const prefs = isRecord(prefsRaw) ? prefsRaw : {};
      const dispatchPref = typeof prefs.dispatch === "string" ? prefs.dispatch : "";
      if (!prefs.ok || (dispatchPref !== "dispatch" && dispatchPref !== "solo")) {
        throw new Error("没能读取 Baton / Virtuoso，原文已保留。");
      }
      if (!isCurrent()) {
        return;
      }
      const savedRaw = await options.gwRequest(
        "pinkie.session.prefs.set",
        { key: to, dispatch: dispatchPref },
        8000,
      );
      const saved = isRecord(savedRaw) ? savedRaw : {};
      if (!saved.ok || saved.dispatch !== dispatchPref) {
        throw new Error("没能保存 Baton / Virtuoso，原文已保留。");
      }
    }
  };

  const clearHomeVisuals = (): void => {
    root.removeAttribute("data-laolao-startup-home");
    root.removeAttribute("data-laolao-startup-ready");
    root.removeAttribute("data-laolao-startup-reveal");
    root.removeAttribute("data-laolao-startup-busy");
    doc.querySelectorAll(".laolao-startup-home, .laolao-startup-home__recent").forEach((node) => {
      node.remove();
    });
  };

  const cancelScheduledFrames = (): void => {
    if (scheduledRafId) {
      win.cancelAnimationFrame(scheduledRafId);
      scheduledRafId = 0;
    }
    scheduled = false;
    if (materializeRafId) {
      win.cancelAnimationFrame(materializeRafId);
      materializeRafId = 0;
    }
    clearTrackedTimeout(materializeTimer);
    materializeTimer = null;
  };

  const leave = (): void => {
    if (!active) {
      return;
    }
    active = false;
    busy = false;
    handedOff = false;
    operation += 1;
    nativeRequest = null;
    draft = null;
    releaseDraft();
    clearHomeVisuals();
    cancelScheduledFrames();
  };

  const openSession = (key: string): void => {
    leave();
    if (!key || currentSessionKey() === key) {
      return;
    }
    if (options.navigateSession) {
      options.navigateSession(key);
      return;
    }
    const links = Array.from(
      doc.querySelectorAll<HTMLAnchorElement>('.shell-nav a[href*="session="]'),
    );
    const row = links.find(
      (item) => new URL(item.href, getHref()).searchParams.get("session") === key,
    );
    if (row) {
      row.click();
    }
  };

  const mount = (): void => {
    if (!active || handedOff || destroyed) {
      return;
    }
    if (root.getAttribute("data-laolao-workspace-dock") === "1") {
      leave();
      return;
    }
    const main = doc.querySelector(".chat-main");
    if (!main) {
      return;
    }
    let home = main.querySelector<HTMLElement>(".laolao-startup-home");
    if (!home) {
      home = doc.createElement("section");
      home.className = "laolao-startup-home";
      const welcome = doc.createElement("div");
      welcome.className = "agent-chat__welcome";
      welcome.setAttribute("data-laolao-minimal-welcome", "1");
      const text = doc.createElement("h2");
      text.className = "laolao-startup-home__greeting";
      welcome.append(text);
      home.append(welcome);
      main.insertBefore(home, main.firstChild);
    }
    const homeLabel = root.getAttribute("data-laolao-mode") === "metre" ? "首页" : "碧琪的首页";
    if (home.getAttribute("aria-label") !== homeLabel) {
      home.setAttribute("aria-label", homeLabel);
    }
    const selected = currentMode();
    const headingNode = home.querySelector("h2");
    requestFestival();
    const festival = selected === "metre" ? null : todayFestival();
    const line = greeting(selected, clock(), random, greetingCache, festival);
    if (festival && line.startsWith(`今天是${festival.name}`)) {
      markFestivalGreeted();
    }
    if (headingNode && headingNode.textContent !== line) {
      headingNode.textContent = line;
    }

    let list = Array.from(main.children).find((node): node is HTMLElement =>
      node.classList.contains("laolao-startup-home__recent"),
    );
    if (!list) {
      list = doc.createElement("section");
      list.className = "laolao-startup-home__recent";
      list.setAttribute("aria-label", "继续之前的工作");
      main.append(list);
      const section = list;
      section.addEventListener("blur", () => {
        recentFocus.delete(section);
        section.removeAttribute("tabindex");
      });
      section.addEventListener("keydown", (event) => {
        if (event.target === section && ["Escape", "Tab"].includes(event.key)) {
          recentFocus.delete(section);
        }
      });
    }
    requestRecent(selected);
    ensureDraft();
    const rows = recent.get(selected) ?? [];
    const route = getHref();
    const signature = JSON.stringify([selected, busy, rows]);
    if (recent.has(selected) && rows.length === 0) {
      recentFocus.delete(list);
    }
    if (list.dataset.signature !== signature) {
      list.dataset.signature = signature;
      const focused = doc.activeElement;
      const held = focused ? recentFocus.get(focused) : undefined;
      // Keep the keyboard position during a pending read, but never leave the
      // removed row active or carry its claim across a route or mode change.
      const owned =
        held?.list === list &&
        held.mode === selected &&
        held.route === route &&
        !busy &&
        selected !== "metre";
      if (owned) {
        list.tabIndex = -1;
        list.focus({ preventScroll: true });
        if (doc.activeElement !== list) {
          list.removeAttribute("tabindex");
        }
      }
      const claim = owned && doc.activeElement === list ? held : undefined;
      if (claim && !recent.has(selected)) {
        recentFocus.set(list, claim);
      } else {
        recentFocus.delete(list);
      }
      let restore: HTMLButtonElement | undefined;
      list.replaceChildren();
      if (rows.length > 0) {
        const heading = doc.createElement("h3");
        heading.textContent = "继续之前的工作";
        list.append(heading);
        const nowDate = clock();
        for (const item of rows) {
          const entry = doc.createElement("button");
          entry.type = "button";
          entry.className = "laolao-startup-home__item";
          entry.disabled = busy;
          entry.title = item.title;
          const icon = doc.createElement("span");
          icon.className = "laolao-startup-home__icon";
          icon.innerHTML = CHAT_GLYPH;
          const body = doc.createElement("span");
          body.className = "laolao-startup-home__item-body";
          const name = doc.createElement("span");
          name.className = "laolao-startup-home__item-title";
          name.textContent = item.title;
          const meta = doc.createElement("span");
          meta.className = "laolao-startup-home__item-meta";
          const stamp = formatRelativeWhen(item.at, nowDate);
          const modeName = isCompanionMode(selected) ? STARTUP_HOME_MODE_NAMES[selected] : "";
          if (modeName) {
            const tag = doc.createElement("span");
            tag.className = "laolao-startup-home__item-mode";
            tag.textContent = stamp ? `${modeName} · ` : modeName;
            meta.append(tag);
          }
          if (stamp) {
            meta.append(stamp);
          }
          body.append(name, meta);
          entry.append(icon, body);
          entry.addEventListener("click", () => {
            openSession(item.key);
          });
          list.append(entry);
          if (selected !== "metre") {
            const section = list;
            entry.addEventListener("focus", () => {
              recentFocus.set(entry, {
                list: section,
                mode: selected,
                route: getHref(),
                key: item.key,
              });
            });
          }
          if (claim?.key === item.key) {
            restore = entry;
          }
        }
      }
      if (doc.activeElement === list) {
        restore?.focus({ preventScroll: true });
      }
    }
    if (ready) {
      root.setAttribute("data-laolao-startup-ready", "1");
    }
  };

  const waitFor = async <T>(
    predicate: () => T | null | undefined | false,
    token: number,
    milliseconds: number,
    message = "会话暂时没有准备好，原文已保留，请再试一次。",
  ): Promise<T> => {
    const deadline = nowFn() + milliseconds;
    const stillValid = (): boolean => active && !destroyed && token === operation;
    while (stillValid() && nowFn() < deadline) {
      const value = predicate();
      if (value) {
        return value;
      }
      await pause(40);
    }
    throw new Error(message);
  };

  const ownsNativeRequest = (request: NativeRequestRecord): boolean =>
    nativeRequest === request &&
    active &&
    busy &&
    operation === request.token &&
    currentMode() === request.mode &&
    currentSessionKey() === request.key &&
    activePane(request.key) === request.pane &&
    request.pane.state?.sessionKey === request.key;

  const delegateNativeSend = (button: HTMLButtonElement, prepare: NativeSendPrepareFn): boolean => {
    const request = nativeRequest;
    if (!request || request.button !== button || !ownsNativeRequest(request)) {
      return false;
    }
    const isCurrent = (): boolean => ownsNativeRequest(request);
    const replay = (): boolean => {
      if (
        !isCurrent() ||
        !paneReady(request.pane, request.key) ||
        currentInput(request.pane)?.value !== request.text ||
        button.disabled ||
        !button.isConnected
      ) {
        return false;
      }
      const target = findSendButton(request.pane) ?? button;
      if (target.disabled) {
        return false;
      }
      const previousBypass = sendingNative;
      sendingNative = true;
      try {
        target.click();
      } finally {
        sendingNative = previousBypass;
      }
      return true;
    };
    request.preparations.push(
      Promise.resolve().then(() =>
        isCurrent()
          ? prepare(replay, isCurrent, { text: request.text, input: request.input })
          : { status: "cancelled" as const },
      ),
    );
    return true;
  };

  const handOff = (): void => {
    if (!active || handedOff) {
      return;
    }
    handedOff = true;
    clearHomeVisuals();
  };

  const sendFromHome = async (
    initialInput: HTMLTextAreaElement | null | undefined,
    initialPane: StartupHomeChatPaneElement | null | undefined,
    dispatch?: StartupHomeDispatchFn,
  ): Promise<boolean> => {
    let input = initialInput ?? null;
    let pane = initialPane ?? null;
    if (!active || busy || !input?.value?.trim()) {
      return false;
    }
    if (options.isDispatchSavePending?.(pane?.state?.sessionKey || currentSessionKey())) {
      return false;
    }
    const sessionAtStart = currentSessionKey();
    const armedKey = options.isSideBySideArmed?.(sessionAtStart) ? sessionAtStart : "";
    if (draft?.state === "pending") {
      const at = operation;
      busy = true;
      root.setAttribute("data-laolao-startup-busy", "1");
      const entry = draft;
      await Promise.race([entry.promise ?? Promise.resolve(false), pause(12_000)]);
      if (at !== operation) {
        return false;
      }
      busy = false;
      root.removeAttribute("data-laolao-startup-busy");
      if (!active || draft !== entry) {
        if (active) {
          mount();
        }
        return false;
      }
      pane = activePane();
      input = currentInput(pane);
      if (!input?.value?.trim()) {
        return false;
      }
    }

    const useDraft = Boolean(draft && draftLive() && paneReady(activePane(draft.key), draft.key));
    if (useDraft && draft) {
      pane = activePane(draft.key);
      input = currentInput(pane) ?? input;
    }
    const createBtn = doc.querySelector<HTMLButtonElement>(".sidebar-new-session");
    const createPlain = options.createSession;
    if (!useDraft && !createPlain && (!createBtn || createBtn.disabled)) {
      notify("新会话暂时没有准备好，文字还在输入框里。");
      return false;
    }
    const originalKey = currentSessionKey();
    const selected = currentMode();
    const text = input.value;
    if (
      selected === "metre" &&
      options.isDispatchSavePending?.(pane?.state?.sessionKey || originalKey)
    ) {
      return false;
    }
    const attachments = Array.isArray(pane?.state?.chatAttachments)
      ? [...pane.state.chatAttachments]
      : null;

    busy = true;
    operation += 1;
    const token = operation;
    const pending: NonNullable<typeof pendingDraft> = {
      text,
      input,
      sourceKey: originalKey,
      sourcePane: pane,
      selectedWhileCreating: new Set<string>(),
    };
    pendingDraft = pending;
    input.readOnly = true;
    root.setAttribute("data-laolao-startup-busy", "1");
    mount();

    try {
      let createFinished = !createPlain;
      let createdKey: string | null | undefined;
      let createFailed = false;
      if (!useDraft) {
        if (createPlain) {
          void createPlain().then(
            (key) => {
              createdKey = key;
              createFinished = true;
            },
            () => {
              createFailed = true;
              createFinished = true;
            },
          );
        } else if (createBtn) {
          creatingNative = true;
          try {
            createBtn.click();
          } finally {
            creatingNative = false;
          }
        }
      }

      const next =
        useDraft && pane
          ? { key: originalKey, pane, input }
          : await waitFor(
              () => {
                if (currentMode() !== selected) {
                  return null;
                }
                if (createPlain && !createFinished) {
                  return null;
                }
                if (createPlain && (createFailed || !createdKey)) {
                  throw new Error("新会话暂时没有准备好，原文已保留。");
                }
                const key = currentSessionKey();
                if (
                  createPlain &&
                  [...pending.selectedWhileCreating].some(
                    (selectedKey) => selectedKey !== createdKey,
                  )
                ) {
                  throw new Error("会话已切换，原文已保留。");
                }
                if (createPlain && createdKey !== key) {
                  if (key !== originalKey) {
                    throw new Error("会话已切换，原文已保留。");
                  }
                  return null;
                }
                const livePane = activePane(key);
                const liveInput = currentInput(livePane);
                if (
                  key &&
                  key !== originalKey &&
                  key.startsWith(`agent:${agentForMode(selected)}:`) &&
                  paneReady(livePane, key) &&
                  livePane &&
                  liveInput
                ) {
                  return { key, pane: livePane, input: liveInput };
                }
                return null;
              },
              token,
              25_000,
            );

      if ([...pending.selectedWhileCreating].some((key) => key !== next.key)) {
        throw new Error("会话已切换，原文已保留。");
      }
      pending.next = next;
      const ownsNext = (): boolean =>
        active &&
        token === operation &&
        currentMode() === selected &&
        currentSessionKey() === next.key &&
        paneReady(next.pane, next.key) &&
        currentInput(next.pane) === next.input;
      next.input.readOnly = true;
      if (!useDraft) {
        await carrySettings(originalKey, next.key, selected, ownsNext);
        if (!ownsNext()) {
          throw new Error("会话已切换，原文已保留。");
        }
        if (attachments?.length && next.pane.state) {
          next.pane.state.chatAttachments = attachments;
          next.pane.requestUpdate?.();
        }
        setDraftText(next.input, text);
      }
      await Promise.resolve(next.pane.updateComplete);
      if (!ownsNext()) {
        throw new Error("会话已切换，原文已保留。");
      }

      const send = await waitFor(
        () => {
          if (!ownsNext()) {
            throw new Error("会话已切换，原文已保留。");
          }
          const button = findSendButton(next.pane);
          return button && !button.disabled ? button : null;
        },
        token,
        3000,
        "发送暂时没有准备好，原文已保留。",
      );

      if (!ownsNext()) {
        throw new Error("会话已切换，原文已保留。");
      }
      if (next.input.value !== text) {
        throw new Error("输入框已变化，原文已保留。");
      }
      if (armedKey && (next.key !== armedKey || !options.isSideBySideArmed?.(armedKey))) {
        throw new Error("并排答暂时不可用，原文已保留。");
      }

      const request: NativeRequestRecord = {
        token,
        mode: selected,
        key: next.key,
        pane: next.pane,
        input: next.input,
        button: send,
        text,
        preparations: [],
      };
      nativeRequest = request;

      if (dispatch) {
        await dispatch({ input: next.input, pane: next.pane, button: send });
      } else {
        sendingNative = true;
        try {
          send.click();
        } finally {
          sendingNative = false;
        }
      }

      handOff();
      let delivery: "native" | "web-direct" = "native";
      for (const preparation of request.preparations) {
        const result = await preparation;
        if (!ownsNativeRequest(request)) {
          throw new Error("会话已切换，原文已保留。");
        }
        if (result?.status === "blocked" || result?.status === "cancelled") {
          const err: TaggedError = new Error(result.reason || "发送已停止，原文已保留。");
          err.notified = result.notified;
          throw err;
        }
        if (result?.status === "side-by-side") {
          // The comparison owns acceptance and draft clearing. Release the
          // startup lock before its asynchronous gateway submission settles.
          next.input.readOnly = false;
          input.readOnly = false;
          pendingDraft = null;
          leave();
          return Boolean(await result.submission);
        }
        if (result?.status === "web-direct") {
          delivery = "web-direct";
        }
      }

      if (delivery !== "web-direct") {
        const pendingWebGpt = pendingWebGptBeforeSend();
        if (pendingWebGpt) {
          const outcome = await pendingWebGpt;
          if (!ownsNativeRequest(request)) {
            throw new Error("会话已切换，原文已保留。");
          }
          if (outcome === "blocked" || outcome === "cancelled") {
            const err: TaggedError = new Error("发送已停止，原文已保留。");
            err.notified = true;
            throw err;
          }
          if (outcome === "web-direct") {
            delivery = "web-direct";
          }
        }
      }

      if (delivery !== "web-direct") {
        await waitFor(
          () =>
            ownsNativeRequest(request) &&
            Boolean(
              next.pane.state?.chatSending ||
              next.pane.state?.chatRunId ||
              next.pane.state?.chatMessages?.some((message) => message.role === "user"),
            ),
          token,
          4000,
          "消息暂时没有确认发送，原文已保留，请再试一次。",
        );
      }

      next.input.readOnly = false;
      input.readOnly = false;
      pendingDraft = null;
      leave();
      return true;
    } catch (error: unknown) {
      if (token === operation) {
        const tagged = error as TaggedError | undefined;
        const msg = tagged?.message || "暂时没能送出，原文已保留。";
        if (handedOff) {
          if (!tagged?.notified) {
            notify(msg);
          }
          leave();
          return false;
        }
        releaseDraft();
        busy = false;
        nativeRequest = null;
        root.removeAttribute("data-laolao-startup-busy");
        mount();
        if (!tagged?.notified) {
          notify(msg);
        }
      }
      return false;
    }
  };

  const materialize = (): void => {
    const welcome = doc.querySelector<HTMLElement>(".laolao-startup-home .agent-chat__welcome");
    if (!welcome) {
      return;
    }
    welcome.classList.remove("laolao-welcome--materializing");
    if (materializeRafId) {
      win.cancelAnimationFrame(materializeRafId);
    }
    materializeRafId = win.requestAnimationFrame(() => {
      materializeRafId = 0;
      welcome.classList.add("laolao-welcome--materializing");
    });
    clearTrackedTimeout(materializeTimer);
    materializeTimer = trackTimeout(() => {
      materializeTimer = null;
      welcome.classList.remove("laolao-welcome--materializing");
    }, 1100);
  };

  const prepareReveal = (): void => {
    if (!active || ready || destroyed) {
      return;
    }
    root.setAttribute("data-laolao-startup-reveal", "1");
    mount();
  };

  const enter = (): void => {
    if (docked() || destroyed) {
      return;
    }
    if (active) {
      remember();
      draft = null;
      schedule();
      return;
    }
    active = true;
    busy = false;
    ready = true;
    operation += 1;
    draft = null;
    root.setAttribute("data-laolao-startup-home", "1");
    mount();
  };

  // The startup visual belongs to the selected session, not every composer
  // under the same window. Resolve the actual event pane before taking
  // ownership (the pane may be in a composed path).
  const homeEventPane = (event: Event, target: Element): StartupHomeChatPaneElement | null => {
    const selected = activePane();
    const pane =
      pathMatch<StartupHomeChatPaneElement>(event, "openclaw-chat-pane") ??
      target.closest<StartupHomeChatPaneElement>("openclaw-chat-pane");
    const key = currentSessionKey();
    if (
      !pane ||
      pane !== selected ||
      (key && pane.state?.sessionKey && pane.state.sessionKey !== key)
    ) {
      return null;
    }
    return pane;
  };

  const bindListeners = (): void => {
    addListener(
      win,
      "keydown",
      (rawEvent) => {
        const event = rawEvent as KeyboardEvent;
        if (
          !active ||
          event.defaultPrevented ||
          event.key !== "Enter" ||
          event.shiftKey ||
          isImeComposingKeyEvent(event)
        ) {
          return;
        }
        const input = pathMatch<HTMLTextAreaElement>(
          event,
          ".agent-chat__composer-combobox textarea",
        );
        if (!input) {
          return;
        }
        if (doc.querySelector("body > .pinkie-mention")) {
          return;
        }
        const pane = homeEventPane(event, input);
        if (!pane) {
          return;
        }
        // The replay bypass is only for the exact click. A reentrant Enter
        // while that click is being delegated must still be consumed by
        // the busy startup owner, never reach another submit handler.
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!busy) {
          void sendFromHome(input, pane);
        }
      },
      true,
    );

    addListener(
      win,
      "click",
      (event) => {
        if (!active || sendingNative || event.defaultPrevented) {
          return;
        }
        const send = pathMatch<HTMLButtonElement>(
          event,
          ".chat-send-btn:not(.chat-send-btn--stop)",
        );
        if (send && isStartupSendButton(send) && !send.disabled) {
          const pane = homeEventPane(event, send);
          if (!pane) {
            return;
          }
          event.preventDefault();
          event.stopImmediatePropagation();
          if (!busy) {
            void sendFromHome(currentInput(pane), pane);
          }
          return;
        }
        if (
          !creatingNative &&
          pathMatch(event, '.shell-nav a[href*="session="], .sidebar-new-session')
        ) {
          leave();
        }
      },
      true,
    );

    addListener(win, "pinkie:session-selected", (rawEvent) => {
      if (!active) {
        return;
      }
      const detail = (rawEvent as CustomEvent<{ sessionKey?: string }>).detail;
      if (busy) {
        const selectedKey = detail?.sessionKey ?? currentSessionKey();
        if (pendingDraft?.next) {
          if (selectedKey !== pendingDraft.next.key) {
            leave();
          }
        } else if (pendingDraft) {
          // Sidebar may replay the existing selection while creation is still
          // pending. It is harmless until a different key has been selected.
          if (
            selectedKey !== pendingDraft.sourceKey ||
            pendingDraft.selectedWhileCreating.size > 0
          ) {
            pendingDraft.selectedWhileCreating.add(selectedKey);
          }
        } else if (selectedKey !== draft?.key) {
          leave();
        }
        return;
      }
      if (detail?.sessionKey === expectedModeSession) {
        expectedModeSession = "";
        return;
      }
      if (draft?.key && detail?.sessionKey === draft.key) {
        return;
      }
      leave();
    });

    addListener(win, "laolao:mode-transition-start", () => {
      switchingSince = nowFn();
    });

    addListener(win, "laolao:mode-session-handoff", (rawEvent) => {
      if (!switchingSince) {
        switchingSince = nowFn();
      }
      const detail = (rawEvent as CustomEvent<{ sessionKey?: string; mode?: string }>).detail;
      expectedModeSession = detail?.sessionKey ?? "";
      if (isKnownStartupMode(detail?.mode) && expectedModeSession) {
        previous.set(detail.mode, expectedModeSession);
      }
      if (busy) {
        operation += 1;
        releaseDraft();
        busy = false;
        root.removeAttribute("data-laolao-startup-busy");
      }
      enter();
    });

    addListener(win, "laolao:mode-transition-finished", () => {
      switchingSince = 0;
      if (!active) {
        return;
      }
      mount();
      materialize();
    });

    addListener(win, "pinkie:sidebar-gateway-ready", () => {
      if (!active || busy || draft?.state !== "failed") {
        return;
      }
      draft = null;
      schedule();
    });

    addListener(win, "laolao:modechange", () => {
      if (!active) {
        return;
      }
      if (busy) {
        operation += 1;
        releaseDraft();
        busy = false;
        root.removeAttribute("data-laolao-startup-busy");
      }
      remember();
      schedule();
    });

    addListener(win, "laolao:splash-leaving", () => {
      prepareReveal();
    });

    addListener(win, "laolao:splash-cleared", (rawEvent) => {
      if (!active) {
        return;
      }
      const detail = (rawEvent as CustomEvent<{ docked?: boolean }>).detail;
      if (detail?.docked) {
        leave();
        return;
      }
      ready = true;
      mount();
      root.removeAttribute("data-laolao-startup-reveal");
      materialize();
    });
  };

  const start = (): StartupHomeLaunchDecision => {
    if (started && launchDecision) {
      return launchDecision;
    }
    started = true;
    let seen = false;
    let switching = false;
    try {
      seen = sessionStore?.getItem(STARTUP_HOME_ONCE_KEY) === "1";
      switching =
        sessionStore?.getItem(STARTUP_HOME_SKIP_SPLASH_KEY) === "1" ||
        Boolean(sessionStore?.getItem(STARTUP_HOME_MODE_HANDOFF_KEY));
      sessionStore?.setItem(STARTUP_HOME_ONCE_KEY, "1");
    } catch {
      // Navigation type still protects refresh when storage is disabled.
    }

    const decision = decideStartupHomeLaunch({
      pathname: currentUrl().pathname,
      docked: docked(),
      seen,
      switching,
      navType: getNavType(),
    });
    launchDecision = decision;
    active = decision.active;
    if (active) {
      root.setAttribute("data-laolao-startup-home", "1");
    }
    remember();
    bindListeners();

    if (active) {
      const splash = doc.getElementById("laolao-splash");
      if (!splash) {
        ready = true;
      }
      mount();
      if (
        splash &&
        (splash.classList.contains("is-fx-leaving") || splash.classList.contains("is-leaving"))
      ) {
        prepareReveal();
      }
    }
    return decision;
  };

  const destroy = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    leave();
    for (const timer of activeTimers) {
      win.clearTimeout(timer);
    }
    activeTimers.clear();
    while (disposers.length > 0) {
      disposers.pop()?.();
    }
  };

  return {
    get active() {
      return active;
    },
    get busy() {
      return busy;
    },
    start,
    mount,
    enter,
    leave,
    dismiss: leave,
    prepareReveal,
    materialize,
    openSession,
    sendFromHome,
    delegateNativeSend,
    refreshRecent: () => {
      recent.clear();
      schedule();
    },
    getStatus: () => ({
      active,
      busy,
      ready,
      started,
      launchDecision,
      mode: currentMode(),
      sessionKey: currentSessionKey(),
      draft: draft ? { key: draft.key, state: draft.state, mode: draft.mode } : null,
    }),
    destroy,
  };
}
