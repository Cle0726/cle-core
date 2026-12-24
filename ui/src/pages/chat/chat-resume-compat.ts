// The monitor is shared by all native panes. Each request leases the selected
// pane, gateway connection and session generation, never a global transport.
import { routeIdFromPath } from "../../app-route-paths.ts";
import { resolveControlUiBasePath } from "../../app/browser.ts";
import {
  applyRecentPage,
  applyRecoveryPage,
  forgetStaleResumeCursor,
  prependEarlier,
  readResumePage,
  readResumeRecoveryHistory,
  record,
  requestPaint,
  type ResumePane,
  type ResumeTarget,
} from "./chat-resume-history.ts";
import { pinkieHistoryMessageKey, userText } from "./chat-timeline.ts";

type Probe = {
  busySince: number;
  verifyAt: number;
  softResetAt: number;
  inFlight: boolean;
  checkedAt?: number;
  seededAt?: number;
  restored?: boolean;
  finalIdentity?: string;
};
const newProbe = (): Probe => ({ busySince: 0, verifyAt: 0, softResetAt: 0, inFlight: false });

type RecoverOptions = { manual?: boolean; force?: boolean };
type HistoryView = {
  browsing?: boolean;
  endKey?: string | null;
  userAnchor?: unknown;
  source?: unknown;
  sessionId?: string;
};
type Viewport = {
  follow?: (pane: ResumePane) => void;
  preserve?: (pane: ResumePane, write: () => boolean) => boolean;
};
const RECOVERY_THROTTLE_MS = 1200;

/** Only a durable receipt identifies the user's exact submission. Repeated
 * text and attachment shapes are not sufficient to remove a queued card. */
export function queueReceiptMatches(item: unknown, message: unknown): boolean {
  const runId = record(item).sendRunId;
  const row = record(message);
  const receipt =
    row.idempotencyKey ??
    record(row["__openclaw"]).idempotencyKey ??
    record(row.metadata).idempotencyKey ??
    record(row.meta).idempotencyKey;
  return (
    typeof runId === "string" &&
    Boolean(runId) &&
    String(row.role).toLowerCase() === "user" &&
    receipt === `${runId}:user`
  );
}

