import {
  describeRunStatus,
  packOffline,
  recordDuration,
  unpackOffline,
  USUAL_KINDS,
  QUIET_CHECK_MS,
  type RunStatusDurations,
  type RunStatusEnded,
  type RunStatusGatewayStatus,
  type RunStatusLive,
  type RunStatusPlan,
  type RunStatusView,
} from "./run-status-describe.ts";
import { createRunStatusEventHandler, normalizeRunStatusSessionKey } from "./run-status-events.ts";
import { hasForeignRunStatusPresentation, registerLegacyRunStatus } from "./run-status-legacy.ts";
import { createRunStatusSource } from "./run-status-source.ts";

type Request = (
  method: string,
  params: { sessionKey: string } | Record<string, unknown>,
) => Promise<unknown>;
export type Entry = {
  live: RunStatusLive;
  status: RunStatusGatewayStatus | null;
  statusAt: number;
  plan: RunStatusPlan;
  ended: RunStatusEnded | null;
  phase: string;
  phaseSince: number;
  overruled: string | null;
  skipped: boolean;
  toolError: number;
};
type Options = {
  request: Request;
  onChange: () => void;
  storage?: Storage | null;
  sessionStorage?: Storage | null;
  emit?: (name: string, detail: unknown) => void;
  metre?: () => boolean;
  isActive?: () => boolean;
};

