/**
 * K6-9 session-board view layer.
 *
 * Renders the {@link SessionBoardView} produced by the pure engine
 * (`session-board-data.ts`) as Lit templates: the sidebar "在跑 N" pill text,
 * the slide-out panel list, and the Metre "全部会话" list. Ported 1:1 from the
 * legacy `laolao-session-board.js` UI file (same copy, same row markup, same
 * `pk-sb-*` class names so the migrated stylesheet matches pixel for pixel).
 *
 * Pure: no timers, no gateway access, no global state. The same rows, skin and
 * clock always render the same markup.
 */
import { html, nothing, type TemplateResult } from "lit";
import type {
  SessionBoardRow,
  SessionBoardState,
  SessionBoardTopRow,
  SessionBoardView,
} from "./session-board-data.ts";

export type SessionBoardSkin = "pinkie" | "metre";

export const SESSION_BOARD_MAX_ROWS = 12;
const MAX_KIDS = 10;
const MAX_RECENT = 5;

const STATE_TEXT: Record<SessionBoardSkin, Record<SessionBoardState, string>> = {
  pinkie: {
    ask: "碧琪在等你点头…",
    run: "碧琪在抛气球干活…",
    queued: "排队中",
    error: "出错了",
    done: "完成啦！",
  },
  metre: { ask: "等你确认", run: "在处理", queued: "排队中", error: "出错", done: "完成" },
};
const STICKER: Record<SessionBoardState, string> = {
  ask: "asking",
  run: "working",
  queued: "thinking",
  error: "oops",
  done: "done",
};
const EMPTY_TEXT: Record<SessionBoardSkin, string> = {
  pinkie: "现在没有在跑的会话",
  metre: "这一声部还没开始",
};

export interface SessionBoardRowContext {
  skin: SessionBoardSkin;
  now: number;
  offline?: boolean;
  child?: boolean;
  /** Mode the user is in; rows from another mode show a "会切到" hint. */
  cross?: string;
  /** Row keys whose detail drawer is open. */
  detailOpen?: ReadonlySet<string>;
  /** Cost text per row key, filled in after `sessions.usage` returns. */
  costs?: ReadonlyMap<string, string>;
}

/** "不到 1 分" / "N 分" / "H 时 M 分", prefixed "至少 " when the start is estimated. */
export function formatSessionBoardElapsed(
  row: Pick<SessionBoardRow, "since" | "sinceEstimated">,
  now: number,
): string {
  if (!row.since || !(now >= row.since)) {
    return "";
  }
  const min = Math.floor((now - row.since) / 60_000);
  const text =
    min < 1 ? "不到 1 分" : min < 60 ? `${min} 分` : `${Math.floor(min / 60)} 时 ${min % 60} 分`;
  return row.sinceEstimated ? `至少 ${text}` : text;
}

export function sessionBoardDoingText(
  row: Pick<SessionBoardRow, "state" | "doing">,
  skin: SessionBoardSkin,
  offline: boolean,
): string {
  if (offline && (row.state === "run" || row.state === "queued" || row.state === "ask")) {
    return "断线前在跑";
  }
  // The engine also writes "在跑" for queued rows: only a bare "在跑" is rewritten by state.
  if (row.state === "queued" && (!row.doing || row.doing === "在跑")) {
    return STATE_TEXT[skin].queued;
  }
  return row.doing || STATE_TEXT[skin][row.state] || "";
}

/** One-line summary shown in the panel header, the Metre list and the pill tooltip. */
export function summarizeSessionBoard(
  view: Pick<SessionBoardView, "rows" | "running"> | null | undefined,
  skin: SessionBoardSkin,
): string {
  const rows = view?.rows ?? [];
  const ask = rows.filter((r) => r.state === "ask").length;
  const run = view?.running ?? rows.filter((r) => r.state === "run" || r.state === "queued").length;
  if (skin === "metre") {
    return ask ? `等你（${ask}）` : run ? `${run} 个声部在奏` : "休止";
  }
  return ask ? `${ask} 个在等你点头` : run ? `${run} 个在跑` : "都歇着呢";
}

function usageBar(row: SessionBoardRow, skin: SessionBoardSkin) {
  if (!(Number(row.contextTokens) > 0) || !(Number(row.tokens) >= 0)) {
    return nothing;
  }
  const pct = Math.min(100, Math.round((Number(row.tokens) / Number(row.contextTokens)) * 100));
  return html`<span
    class="pk-sb-use${row.over ? " is-over" : ""}"
    title=${`上下文 ${row.tokens} / ${row.contextTokens}`}
    data-skin=${skin}
    ><i style=${`width:${pct}%`}></i
  ></span>`;
}

