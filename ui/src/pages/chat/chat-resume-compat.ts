// The monitor is shared by all native panes. Each request leases the selected
// pane, gateway connection and session generation, never a global transport.
import {
  applyRecentPage,
  forgetStaleResumeCursor,
  prependEarlier,
  readResumePage,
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

export function installResumeCompatibility(
  g: Record<string, unknown>,
  legacy: () => boolean,
  publishRun: (key: string, active: boolean) => void,
) {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { dispose: () => {}, selected: (_key: string) => false };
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
      entry.client !== t.client
    ) {
      entry = {
        key: t.key,
        sessionId: t.state.currentSessionId,
        generation,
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
    selected: (key: string) => {
      if (g["__laolaoSyncSelectedSession"] !== syncSelected || !activePane() || legacy()) {
        return false;
      }
      void syncSelected(key);
      return true;
    },
  };
}
