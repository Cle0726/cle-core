/**
 * Pure status/label logic for the Metre "backstage" band, migrated from the
 * legacy laolao-metre-backstage.js injection's `describe()`, `summary()` and
 * `voiceState()` -- the three functions that injection itself already froze
 * onto `window.PinkieMetreBackstage` as its testable surface.
 *
 * Given the gateway connection, the current run's backend/page activity,
 * the queue depth, engine availability and any external-engine "voices",
 * `describe()` builds the four status chips (gateway / this-turn / queue /
 * engines) and `summary()` picks the single highest-priority line for the
 * collapsed band. `voiceState()` classifies one external-engine session
 * into the same run/wait/done/fail vocabulary the chips use.
 *
 * Zero DOM, zero timers, zero globals: no `document`/`window` access, no
 * gateway RPC, no polling. The band element, its popover, the resync
 * button, and all `pinkie:*`/`laolao:*` event wiring stay in the
 * injection -- see this module's index.ts barrel for the legacy global
 * name -> new API mapping used in the migration report.
 */

/** Chip tone for the four backstage status cells. */
export type Tone = "ok" | "off" | "wait" | "fail" | "run";

/** Classification of one external-engine "voice" session; a superset of {@link Tone} with "done" standing in for a voice that has handed its turn back. */
export type VoiceTone = "run" | "wait" | "done" | "fail";

/** The gateway socket's own connection state, as read off `window.__laolaoSidebar` by the caller. */
export interface Connection {
  online?: boolean;
  attempt?: number;
}

/** Whether the backend run this session is tracking is currently active; `null`/`undefined` input to {@link describe} means "not known yet". */
export interface BackendStatus {
  active?: boolean;
}

/** The chat pane's own activity, read off its `state` by the caller. */
export interface PageActivity {
  busy: boolean;
  writing: boolean;
}

/** External-engine (`pinkie.engines.status`) availability; `null` means not known yet. */
export interface EngineAvailability {
  enabled: boolean;
  running?: boolean;
}

/** One external-engine session's display identity plus its {@link voiceState} classification. */
export interface VoiceEntry {
  readonly tone: VoiceTone;
}

const CELL_IDS = ["gw", "run", "queue", "eng"] as const;
/** The four fixed status-cell identities `describe()` always produces, in order. */
export type CellId = (typeof CELL_IDS)[number];

/** One status chip: a tone, the full and short display text, and `title` (always equal to `full`, kept for the injection's tooltip wiring). */
export interface Cell {
  id: CellId;
  tone: Tone;
  full: string;
  short: string;
  title: string;
  /** Present (and true) only on the "run" cell while unsynced: the injection shows a resync button. */
  sync?: boolean;
  /** Present (and true) only on the "eng" cell while voices are known: the injection renders per-voice rows in the popover. */
  pop?: boolean;
}

export interface DescribeInput {
  conn: Connection | null;
  status: BackendStatus | null;
  page: PageActivity;
  queue: number;
  engines: EngineAvailability | null;
  voices: readonly VoiceEntry[];
  /** `0` means "backend/page activity has been in sync since the last check"; otherwise the timestamp (same clock as `now`) they last disagreed. */
  since: number;
  now: number;
  /** True for a short window right after backend/page activity re-synced, so the band can say so once. */
  aligned?: boolean;
}

export interface DescribeResult {
  cells: Cell[];
  unsynced: boolean;
  voices: readonly VoiceEntry[];
}

// Backend/page activity disagreeing for less than this is normal transit
// lag (a chat.history round trip, a gateway event in flight), not a real
// desync worth flagging.
const UNSYNC_MS = 3000;

/**
 * Builds the four backstage status chips (gateway, this-turn, queue,
 * engines) from the current connection/run/queue/engine state. Pure: same
 * input always produces the same cells.
 */