function lead(row: SessionBoardRow, skin: SessionBoardSkin, offline: boolean) {
  if (skin === "pinkie") {
    return html`<img
      class="pk-sb-sticker"
      src=${`/laolao-pinkie-status-${STICKER[row.state] || "thinking"}.png`}
      alt=""
    />`;
  }
  const lit = !offline && (row.state === "run" || row.state === "ask") ? "1" : "0";
  return html`<i class="pk-sb-lamp" data-lit=${lit} aria-hidden="true"></i>`;
}

function detailRows(row: SessionBoardRow, cost: string) {
  const bits: Array<[string, string]> = [
    ["标题", row.title],
    ["模型", row.model],
    ["开始", row.since ? new Date(row.since).toLocaleTimeString() : ""],
    [
      "令牌",
      row.tokens != null
        ? `${row.tokens}${row.contextTokens ? ` / ${row.contextTokens}` : ""}`
        : "",
    ],
    ["最近工具", (row.tools || []).slice(-3).join("、")],
  ];
  return html`<li class="pk-sb-detail-row">
    <dl class="pk-sb-detail">
      ${bits
        .filter(([, value]) => value)
        .map(
          ([label, value]) =>
            html`<dt>${label}</dt>
              <dd>${value}</dd>`,
        )}
      <dt>花费</dt>
      <dd data-sb-cost>${cost}</dd>
    </dl>
  </li>`;
}

/** One row, plus its detail drawer and (for a top row) its expanded child rows. */
export function renderSessionBoardRow(
  row: SessionBoardRow | SessionBoardTopRow,
  ctx: SessionBoardRowContext,
  position = "会话",
): TemplateResult {
  const { skin, now, child = false, cross = "" } = ctx;
  const offline = Boolean(ctx.offline);
  const hint =
    cross && row.mode && row.mode !== cross ? `会切到「${row.modeLabel || row.mode}」` : nothing;
  const top = !child ? (row as SessionBoardTopRow) : null;
  const childRows = top?.children ?? [];
  const kidCount = childRows.length + (top?.childMore ?? 0);
  const doing = sessionBoardDoingText(row, skin, offline);
  const elapsed = formatSessionBoardElapsed(row, now);
  const detailOpen = Boolean(ctx.detailOpen?.has(row.key));
  // Disambiguate equal titles by visible position, never by a session identifier.
  const title = skin === "metre" ? row.title?.trim() : "";
  const spokenTitle = title && title !== row.key ? title : "新会话";
  const owner = `${position}「${spokenTitle}」`;
  const kidText = childRows.length ? `另有 ${kidCount} 个分身在跑` : "";
  // Keep nested action names out of the option name when arrow keys focus the row.
  const summary =
    skin === "metre"
      ? [row.modeLabel, spokenTitle, doing, elapsed, kidText, position].filter(Boolean).join(" ")
      : nothing;
  const kids =
    top && childRows.length
      ? html`<button
          type="button"
          class="pk-sb-kids"
          data-sb-kids=${row.key}
          aria-expanded=${String(Boolean(top.expanded))}
          aria-label=${skin === "metre"
            ? `${kidText}，${top.expanded ? "收起" : "展开"}${owner}的分身`
            : nothing}
        >
          另有 ${kidCount} 个分身在跑
        </button>`
      : nothing;
  const expandedKids =
    top && top.expanded && childRows.length
      ? html`${childRows
          .slice(0, MAX_KIDS)
          .map((kid, i) =>
            renderSessionBoardRow(kid, { ...ctx, child: true }, `${position} 的分身 ${i + 1}`),
          )}${kidCount - Math.min(childRows.length, MAX_KIDS) > 0
          ? html`<li class="pk-sb-kid-more">
              还有 ${kidCount - Math.min(childRows.length, MAX_KIDS)} 个
            </li>`
          : nothing}`
      : nothing;
  return html`<li
      class="pk-sb-row${child ? " is-child" : ""}"
      data-sb-key=${row.key}
      data-state=${row.state}
      data-offline=${offline ? "1" : nothing}
      role="option"
      aria-label=${summary}
      tabindex="-1"
      title=${hint}
    >
      ${lead(row, skin, offline)}<span class="pk-sb-mode">${row.modeLabel || ""}</span>
      <span class="pk-sb-title">${row.title || "新会话"}</span>
      <span class="pk-sb-doing" title=${doing}>${doing}</span>
      <span class="pk-sb-time">${elapsed}</span>${usageBar(row, skin)}
      <button
        type="button"
        class="pk-sb-more"
        data-sb-expand=${row.key}
        aria-expanded=${String(detailOpen)}
        aria-label=${skin === "metre" ? `${detailOpen ? "收起" : "展开"}${owner}的详情` : "展开"}
      >
        ›
      </button>
      ${kids}
    </li>
    ${detailOpen ? detailRows(row, ctx.costs?.get(row.key) ?? "读取中…") : nothing} ${expandedKids}`;
}