export function installResumeCompatibility(
  g: Record<string, unknown>,
  legacy: () => boolean,
  publishRun: (key: string, active: boolean) => void,
) {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {
      dispose: () => {},
      selected: (_key: string) => false,
      recover: async () => false,
      pruneQueue: async (_pane: unknown) => [] as string[],
      recoverQueue: async (_pane: unknown, _reason?: string) => false,
    };
  }
  let disposed = false;
  let generation = 0;
  const paging = new WeakSet<ResumePane>();
  const probes = new WeakMap<
    ResumePane,
    {
      key: string;
      generation: number;
      client: ResumeTarget["client"];
      sessionId?: string;
      attachment?: number;
      connection?: number;
      value: Probe;
    }
  >();
  const paneList = () => Array.from(document.querySelectorAll<ResumePane>("openclaw-chat-pane"));
  const activePane = () => {
    const list = paneList();
    return list.find((p) => p.active) ?? (list.length === 1 ? list[0] : undefined);
  };
  const route = () => new URLSearchParams(location.search).get("session")?.trim();
  const targetFor = (pane = activePane()): ResumeTarget | null => {
    const state = pane?.state;
    const client = state?.client;
    const key = state?.sessionKey?.trim();
    if (!pane || !state || !client || !key || !paneList().includes(pane)) {
      return null;
    }
    const selected = pane === activePane();
    const routed = route();
    const revision = generation;
    const attachment = pane.attachmentSessionGeneration;
    const connection = pane.connectionGeneration;
    const sessionId = state.currentSessionId;
    const current = () =>
      !disposed &&
      !legacy() &&
      revision === generation &&
      pane.isConnected &&
      pane.state === state &&
      state.sessionKey === key &&
      (!pane.sessionKey || pane.sessionKey === key) &&
      state.client === client &&
      state.connected &&
      pane.attachmentSessionGeneration === attachment &&
      pane.connectionGeneration === connection &&
      state.currentSessionId === sessionId &&
      (!selected || (pane === activePane() && route() === routed && (!routed || routed === key)));
    if (!current()) {
      return null;
    }
    const target = { pane, state, client, key, current };
    forgetStaleResumeCursor(target);
    return target;
  };
  const probeFor = (t: ResumeTarget) => {
    let entry = probes.get(t.pane);
    if (
      !entry ||
      entry.key !== t.key ||
      entry.sessionId !== t.state.currentSessionId ||
      entry.generation !== generation ||
      entry.attachment !== t.pane.attachmentSessionGeneration ||
      entry.connection !== t.pane.connectionGeneration ||
      entry.client !== t.client
    ) {
      entry = {
        key: t.key,
        sessionId: t.state.currentSessionId,
        generation,
        attachment: t.pane.attachmentSessionGeneration,
        connection: t.pane.connectionGeneration,
        client: t.client,
        value: newProbe(),
      };
      probes.set(t.pane, entry);
    }
    return entry.value;
  };
  const backend = async (t: ResumeTarget, key = t.key): Promise<boolean | null> => {
    try {
      const data = record(await t.client.request("sessions.list", { limit: 1000 }));
      if (!t.current() || !Array.isArray(data.sessions)) {
        return null;
      }
      const row = data.sessions.find((s) => record(s).key === key);
      const flag = record(row).hasActiveRun;
      if (typeof flag !== "boolean") {
        return null;
      }
      publishRun(key, flag);
      return flag;
    } catch {
      return null;
    }
  };
  const busy = (pane = activePane()) => {
    const state = pane?.state;
    return Boolean(
      state &&
      (state.chatRunId ||
        state.chatSending ||
        state.chatStream ||
        state.sessionsResult?.sessions.some(
          (row) => row.key === state.sessionKey && row.hasActiveRun,
        )),
    );
  };
  const visibleChatSurface = () =>
    routeIdFromPath(location.pathname, resolveControlUiBasePath(location.pathname)) === "chat" &&
    (!document.hidden ||
      [
        "data-laolao-workspace-split",
        "data-laolao-workspace-dock",
        "data-laolao-browser-workspace",
      ].some((attr) => document.documentElement.hasAttribute(attr)) ||
      new URLSearchParams(location.search).get("laolao-dock") === "1");
  const viewport = () => g["__pinkieChatViewport"] as Viewport | undefined;
  const paneForEvent = (event: Event) => {
    const panes = paneList();
    return (
      panes.find((pane) => event.composedPath().includes(pane)) ??
      (event.target instanceof Element
        ? panes.find((pane) => pane.contains(event.target as Element))
        : undefined)
    );
  };
  const followOwnSend = (pane: ResumePane) => {
    const state = pane.state;
    const sessionKey = state?.sessionKey.trim();
    if (!state || !sessionKey || (pane.sessionKey && pane.sessionKey !== sessionKey)) {
      return;
    }
    viewport()?.follow?.(pane);
    const views = g["__pinkieLegacyHistoryViews"];
    if (views instanceof Map && pane["__pinkieHistoryBrowsing"]) {
      const paneId = pane.paneId || pane.id || "main";
      let view = views.get(`${sessionKey}:${paneId}`) as HistoryView | undefined;
      if (!view) {
        const matches = [...views.entries()].filter(
          ([key, value]) =>
            typeof key === "string" &&
            key.startsWith(sessionKey + ":") &&
            record(value).source === state.chatMessages,
        );
        if (matches.length === 1) {
          view = matches[0][1] as HistoryView;
        }
      }
      if (
        view &&
        typeof view === "object" &&
        (!view.sessionId || view.sessionId === state.currentSessionId)
      ) {
        view.browsing = false;
        view.endKey = null;
        view.userAnchor = null;
        pane["__pinkieHistoryBrowsing"] = false;
        state.requestUpdate?.();
        pane.requestUpdate?.();
      }
    }
    state.chatUserNearBottom = true;
    state.chatFollowLocked = false;
  };
  const onSendIntent = (event: Event) => {
    if (
      disposed ||
      legacy() ||
      event.defaultPrevented ||
      !visibleChatSurface() ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    const pane = paneForEvent(event);
    if (!pane || busy(pane)) {
      return;
    }
    if (event.type === "keydown") {
      const key = event as KeyboardEvent;
      if (
        key.key !== "Enter" ||
        key.shiftKey ||
        key.altKey ||
        key.isComposing ||
        key.keyCode === 229
      ) {
        return;
      }
      const input = event.target.closest<HTMLTextAreaElement>(
        ".agent-chat__composer-combobox textarea",
      );
      if (
        !input?.value.trim() ||
        input.disabled ||
        input.getAttribute("aria-activedescendant") ||
        (input.getAttribute("aria-keyshortcuts") === "Control+Enter Meta+Enter" &&
          !key.ctrlKey &&
          !key.metaKey)
      ) {
        return;
      }
    } else {
      const mouse = event as MouseEvent;
      if (mouse.button !== 0 || mouse.altKey || mouse.ctrlKey || mouse.metaKey || mouse.shiftKey) {
        return;
      }
      const button = event.target.closest<HTMLButtonElement>(".chat-send-btn");
      if (
        !button ||
        button.disabled ||
        button.hasAttribute("disabled") ||
        ["stop", "voice", "laolao-dictation", "queue"].some((kind) =>
          button.classList.contains(`chat-send-btn--${kind}`),
        ) ||
        !/send|发送/i.test(button.getAttribute("aria-label") ?? "")
      ) {
        return;
      }
    }
    followOwnSend(pane);
  };

  const clearBusy = (t: ResumeTarget) => {
    if (!t.current() || !busy(t.pane)) {
      return false;
    }
    const state = t.state;
    state.chatRunId = null;
    state.chatSending = false;
    state.chatStream = null;
    state.chatStreamStartedAt = null;
    state.chatRunStatus = null;
    if (state.sessionsResult) {
      state.sessionsResult = {
        ...state.sessionsResult,
        sessions: state.sessionsResult.sessions.map((row) =>
          row.key === t.key && row.hasActiveRun
            ? Object.assign({}, row, {
                hasActiveRun: false,
                status: row.status === "failed" ? "failed" : "done",
              })
            : row,
        ),
      };
    }
    requestPaint(t);
    return true;
  };
  const unchangedRun = (t: ResumeTarget) => {
    const { chatRunId, chatSending, chatStream, chatRunStatus, chatMessages } = t.state;
    return () =>
      t.current() &&
      t.state.chatRunId === chatRunId &&
      t.state.chatSending === chatSending &&
      t.state.chatStream === chatStream &&
      t.state.chatRunStatus === chatRunStatus &&
      t.state.chatMessages === chatMessages;
  };
  const freshRun = (t: ResumeTarget) => {
    const at = t.state.chatRunStatus?.occurredAt;
    return Boolean(at && Date.now() - at < 10_000);
  };
  // The stock pane fetches its tail without offset=0, so startup may not
  // report a cursor. Discover the server cursor rather than guessing from the
  // number of rendered rows. This also enables the Lit earlier-history button
  // on a quiet/active thread that never receives a terminal event.
  const seedCursor = async (t: ResumeTarget) => {
    const present = t.state.chatMessages;
    const page = await readResumePage(t, 0);
    if (
      !page ||
      !t.current() ||
      present !== t.state.chatMessages ||
      t.state.chatHistoryPagination
    ) {
      return;
    }
    applyRecentPage(t, page);
  };
  const readEarlier = async (pane?: ResumePane) => {
    const t = targetFor(pane);
    if (!t || paging.has(t.pane) || t.pane.loadingOlder || t.state.chatLoading) {
      return false;
    }
    paging.add(t.pane);
    try {
      if (!t.state.chatHistoryPagination) {
        await seedCursor(t);
      }
      return t.current() && (await prependEarlier(t));
    } catch {
      return false;
    } finally {
      paging.delete(t.pane);
    }
  };
  const historyStatus = () => {
    const t = targetFor();
    if (!t) {
      return null;
    }
    const p = t.state.chatHistoryPagination;
    const count = t.state.chatMessages.length;
    return {
      sessionKey: t.key,
      sessionId: t.state.currentSessionId,
      loadedCount: count,
      visibleCount: count,
      ...(p ? { totalMessages: p.totalMessages, pagination: { ...p } } : {}),
    };
  };

  // An exact idle row alone doesn't prove that an old assistant tail is the
  // user's latest answer. Also compare the local transcript and recheck idle
  // after reading chat.history. Recovery never sends, cancels or retries a run.
  const recoveries = new WeakMap<
    ResumePane,
    { target: ResumeTarget; at: number; pending: boolean; promise: Promise<boolean> }
  >();
  const recoverPane = (pane: ResumePane, reason: string, options: RecoverOptions) => {
    const t = targetFor(pane);
    if (
      !t ||
      !visibleChatSurface() ||
      t.state.chatLoading ||
      pane.loadingOlder ||
      paging.has(pane) ||
      busy(pane)
    ) {
      return Promise.resolve(false);
    }
    const prior = recoveries.get(pane);
    const sameLease = prior?.target.key === t.key && prior.target.current();
    if (sameLease && prior.pending) {
      return prior.promise;
    }
    const now = Date.now();
    // A force wake coalesces just like an automatic wake. Only explicit manual
    // requests skip the cooldown, and even those must not overwrite a live run.
    if (sameLease && !options.manual && now - prior.at < RECOVERY_THROTTLE_MS) {
      return Promise.resolve(false);
    }
    const probe = probeFor(t);
    if (probe.inFlight) {
      return Promise.resolve(false);
    }
    probe.inFlight = true;
    const live = unchangedRun(t);
    const recovery = { target: t, at: now, pending: true, promise: Promise.resolve(false) };
    recoveries.set(pane, recovery);
    const valid = () =>
      visibleChatSurface() &&
      live() &&
      recoveries.get(pane) === recovery &&
      !pane.loadingOlder &&
      !t.state.chatLoading &&
      !paging.has(pane) &&
      !busy(pane);
    recovery.promise = (async () => {
      try {
        const recent = await readResumeRecoveryHistory({ ...t, current: valid });
        if (!recent || !valid()) {
          return false;
        }
        const view = viewport();
        const previous = t.state.chatMessages;
        const restored = applyRecoveryPage(
          { ...t, current: valid },
          recent,
          view?.preserve?.bind(view),
        );
        if (!restored) {
          return false;
        }
        // An older-history browser must not be snapped to the latest answer.
        if (
          previous !== t.state.chatMessages &&
          !pane["__pinkieHistoryBrowsing"] &&
          t.state.chatUserNearBottom === true &&
          !t.state.chatFollowLocked
        ) {
          t.state.scrollToBottom?.({ smooth: false });
        }
        window.dispatchEvent(
          new CustomEvent("pinkie:session-resynced", {
            detail: { sessionKey: t.key, reason },
          }),
        );
        return true;
      } catch {
        return false;
      } finally {
        probe.inFlight = false;
        recovery.pending = false;
      }
    })();
    return recovery.promise;
  };
  const recover = async (reason = "unknown", options: RecoverOptions = {}) => {
    if (
      disposed ||
      legacy() ||
      !visibleChatSurface() ||
      g["__laolaoRecoverCurrentChat"] !== recover
    ) {
      return false;
    }
    const results = await Promise.all(paneList().map((pane) => recoverPane(pane, reason, options)));
    return results.some(Boolean);
  };

  const reconcile = async (t: ResumeTarget | null, selected = false) => {
    if (!t || t.state.chatLoading || t.pane.loadingOlder || paging.has(t.pane)) {
      return false;
    }
    const probe = probeFor(t);
    const now = Date.now();
    if (
      probe.inFlight ||
      (!selected && probe.checkedAt !== undefined && now - probe.checkedAt < 5000)
    ) {
      return false;
    }
    probe.inFlight = true;
    probe.checkedAt = now;
    const live = unchangedRun(t);
    try {
      const running = await backend(t);
      if (!live() || running == null) {
        return false;
      }
      // A selected active run may still need history for its missing user
      // head. Only prepend persisted history; do not clear live stream fields.
      if (running && !selected) {
        return false;
      }
      const recent = await readResumePage(t, 0);
      if (!recent || !live() || paging.has(t.pane)) {
        return false;
      }
      if (running) {
        applyRecentPage(t, recent);
        return false;
      }
      const final = record(recent.messages.at(-1));
      const terminal =
        final.role === "assistant" &&
        !["toolUse", "tool_use", "tool_calls"].includes(String(final.stopReason)) &&
        Boolean(userText(final).trim());
      if (!terminal && !selected) {
        // Even an idle/nonterminal transcript may have older pages. Never
        // publish a cursor for a tail not present in this pane.
        if (
          !t.state.chatHistoryPagination &&
          recent.messages.some(
            (m) =>
              pinkieHistoryMessageKey(m) === pinkieHistoryMessageKey(t.state.chatMessages.at(-1)),
          )
        ) {
          applyRecentPage(t, recent);
        }
        return false;
      }
      if (freshRun(t) || (await backend(t)) !== false || !live() || paging.has(t.pane)) {
        return false;
      }
      const old = t.state.chatMessages.at(-1);
      // A deliberate sidebar selection can repair an already-selected pane
      // that is still displaying another session's assistant. Never evict an
      // unmatched local user send merely because the backend is currently idle.
      const replaceDisjoint = selected && record(old).role === "assistant";
      if (
        !replaceDisjoint &&
        old &&
        !recent.messages.some(
          (row) => pinkieHistoryMessageKey(row) === pinkieHistoryMessageKey(old),
        )
      ) {
        return false;
      }
      const changed = applyRecentPage(t, recent, replaceDisjoint);
      const released = clearBusy(t);
      const staleTools =
        terminal && Boolean(t.state.chatToolMessages?.length || t.state.chatStreamSegments?.length);
      if (staleTools) {
        t.state.resetToolStream?.();
        t.state.chatToolMessages = [];
        t.state.chatStreamSegments = [];
        requestPaint(t);
      }
      probe.restored = changed || released || staleTools;
      if (terminal) {
        probe.finalIdentity = pinkieHistoryMessageKey(final);
      }
      return probe.restored;
    } catch {
      return false;
    } finally {
      probe.inFlight = false;
    }
  };
  const enabled = () => {
    try {
      return localStorage.getItem("laolao:stale-busy-reconcile") !== "off";
    } catch {
      return true;
    }
  };
  const stale = async (queued = false) => {
    const t = targetFor();
    if (!t || !enabled()) {
      return false;
    }
    const probe = probeFor(t);
    const now = Date.now();
    if (!busy(t.pane)) {
      probe.busySince = 0;
      return false;
    }
    if (probe.inFlight || freshRun(t) || t.state.chatLoading) {
      return false;
    }
    if (queued) {
      if (!t.state.chatRunId || !t.state.chatQueue?.some((item) => !item.localCommandName)) {
        return false;
      }
    } else {
      if (!probe.busySince) {
        probe.busySince = now;
      }
      if (now - probe.busySince < 25000 || (probe.verifyAt && now - probe.verifyAt < 20000)) {
        return false;
      }
    }
    probe.verifyAt = now;
    probe.inFlight = true;
    const live = unchangedRun(t);
    try {
      if ((await backend(t)) !== false || !live() || freshRun(t)) {
        return false;
      }
      const changed = clearBusy(t);
      if (changed) {
        probe.softResetAt = now;
        window.dispatchEvent(
          new CustomEvent("pinkie:stale-busy-reset", {
            detail: { touched: true, sessionKey: t.key },
          }),
        );
      }
      return changed;
    } finally {
      probe.inFlight = false;
    }
  };

  const queueChecks = new WeakMap<
    ResumePane,
    {
      target: ResumeTarget;
      promise: Promise<string[]>;
    }
  >();
  const pruneQueue = async (pane: unknown): Promise<string[]> => {
    if (!(pane instanceof HTMLElement)) {
      return [];
    }
    const t = targetFor(pane as ResumePane);
    if (!t || !t.state.removeQueuedMessage) {
      return [];
    }
    const existing = queueChecks.get(t.pane);
    if (existing?.target.current()) {
      return existing.promise;
    }
    const candidates = [...(t.state.chatQueue ?? [])].filter(
      (item) =>
        item.id &&
        item.sendRunId &&
        !item.localCommandName &&
        (!item.sessionKey || item.sessionKey === t.key),
    );
    if (!candidates.length) {
      return [];
    }
    const promise = (async () => {
      const removed: string[] = [];
      try {
        const page = await readResumeRecoveryHistory(t);
        if (
          !page ||
          !t.current() ||
          !t.state.currentSessionId ||
          page.pagination.sessionId !== t.state.currentSessionId
        ) {
          return removed;
        }
        for (const item of candidates) {
          if (!t.current()) {
            break;
          }
          const queue = t.state.chatQueue ?? [];
          if (
            !item.id ||
            !queue.includes(item) ||
            queue.filter((row) => row.id === item.id || row.sendRunId === item.sendRunId).length !==
              1 ||
            !page.messages.some((message) => queueReceiptMatches(item, message))
          ) {
            continue;
          }
          await t.state.removeQueuedMessage?.(item.id);
          if (!t.current()) {
            break;
          }
          if (!(t.state.chatQueue ?? []).some((row) => row.id === item.id)) {
            removed.push(item.id);
          }
        }
      } catch {
        // Missing or ambiguous evidence leaves cards recoverable.
      }
      return removed;
    })();
    const lease = { target: t, promise };
    queueChecks.set(t.pane, lease);
    try {
      return await promise;
    } finally {
      if (queueChecks.get(t.pane) === lease) {
        queueChecks.delete(t.pane);
      }
    }
  };
  const queueRecoveryTasks = new WeakMap<ResumePane, Promise<boolean>>();
  const recoverQueue = async (pane: unknown, _reason?: string): Promise<boolean> => {
    const target = typeof pane === "string" || pane == null ? activePane() : pane;
    if (!(target instanceof HTMLElement)) {
      return false;
    }
    const t = targetFor(target as ResumePane);
    if (!t) {
      return false;
    }
    const previous = queueRecoveryTasks.get(t.pane);
    if (previous) {
      return previous;
    }
    const task = (async () => {
      const removed = await pruneQueue(t.pane);
      const idle = () => t.current() && !busy(t.pane) && !t.state.chatLoading;
      if (!idle() || !t.state.retryQueuedChatMessage) {
        return removed.length > 0;
      }
      // Only native cards demonstrably never sent may be advanced from the
      // recovery hook. Unknown delivery, active run IDs and failed receipts
      // remain untouched. Native retry retains the original idempotency key.
      const candidate = (t.state.chatQueue ?? []).find(
        (item) =>
          item.id &&
          item.sendRunId &&
          item.sessionKey === t.key &&
          item.sendAttempts === 0 &&
          !item.sendState &&
          !item.pendingRunId &&
          !item.localCommandName &&
          item.kind !== "steered" &&
          item.queueMode !== "steer" &&
          !item.sendRequestStartedAtMs,
      );
      if (!candidate?.id) {
        return removed.length > 0;
      }
      try {
        if ((await backend(t)) !== false || !idle()) {
          return removed.length > 0;
        }
        const recent = await readResumeRecoveryHistory(t);
        if (
          !recent ||
          !idle() ||
          !t.state.currentSessionId ||
          recent.pagination.sessionId !== t.state.currentSessionId ||
          recent.messages.some((message) => queueReceiptMatches(candidate, message))
        ) {
          return removed.length > 0;
        }
        if ((await backend(t)) !== false || !idle()) {
          return removed.length > 0;
        }
        const queue = t.state.chatQueue ?? [];
        if (
          !queue.includes(candidate) ||
          queue.filter((item) => item.id === candidate.id || item.sendRunId === candidate.sendRunId)
            .length !== 1
        ) {
          return removed.length > 0;
        }
        await t.state.retryQueuedChatMessage(candidate.id);
        return true;
      } catch {
        return removed.length > 0;
      }
    })();
    queueRecoveryTasks.set(t.pane, task);
    try {
      return await task;
    } finally {
      if (queueRecoveryTasks.get(t.pane) === task) {
        queueRecoveryTasks.delete(t.pane);
      }
    }
  };

  const syncSelected = async (key: string) => {
    if (typeof key !== "string" || !key.trim() || disposed || legacy()) {
      return false;
    }
    const revision = ++generation;
    for (let i = 0; i < 10; i++) {
      if (revision !== generation || disposed || legacy()) {
        return false;
      }
      const t = targetFor();
      if (t?.key === key && !t.state.chatLoading) {
        return reconcile(t, true);
      }
      if (i < 9) {
        await new Promise<void>((done) => {
          setTimeout(done, 200);
        });
      }
    }
    return false;
  };
  const bindings: Record<string, unknown> = {
    __laolaoRecoverCurrentChat: recover,
    __laolaoLoadEarlierHistory: readEarlier,
    __laolaoHistoryStatus: historyStatus,
    __laolaoSyncSelectedSession: syncSelected,
    __laolaoTerminalSync: {
      reconcile: () => reconcile(targetFor()),
      status: () => {
        const t = targetFor();
        const p = t && probeFor(t);
        return p?.checkedAt === undefined
          ? null
          : {
              checkedAt: p.checkedAt,
              restored: p.restored ?? false,
              finalIdentity: p.finalIdentity,
            };
      },
    },
    __laolaoStaleBusy: {
      reconcile: () => stale(),
      reconcileQueued: () => stale(true),
      forceIdle: () => {
        const t = targetFor();
        return t ? clearBusy(t) : false;
      },
      isBusy: busy,
      backendHasActiveRun: (key?: string) => {
        const t = targetFor();
        return t ? backend(t, key ?? t.key) : Promise.resolve(null);
      },
      state: () => {
        const t = targetFor();
        return { ...(t && probeFor(t)), enabled: enabled(), lastForcedReloadAt: 0 };
      },
      candidates: () => {
        const t = targetFor();
        return t
          ? [
              {
                owner: t.pane.tagName,
                hasRunId: "chatRunId" in t.state,
                hasSending: "chatSending" in t.state,
                hasRunStatus: "chatRunStatus" in t.state,
                hasStream: "chatStream" in t.state,
                hasSessionsResult: Array.isArray(t.state.sessionsResult?.sessions),
              },
            ]
          : [];
      },
    },
  };
  const installed = Object.entries(bindings).filter(([key]) => g[key] === undefined);
  for (const [key, value] of installed) {
    g[key] = value;
  }
  const onEarlier = (e: Event) => {
    if (g["__laolaoLoadEarlierHistory"] !== readEarlier) {
      return;
    }
    const { pane, sessionKey } =
      (e as CustomEvent<{ pane?: ResumePane; sessionKey?: string }>).detail ?? {};
    const match =
      pane ??
      (sessionKey ? paneList().find((p) => p.state?.sessionKey === sessionKey) : activePane());
    if (match && (!sessionKey || match.state?.sessionKey === sessionKey)) {
      void readEarlier(match);
    }
  };
  const invalidate = () => {
    generation++;
  };
  document.addEventListener("pointerdown", onSendIntent, true);
  document.addEventListener("click", onSendIntent, true);
  document.addEventListener("keydown", onSendIntent, true);
  window.addEventListener("pinkie:load-earlier-history", onEarlier);
  window.addEventListener("pinkie:session-selected", invalidate, true);
  window.addEventListener("laolao:mode-session-handoff", invalidate, true);
  const timer = window.setInterval(() => {
    if (document.hidden || legacy()) {
      return;
    }
    const t = targetFor();
    if (!t || t.state.chatLoading || paging.has(t.pane)) {
      return;
    }
    const probe = probeFor(t);
    if (
      !t.state.chatHistoryPagination &&
      (probe.seededAt === undefined || Date.now() - probe.seededAt >= 30000) &&
      g["__laolaoLoadEarlierHistory"] === readEarlier
    ) {
      probe.seededAt = Date.now();
      paging.add(t.pane);
      void seedCursor(t)
        .catch(() => {})
        .finally(() => {
          paging.delete(t.pane);
        });
    }
    // Observe the busy window before a terminal probe takes the in-flight lock.
    if (
      g["__laolaoStaleBusy"] === bindings["__laolaoStaleBusy"] &&
      g["__laolaoTerminalSync"] === bindings["__laolaoTerminalSync"]
    ) {
      void stale().then(() => reconcile(targetFor()));
    }
  }, 5000);
  const dispose = () => {
    disposed = true;
    generation++;
    window.clearInterval(timer);
    document.removeEventListener("pointerdown", onSendIntent, true);
    document.removeEventListener("click", onSendIntent, true);
    document.removeEventListener("keydown", onSendIntent, true);
    window.removeEventListener("pinkie:load-earlier-history", onEarlier);
    window.removeEventListener("pinkie:session-selected", invalidate, true);
    window.removeEventListener("laolao:mode-session-handoff", invalidate, true);
    for (const [key, value] of installed) {
      if (g[key] === value) {
        delete g[key];
      }
    }
  };
  return {
    dispose,
    recover,
    pruneQueue,
    recoverQueue,
    selected: (key: string) => {
      if (g["__laolaoSyncSelectedSession"] !== syncSelected || !activePane() || legacy()) {
        return false;
      }
      void syncSelected(key);
      return true;
    },
  };
}