export function describe(input: DescribeInput): DescribeResult {
  const { conn, status, page, queue, engines, voices, since, now, aligned = false } = input;

  const gw: Omit<Cell, "id" | "title"> = !conn
    ? { tone: "off", full: "网关 还不知道", short: "网关 —" }
    : conn.online
      ? { tone: "ok", full: "网关 连着", short: "网关 连着" }
      : (conn.attempt ?? 0) > 0
        ? {
            tone: "wait",
            full: `网关 重连中 · 第 ${conn.attempt} 次`,
            short: `网关 重连 ${conn.attempt}`,
          }
        : { tone: "fail", full: "网关 断了", short: "网关 断了" };

  const back = status == null ? null : Boolean(status.active);
  const pageText = page.writing ? "页面在出字" : page.busy ? "页面在等回复" : "页面停着";
  const backText = back == null ? "后台还没回话" : back ? "后台在跑" : "后台空闲";
  const unsynced = Boolean(
    back != null &&
    conn?.online !== false &&
    back !== page.busy &&
    since &&
    now - since >= UNSYNC_MS,
  );

  // The brief confirmation can outlive the matching snapshot.
  const showAligned = aligned && conn?.online === true && status?.active === page.busy;
  const run: Omit<Cell, "id" | "title"> = unsynced
    ? {
        tone: "fail",
        full: `不同步 · ${backText} · ${pageText}`,
        short: "不同步 · " + backText,
        sync: true,
      }
    : showAligned
      ? { tone: "ok", full: "本轮 已和后台对齐", short: "本轮 已对齐" }
      : {
          tone: back || page.busy ? "run" : back == null ? "off" : "ok",
          full: `本轮 ${backText} · ${pageText}`,
          short:
            "本轮 " +
            (back == null
              ? "—"
              : page.writing
                ? "出字"
                : back
                  ? "在跑"
                  : page.busy
                    ? "等回复"
                    : "空闲"),
        };

  const q: Omit<Cell, "id" | "title"> = {
    tone: queue > 0 ? "wait" : "off",
    full: `排队 ${queue}`,
    short: `排队 ${queue}`,
  };

  let eng: Omit<Cell, "id" | "title">;
  if (voices.length) {
    const count = (tone: "fail" | "wait" | "run"): number =>
      voices.filter((v) => v.tone === tone).length;
    const bits = (
      [
        ["fail", "失败"],
        ["wait", "等你"],
        ["run", "在跑"],
      ] as const
    )
      .filter(([tone]) => count(tone))
      .slice(0, 2)
      .map(([tone, word]) => `${count(tone)} ${word}`);
    eng = {
      tone: count("fail") ? "fail" : count("wait") ? "wait" : count("run") ? "run" : "ok",
      full: `引擎 ${voices.length} · ${bits.length ? bits.join(" · ") : "全部交回"}`,
      short:
        `引擎 ${voices.length}` +
        (bits.length ? " · " + (count("fail") && count("wait") ? bits.join(" · ") : bits[0]) : ""),
      pop: true,
    };
  } else {
    eng =
      engines == null
        ? { tone: "off", full: "引擎 还不知道", short: "引擎 —" }
        : !engines.enabled
          ? { tone: "off", full: "引擎 关", short: "引擎 关" }
          : engines.running === false
            ? { tone: "wait", full: "引擎 开 · 服务没在跑", short: "引擎 开" }
            : { tone: "ok", full: "引擎 开", short: "引擎 开" };
  }

  const cells: Cell[] = [
    { id: "gw", ...gw, title: gw.full },
    { id: "run", ...run, title: run.full },
    { id: "queue", ...q, title: q.full },
    { id: "eng", ...eng, title: eng.full },
  ];

  return { cells, unsynced, voices };
}

export interface SummaryInput {
  conn: Connection | null;
  cells: readonly Cell[];
  unsynced: boolean;
  voices: readonly VoiceEntry[];
}

/** The single highest-priority line for the collapsed band, plus its tone. */
export interface Summary {
  tone: Tone;
  text: string;
}

/**
 * Picks the one line the collapsed band shows, in priority order: gateway
 * offline beats everything (a stale "online" summary while actually
 * disconnected would be worse than silence); then an unsynced run; then any
 * failed or waiting-on-you voice; then a non-empty queue; then any running
 * voice; otherwise an empty (idle) summary.
 */
export function summary(input: SummaryInput): Summary {
  const { conn, cells, unsynced, voices } = input;
  const gw = cells.find((c) => c.id === "gw");
  const queue = cells.find((c) => c.id === "queue");
  if (!gw || !queue) {
    throw new Error(
      'summary(): cells must include "gw" and "queue" entries, as describe() always produces',
    );
  }
  if (conn?.online === false) {
    return { tone: gw.tone, text: gw.short };
  }
  if (unsynced) {
    return { tone: "fail", text: "不同步 · 同步" };
  }
  for (const [tone, label] of [
    ["fail", "失败"],
    ["wait", "等你"],
  ] as const) {
    const count = voices.filter((v) => v.tone === tone).length;
    if (count) {
      return { tone, text: `引擎 ${count} ${label}` };
    }
  }
  if (queue.tone === "wait") {
    return { tone: "wait", text: queue.short };
  }
  const running = voices.filter((v) => v.tone === "run").length;
  if (running) {
    return { tone: "run", text: `引擎 ${running} 在跑` };
  }
  return { tone: conn?.online ? "ok" : "off", text: "" };
}

export interface VoiceStateInput {
  state?: unknown;
  status?: unknown;
}

/**
 * Classifies one external-engine session into the run/wait/done/fail
 * vocabulary the backstage chips and popover rows use: an explicit fail
 * state/status wins, then running, then done; anything else (including an
 * empty/unrecognized status) means it's waiting on you.
 */
export function voiceState(s: VoiceStateInput): VoiceTone {
  const st = String(s.state ?? "");
  const status = String(s.status ?? "");
  if (st === "fail" || /fail|error|abort/.test(status)) {
    return "fail";
  }
  if (st === "run" || status === "running") {
    return "run";
  }
  if (st === "done" || /done|complete|ok|idle|ended/.test(status)) {
    return "done";
  }
  return "wait";
}
