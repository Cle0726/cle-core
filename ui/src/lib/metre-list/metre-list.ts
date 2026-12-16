/**
 * Pure DOM-decoration logic for the Metre sidebar session list, migrated
 * from the legacy laolao-metre-list.js injection's `PinkieMetreList` global
 * (`decorate`, `relTime`, `refresh`) plus its two always-on listeners
 * (`pinkie:run-view`, `visibilitychange`), now behind explicit
 * `attach()` / `detach()` instead of module-load-time wiring.
 *
 * Decorates each `.session-row-host` sidebar row with a status dot (idle /
 * running / waiting / error), an unread marker, and a relative-time stamp,
 * and (on hover, via CSS) pin/rename/archive action buttons; flattens the
 * "Recent" group header into the first date row. `relTime()` and `stamp()`
 * are pure and exported standalone for unit testing; everything else lives
 * behind `createMetreList(deps)`.
 *
 * Zero globals: the legacy global reads (`window.PinkieSessionList`,
 * `window.PinkieMetreWorktree`, `window.Pinkie?.metrePeek`) are now
 * `deps.sessionStatus` / `deps.beginRename` / `deps.markWorktree` /
 * `deps.markPeek` / `deps.invalidate`. Importing this module has no side
 * effects -- the listeners and the `invalidate()` kick are wired only when
 * the caller invokes `attach()`, and undone by `detach()`.
 */

/** The three non-idle session states a row's status dot can show. */
export type SessionState = "running" | "waiting" | "error";

/** Tooltip/aria text for each {@link SessionState}. */
export const STATE: Record<SessionState, string> = {
  running: "在跑",
  waiting: "等你",
  error: "出错",
};

/** The subset of a session row's data this module reads. */
export interface RowLike {
  key: string;
  unread?: boolean;
  archived?: boolean;
  updatedAt?: number | string | null;
}

/** The host API surface `decorate()`/`row()` call back into. */
export interface PinApi {
  state?: { pins?: readonly string[] };
  togglePin?: (key: string) => void;
  archiveWithUndo?: (key: string) => void;
}

export interface MetreListDeps {
  doc: Document;
  win: Window;
  now?: () => number;
  sessionStatus?: (s: RowLike) => string;
  beginRename?: (key: string) => void;
  markWorktree?: (groups: Element) => void;
  markPeek?: (groups: Element, byKey: Map<string, RowLike>) => void;
  invalidate?: () => void;
}

export interface MetreListApi {
  decorate: (groups: Element, rows: readonly RowLike[] | null | undefined, api: PinApi) => void;
  relTime: (value: number | string | null | undefined, now?: number) => string;
  refresh: () => void;
  attach: () => void;
  detach: () => void;
}