const SESSION = /^agent:(?:main|project|thinking|learning|unrestricted|metre):/;
const DURATIONS_KEY = "pinkie:run-status:durations:v1";
const OFFLINE_KEY = "pinkie:run-status:offline:v1";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function createRunStatusRuntime(options: Options) {
  const source = createRunStatusSource(options.request);
  // The desktop owner already polls the active session and loads its plan.
  // Explicit refreshes and disconnect recovery must still get fresh evidence.
  const desktopOwnsStatus = () => options.isActive?.() && hasForeignRunStatusPresentation();
  const entries = new Map<string, Entry>();
  let key = "";
  let online = true;
  let attempt = 0;
  let generation = 0;
  let inflight: Promise<void> | null = null;
  let verification: { selected: string; version: number; promise: Promise<void> } | null = null;
  let lastRefresh = 0;
  let lastCheck = 0;
  let lastViewVisible = false;
  let durations: RunStatusDurations = {};
  // Legacy direct-reader edits (the screenshot driver's synthetic samples)
  // are scoped to this selection and never saved into measured history.
  let compatibilityDurations: RunStatusDurations | undefined;
  const durationView = () => compatibilityDurations ?? durations;
  let carried: ReturnType<typeof unpackOffline> = null;
  try {
    carried = unpackOffline(options.sessionStorage?.getItem(OFFLINE_KEY));
  } catch {
    /* unavailable storage */
  }
  let disconnected: { key: string; runId: string; startedAt: number } | null = carried;
  try {
    durations = JSON.parse(options.storage?.getItem(DURATIONS_KEY) || "{}");
  } catch {
    durations = {};
  }
  const entry = (sessionKey = key): Entry => {
    let value = entries.get(sessionKey);
    if (!value) {
      value = {
        live: {},
        status: null,
        statusAt: 0,
        plan: null,
        ended: null,
        phase: "",
        phaseSince: 0,
        overruled: null,
        skipped: false,
        toolError: 0,
      };
      entries.set(sessionKey, value);
    }
    return value;
  };
  const freshGatewayStatus = (value: Entry, now: number) => {
    if (now - value.statusAt >= 15_000) {
      return null;
    }
    const status = value.status;
    if (status?.active && value.overruled !== null) {
      if (String(status.runId || "") === value.overruled) {
        return { ...status, active: false };
      }
      value.overruled = null;
    }
    return status;
  };
  const currentStatus = (value: Entry, now: number) => {
    const status = freshGatewayStatus(value, now);
    return value.skipped && status
      ? { ...status, review: { phase: "idle" }, missing: [], continuations: { tier: 0 } }
      : status;
  };
  async function refresh() {
    if (!online || !SESSION.test(key)) {
      return;
    }
    const selected = key;
    const version = generation;
    if (inflight) {
      await inflight;
      if (version === generation && key === selected) {
        return refresh();
      }
      return;
    }
    lastRefresh = Date.now();
    const job = (async () => {
      const result = await source.refresh(selected);
      if (version !== generation || !result) {
        return;
      }
      const value = entry(selected);
      value.status = result.status;
      value.statusAt = Date.now();
      if (result.plan !== undefined) {
        value.plan = result.plan;
      }
      options.onChange();
    })();
    inflight = job;
    try {
      await job;
    } finally {
      if (inflight === job) {
        inflight = null;
      }
    }
  }
  const event = createRunStatusEventHandler({
    getKey: () => key,
    entry,
    refresh,
    onChange: options.onChange,
    metre: options.metre,
  });
  function view(now = Date.now()): RunStatusView {
    if (!SESSION.test(key) || key.includes(":subagent:")) {
      lastViewVisible = false;
      legacyRegistration?.setVisible(false);
      return describeRunStatus({ now });
    }
    const value = entry();
    const status = currentStatus(value, now);
    const input = {
      now,
      live: value.live,
      status,
      plan: value.plan,
      conn: { online, attempt },
      ended: value.ended,
      durations: durationView(),
      phaseSince: value.phaseSince,
      phaseKind: value.phase,
      metre: options.metre?.() === true,
    };
    const toolWords = {
      create: "正在创建",
      write: "正在写入",
      delete: "正在删除",
      move: "正在移动",
      install: "正在安装",
      build: "正在构建",
      git: "正在提交",
      download: "正在下载",
      view: "正在看图片",
      shot: "正在截图",
      dispatch: "正在派发",
      manage: "正在整理会话",
      models: "正在看可用模型",
      memory: "正在翻项目记忆",
    };
    let result = describeRunStatus(input, toolWords);
    if (result.kind !== value.phase && result.kind !== "offline") {
      if (
        USUAL_KINDS.has(value.phase) &&
        value.phaseSince &&
        online &&
        now - value.phaseSince > 1500
      ) {
        durations = recordDuration(durations, value.phase, now - value.phaseSince);
        if (compatibilityDurations) {
          compatibilityDurations = recordDuration(
            compatibilityDurations,
            value.phase,
            now - value.phaseSince,
          );
        }
        try {
          options.storage?.setItem(DURATIONS_KEY, JSON.stringify(durations));
        } catch {
          /* unavailable storage */
        }
      }
      value.phase = result.kind;
      value.phaseSince = now;
      result = describeRunStatus({ ...input, phaseSince: now, phaseKind: result.kind }, toolWords);
    }
    // The classic fallback contains branded copy; the status bar uses neutral copy.
    if (result.kind === "ask" && result.text === "碧琪在等你点头…") {
      result = { ...result, text: "等你确认" };
    }
    if (result.kind === "interrupted") {
      result = { ...result, meta: "" };
    }
    lastViewVisible = result.visible;
    // Retain the actual model visibility for the composer; hiding that
    // state would expose its generic progress fallback behind the old bar.
    legacyRegistration?.setVisible(result.visible && !hasForeignRunStatusPresentation());
    return result;
  }
  function emitRunView(value: Entry, result: RunStatusView) {
    if (legacyRegistration && hasForeignRunStatusPresentation()) {
      return;
    }
    if (SESSION.test(key) && !key.includes(":subagent:")) {
      options.emit?.("pinkie:run-view", {
        key,
        kind: result.kind,
        sticker: result.sticker,
        tone: result.tone,
        live: {
          active: Boolean(value.live.active),
          state: value.live.state || "",
          tool: value.live.tool || "",
          toolName: value.live.toolName || "",
          toolError: value.toolError,
        },
        ended: value.ended,
      });
    }
  }
  async function verifyAlive(selected: string, version: number, isCurrent = () => true) {
    // The compatibility API must not look up another pane/session, an offline
    // gateway or a stale provider. It uses the native read-only check, never a
    // new polling owner.
    const stillCurrent = () => online && selected === key && version === generation && isCurrent();
    if (!stillCurrent() || !SESSION.test(selected) || selected.includes(":subagent:")) {
      return;
    }
    const value = entry(selected);
    const active = () => Boolean(value.live.active || currentStatus(value, Date.now())?.active);
    if (!active()) {
      return;
    }
    if (verification?.selected === selected && verification.version === version) {
      return verification.promise;
    }
    const job = (async () => {
      try {
        const agentId = selected.split(":")[1];
        const list = object(await options.request("sessions.list", { agentId, limit: 200 }));
        if (!stillCurrent() || !active() || !Array.isArray(list.sessions)) {
          return;
        }
        const row = list.sessions.map(object).find((item) => item.key === selected);
        if (
          row?.hasActiveRun !== false ||
          Date.now() - (value.live.lastEventAt || value.live.startedAt || 0) < QUIET_CHECK_MS
        ) {
          return;
        }
        value.overruled = String(value.status?.runId || "");
        value.ended = { outcome: "interrupted", at: Date.now() };
        value.live = {};
        options.onChange();
      } catch {
        /* no conclusion without evidence */
      }
    })();
    verification = { selected, version, promise: job };
    try {
      await job;
    } finally {
      if (verification?.promise === job) {
        verification = null;
      }
    }
  }
  async function recover(snapshot: { key: string; runId: string; startedAt: number }) {
    const version = generation;
    const selected = snapshot.key;
    const previousStatusAt = entry(selected).statusAt;
    await refresh();
    if (version !== generation || key !== selected) {
      return;
    }
    const value = entry(selected);
    let nativeActive: boolean | null = null;
    try {
      const list = object(
        await options.request("sessions.list", { agentId: selected.split(":")[1], limit: 200 }),
      );
      if (Array.isArray(list.sessions)) {
        const row = list.sessions.map(object).find((item) => item.key === selected);
        if (typeof row?.hasActiveRun === "boolean") {
          nativeActive = row.hasActiveRun;
        }
      }
    } catch {
      /* no conclusion without evidence */
    }
    if (version !== generation || key !== selected) {
      return;
    }
    const freshStatus = value.statusAt > previousStatusAt ? value.status : null;
    if (freshStatus?.active || nativeActive === true) {
      value.live.active = true;
      value.live.startedAt ||= snapshot.startedAt;
      value.live.runId ||= snapshot.runId;
      value.live.state ||= "thinking";
    } else if (
      nativeActive === false ||
      (freshStatus && !freshStatus.active && nativeActive !== true)
    ) {
      value.live = {};
      let text = "";
      try {
        const history = object(
          await options.request("chat.history", { sessionKey: selected, limit: 4 }),
        );
        if (Array.isArray(history.messages)) {
          const last = [...history.messages]
            .toReversed()
            .map(object)
            .find((message) => message.role === "assistant");
          if (typeof last?.content === "string") {
            text = last.content;
          } else if (Array.isArray(last?.content)) {
            text = last.content.map((part: unknown) => object(part).text || "").join("");
          }
        }
      } catch {
        /* notification can omit unavailable history */
      }
      if (version !== generation || key !== selected) {
        return;
      }
      options.emit?.("pinkie:run-recovered", {
        sessionKey: selected,
        runId: snapshot.runId || value.status?.runId || "",
        outcome: "done",
        text,
        startedAt: snapshot.startedAt,
      });
    } else {
      return;
    }
    disconnected = null;
    carried = null;
    try {
      options.sessionStorage?.removeItem(OFFLINE_KEY);
    } catch {
      /* unavailable storage */
    }
    options.onChange();
  }
  const legacyRegistration = options.isActive
    ? registerLegacyRunStatus({
        isActive: options.isActive,
        snapshot: () => {
          const value = entry();
          return {
            key,
            live: {
              active: false,
              state: "",
              startedAt: 0,
              runId: "",
              ask: null,
              bg: null,
              lastEventAt: 0,
              ...value.live,
              toolError: value.toolError,
            },
            // Keep the fresh gateway result separate from live event activity:
            // the retained Metre backstage reader combines the two itself.
            status: freshGatewayStatus(value, Date.now()),
            conn: { online, attempt },
            phase: { key, kind: value.phase, since: value.phaseSince },
            durations: durationView(),
            ended: value.ended,
          };
        },
        captureDurationEditor: () => {
          const version = generation;
          return (kind, samples) => {
            if (version !== generation) {
              return false;
            }
            const next = { ...durationView() };
            if (samples === undefined) {
              delete next[kind];
            } else {
              next[kind] = [...samples];
            }
            compatibilityDurations = next;
            options.onChange();
            return true;
          };
        },
        // Several legacy surfaces may ask for the same read at once.
        // Join a pending read rather than adding a second gateway refresh.
        refresh: () => inflight ?? refresh(),
        render: () => {
          const result = view();
          emitRunView(entry(), result);
          options.onChange();
        },
        verifyAlive: (selected, isCurrent) =>
          verifyAlive(normalizeRunStatusSessionKey(selected ?? key), generation, isCurrent),
      })
    : undefined;
  return {
    async selectSession(sessionKey: string) {
      const next = normalizeRunStatusSessionKey(sessionKey);
      if (next === key) {
        return;
      }
      generation += 1;
      source.invalidate();
      inflight = null;
      compatibilityDurations = undefined;
      key = next;
      if (carried?.key === key) {
        const live = entry().live;
        live.active = true;
        live.startedAt = carried.startedAt;
        live.runId = carried.runId;
        live.state = "thinking";
      }
      options.onChange();
      if (carried?.key === key && online) {
        await recover(carried);
      } else if (!desktopOwnsStatus()) {
        await refresh();
      }
    },
    event,
    view,
    refresh,
    /**
     * Read-only snapshot for the Metre backstage band: connection, and whether the backend
     * says the selected session's run is active (fresh `pinkie.run.status`, or a run start
     * seen on the gateway event stream). `status` is null while the backend has not answered.
     */
    backstage(now = Date.now()) {
      const conn = { online, attempt };
      if (!key) {
        return { key, conn, status: null };
      }
      const value = entry();
      const known = currentStatus(value, now);
      const live = Boolean(value.live.active);
      return {
        key,
        conn,
        status: known || live ? { active: Boolean(known?.active) || live } : null,
      };
    },
    async connection(connected: boolean) {
      if (online === connected) {
        if (!connected) {
          // Still offline: the gateway fired another disconnect notification
          // for the same outage (e.g. a failed reconnect attempt). Count it
          // without re-snapshotting the already-recorded disconnected run.
          attempt += 1;
          options.onChange();
        }
        return;
      }
      online = connected;
      const value = entry();
      if (!connected) {
        generation += 1;
        source.invalidate();
        inflight = null;
        attempt = 1;
        if (value.live.active || currentStatus(value, Date.now())?.active) {
          disconnected = {
            key,
            runId: value.live.runId || "",
            startedAt: value.live.startedAt || 0,
          };
          try {
            options.sessionStorage?.setItem(OFFLINE_KEY, packOffline(disconnected));
          } catch {
            /* unavailable storage */
          }
        }
      } else {
        attempt = 0;
        if (disconnected?.key === key) {
          await recover(disconnected);
        } else {
          await refresh();
        }
      }
      options.onChange();
    },
    tick(now = Date.now()) {
      if (desktopOwnsStatus()) {
        return;
      }
      const value = entry();
      const active = value.live.active || currentStatus(value, now)?.active;
      if (online && active && now - lastRefresh >= 3000) {
        void refresh();
      }
      if (
        online &&
        active &&
        now - lastCheck >= 15000 &&
        now - (value.live.lastEventAt || value.live.startedAt || 0) >= QUIET_CHECK_MS
      ) {
        lastCheck = now;
        void verifyAlive(key, generation);
      }
      const wasVisible = lastViewVisible;
      const result = view(now);
      emitRunView(value, result);
      if (active || result.visible || wasVisible) {
        options.onChange();
      }
    },
    async skip() {
      const selected = key;
      const value = entry();
      value.skipped = true;
      const review = object(value.status?.review);
      if (["reviewing", "fixing"].includes(String(review.phase))) {
        try {
          await options.request("pinkie.reasoning.cancel", {
            sessionKey: selected,
            requestId: review.requestId || "",
          });
        } catch {
          /* unavailable */
        }
      }
      if (object(value.status).selection && object(object(value.status).selection).workTier) {
        try {
          await options.request("pinkie.deepThink.disarm", { sessionKey: selected });
        } catch {
          /* unavailable */
        }
      }
      options.onChange();
      if (key === selected) {
        void refresh();
      }
    },
    dispose() {
      legacyRegistration?.dispose();
      generation += 1;
      source.invalidate();
    },
  };
}