export interface SessionBoardListOptions extends Omit<SessionBoardRowContext, "offline" | "child"> {
  /** Metre only: show every row instead of the first {@link SESSION_BOARD_MAX_ROWS}. */
  unfolded?: boolean;
  /** Pinkie panel only: the "还有 N 个在跑" button already expanded the list. */
  expandedPanel?: boolean;
}

/** The whole board body: running list, "刚做完" list, empty state, offline notice. */
export function renderSessionBoardList(
  view: SessionBoardView | null | undefined,
  options: SessionBoardListOptions,
): TemplateResult {
  const { skin, unfolded = false } = options;
  const v =
    view ?? ({ rows: [], more: 0, recent: [], offline: false, running: 0 } as SessionBoardView);
  const allRows = v.rows ?? [];
  const showAll = (unfolded && skin === "metre") || Boolean(options.expandedPanel);
  const rows = showAll ? allRows : allRows.slice(0, SESSION_BOARD_MAX_ROWS);
  const more = (v.more || 0) + Math.max(0, allRows.length - SESSION_BOARD_MAX_ROWS);
  const recent = (v.recent ?? []).slice(0, MAX_RECENT);
  if (!rows.length && !recent.length) {
    const art =
      skin === "pinkie"
        ? html`<img class="pk-sb-empty-art" src="/laolao-pinkie-status-done.png" alt="" />`
        : html`<i class="pk-sb-lamp" data-lit="0" aria-hidden="true"></i>`;
    return html`<div class="pk-sb-empty" data-skin=${skin}>
      ${art}
      <p>${EMPTY_TEXT[skin]}</p>
    </div>`;
  }
  const ctx: SessionBoardRowContext = {
    skin,
    now: options.now,
    offline: Boolean(v.offline),
    cross: options.cross,
    detailOpen: options.detailOpen,
    costs: options.costs,
  };
  const foldLabel = skin === "metre" && unfolded ? "收起" : `还有 ${more} 个在跑`;
  const fold =
    (more && !(showAll && skin !== "metre")) || (unfolded && rows.length > SESSION_BOARD_MAX_ROWS)
      ? html`<li class="pk-sb-fold">
          <button
            type="button"
            data-sb-fold
            aria-expanded=${skin === "metre" ? String(unfolded) : nothing}
            aria-label=${skin === "metre"
              ? `${foldLabel}，${unfolded ? `显示前 ${SESSION_BOARD_MAX_ROWS} 个会话` : "展开全部会话"}`
              : nothing}
          >
            ${foldLabel}
          </button>
        </li>`
      : nothing;
  return html`${v.offline
      ? html`<p class="pk-sb-offline" role="status">网关断了，下面是断线前的样子</p>`
      : nothing}
    <ul
      class="pk-sb-list"
      role="listbox"
      data-skin=${skin}
      aria-label=${skin === "metre" ? "当前会话" : nothing}
    >
      ${rows.map((row, i) => renderSessionBoardRow(row, ctx, `会话 ${i + 1}`))}${fold}
    </ul>
    ${recent.length
      ? html`<h4 class="pk-sb-sub">刚做完</h4>
          <ul
            class="pk-sb-list is-recent"
            role="listbox"
            data-skin=${skin}
            aria-label=${skin === "metre" ? "刚做完的会话" : nothing}
          >
            ${recent.map((row, i) => renderSessionBoardRow(row, ctx, `刚做完的会话 ${i + 1}`))}
          </ul>`
      : nothing}`;
}

/** Looks a key up in the rows, recent rows and their children. */
export function findSessionBoardRow(
  view: SessionBoardView | null | undefined,
  key: string,
): SessionBoardRow | null {
  for (const row of [...(view?.rows ?? []), ...(view?.recent ?? [])]) {
    if (row.key === key) {
      return row;
    }
    const kid = row.children?.find((c) => c.key === key);
    if (kid) {
      return kid;
    }
  }
  return null;
}

/** Cost text for the detail drawer: `$0.123`, or a fallback when unreadable. */
export function formatSessionBoardCost(cost: number | null | undefined): string {
  return cost != null && Number.isFinite(Number(cost)) ? `$${Number(cost).toFixed(3)}` : "读不到";
}