/** Relative-time label for a row's `updatedAt`, as of `now` (ms epoch). */
export function relTime(
  value: number | string | null | undefined,
  now: number = Date.now(),
): string {
  const t = typeof value === "number" ? value : new Date(value ?? Number.NaN).getTime();
  if (!value || !Number.isFinite(t)) {
    return "";
  }
  const min = Math.floor((now - t) / 60000);
  if (min < 1) {
    return "刚刚";
  }
  if (min < 60) {
    return `${min} 分钟前`;
  }
  const d = new Date(t);
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const age = Math.round((day(new Date(now)) - day(d)) / 86400000);
  if (age <= 0) {
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  if (age === 1) {
    return "昨天";
  }
  if (age < 7) {
    return "周" + "日一二三四五六"[d.getDay()];
  }
  return d.getMonth() + 1 + "/" + d.getDate();
}

/** Normalizes a row's `updatedAt` to an epoch-ms number, `0` for anything falsy/unparsable. */
export function stamp(value: number | string | null | undefined): number {
  return (typeof value === "number" ? value : new Date(value ?? Number.NaN).getTime()) || 0;
}

/** Builds the decorate/relTime/refresh API, with `attach()`/`detach()` managing the two listeners and the one-shot `invalidate()` kick. */
export function createMetreList(deps: MetreListDeps): MetreListApi {
  const nowMs = (): number => deps.now?.() ?? Date.now();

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

  function mini(
    rowTitle: string | undefined,
    label: string,
    glyph: string,
    fn: (event: MouseEvent) => void,
  ): HTMLButtonElement {
    const b = el("button", "pk-ml-act", glyph);
    b.type = "button";
    b.setAttribute("aria-label", rowTitle ? `${label}会话：${rowTitle}` : label);
    b.dataset.pinkieTooltip = label;
    b.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      fn(event);
    });
    return b;
  }

  function row(n: Element, s: RowLike, api: PinApi): void {
    const link = n.querySelector(":scope > .sidebar-recent-session__link");
    const aside = n.querySelector(":scope > .session-row-aside");
    if (!link || !aside || n.querySelector(":scope > .pk-ml-dot")) {
      return;
    }
    const state = deps.sessionStatus?.(s) || "";
    const dot = el("span", "pk-ml-dot");
    dot.dataset.state = state || "idle";
    if (state) {
      dot.setAttribute("role", "img");
      dot.setAttribute("aria-label", STATE[state as SessionState]);
      dot.dataset.pinkieTooltip = STATE[state as SessionState];
    } else {
      dot.setAttribute("aria-hidden", "true");
    }
    n.prepend(dot);
    n.classList.toggle("pk-ml-unread", Boolean(s.unread));
    let time = aside.querySelector(":scope > .pinkie-session-time") as HTMLElement | null;
    if (!time) {
      time = el("time", "pinkie-session-time");
    }
    time.dataset.at = String(stamp(s.updatedAt));
    time.textContent = relTime(stamp(s.updatedAt));
    const actions = aside.querySelector(":scope > .laolao-row-actions");
    aside.insertBefore(time, actions);
    if (actions && !s.archived && !n.classList.contains("pinkie-session-part")) {
      const pinned = Boolean(api.state?.pins?.includes(s.key));
      const rowTitle = link
        .querySelector(':scope > .sidebar-recent-session__name:not([hidden], [aria-hidden="true"])')
        ?.textContent?.trim();
      actions.prepend(
        mini(rowTitle, pinned ? "取消置顶" : "置顶", pinned ? "⤓" : "⤒", () =>
          api.togglePin?.(s.key),
        ),
        mini(rowTitle, "重命名", "✎", () => deps.beginRename?.(s.key)),
        mini(rowTitle, "归档", "⌫", () => api.archiveWithUndo?.(s.key)),
      );
    }
  }

  function decorate(
    groups: Element,
    rows: readonly RowLike[] | null | undefined,
    api: PinApi,
  ): void {
    const byKey = new Map((rows || []).map((s) => [s.key, s]));
    for (const n of groups.querySelectorAll(".session-row-host[data-session-key]")) {
      const key = (n as HTMLElement).dataset.sessionKey;
      const s = key ? byKey.get(key) : undefined;
      if (s) {
        row(n, s, api);
      }
    }
    deps.markWorktree?.(groups);
    deps.markPeek?.(groups, byKey);
    for (const g of groups.querySelectorAll(":scope > .laolao-group")) {
      const head = g.querySelector(":scope > .laolao-group__head");
      const more = head?.querySelector(":scope > .pinkie-recent-menu");
      const first = g.querySelector(":scope > .laolao-group__list > .pinkie-session-date");
      if (more && first) {
        g.classList.add("pk-ml-flat");
        first.append(more);
      }
    }
  }

  function refresh(): void {
    const now = nowMs();
    for (const t of deps.doc.querySelectorAll<HTMLElement>(
      "aside.sidebar .pinkie-session-time[data-at]",
    )) {
      const v = relTime(Number(t.dataset.at), now);
      if (t.textContent !== v) {
        t.textContent = v;
      }
    }
  }

  let last = 0;
  const onRunView = (): void => {
    if (nowMs() - last > 20000) {
      last = nowMs();
      refresh();
    }
  };
  const onVisibilityChange = (): void => {
    if (!deps.doc.hidden) {
      refresh();
    }
  };

  let attached = false;

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    deps.win.addEventListener("pinkie:run-view", onRunView);
    deps.doc.addEventListener("visibilitychange", onVisibilityChange);
    if (deps.doc.documentElement.getAttribute("data-laolao-mode") === "metre") {
      deps.invalidate?.();
    }
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    deps.win.removeEventListener("pinkie:run-view", onRunView);
    deps.doc.removeEventListener("visibilitychange", onVisibilityChange);
  }

  return { decorate, relTime, refresh, attach, detach };
}
