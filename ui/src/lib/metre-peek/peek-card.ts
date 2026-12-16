/**
 * DOM half of the Metre sidebar session-row hover preview card, migrated 1:1
 * from the legacy laolao-metre-peek.js injection (L28): `info()`, `build()`,
 * `show()` / `hide()` / `arm()`, the list-redraw `mark()` / `relocate()` /
 * `follow()` dance, and its eleven listeners. The pure parts it already had
 * here (`clip`, `stamp`, `modelName`, `peekState`, `computePlacement` in
 * ./peek.ts, b5786a86) are reused, not copied.
 *
 * Behaviour is the injection's: the pointer resting DELAY ms on a Metre
 * session row (or Tab focus-visible on its link) pops a card to the right of
 * the sidebar with the session name, the last-message preview, and state ·
 * model · relative time; it closes on leaving the row, pointerdown, scroll,
 * resize, blur, Esc, and mode change, and follows the same session onto the
 * redrawn row. The only timer is the one-shot pop-up delay. No requests, no
 * observers. Every entry point checks `data-laolao-mode="metre"` first.
 *
 * The legacy global reads (`PinkieMetreList.relTime`,
 * `PinkieSessionList.sessionStatus`) are `deps.relTime` / `deps.sessionStatus`;
 * listeners are added by `attach()` and removed by `dispose()`.
 */
import { clip, computePlacement, modelName, peekState, stamp } from "./peek.ts";

export const DELAY = 450;
const GAP = 8;
const ROW = "aside.sidebar .session-row-host[data-session-key]";
const LINK = ".sidebar-recent-session__link";
const CARD_ID = "pk-mpeek";

/** The subset of a sidebar session row this card reads. */
export interface PeekRow {
  key?: string;
  label?: string;
  displayName?: string;
  lastMessagePreview?: unknown;
  model?: unknown;
  updatedAt?: unknown;
}

export interface PeekInfo {
  name: string;
  at: number;
  preview: string;
  model: string;
  when: string;
  state: string;
}

export interface MetrePeekDeps {
  doc: Document;
  win: Window;
  relTime?: (at: number) => string;
  sessionStatus?: (s: PeekRow) => string;
}

export interface MetrePeekApi {
  mark: (groups: unknown, byKey: unknown) => void;
  hide: () => void;
  info: (row: Element) => PeekInfo | null;
  readonly open: boolean;
  attach: () => void;
  dispose: () => void;
}

function escapeKey(win: Window, key: string): string {
  const esc = (win as unknown as { CSS?: { escape?: (v: string) => string } }).CSS?.escape;
  return typeof esc === "function" ? esc(key) : key.replace(/["\\]/g, "\\$&");
}

function matches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

export function createMetrePeek(deps: MetrePeekDeps): MetrePeekApi {
  const { doc, win } = deps;
  const isMetre = (): boolean => doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  let rows = new Map<string, PeekRow>();
  let card: HTMLElement | null = null;
  let anchor: HTMLElement | null = null;
  let describedLink: Element | null = null;
  let pending: HTMLElement | null = null;
  let timer = 0;

  const el = (tag: string, cls: string, text?: string): HTMLElement => {
    const n = doc.createElement(tag);
    n.className = cls;
    if (text != null) {
      n.textContent = text;
    }
    return n;
  };
  const rowOf = (target: unknown): HTMLElement | null =>
    target && typeof (target as Element).closest === "function"
      ? ((target as Element).closest(ROW) as HTMLElement | null)
      : null;
  const linkOf = (row: Element | null): Element | null =>
    row?.querySelector(`:scope > ${LINK}`) ?? null;

  function info(row: Element): PeekInfo | null {
    const key = (row as HTMLElement).dataset?.sessionKey;
    const s = key ? rows.get(key) : undefined;
    if (!s) {
      return null;
    }
    const name =
      String(row.querySelector(".sidebar-recent-session__name")?.textContent || "").trim() ||
      s.label ||
      s.displayName ||
      "新会话";
    const at = stamp(s.updatedAt);
    return {
      name,
      at,
      preview: clip(typeof s.lastMessagePreview === "string" ? s.lastMessagePreview : ""),
      model: modelName(s.model),
      when: at ? deps.relTime?.(at) || "" : "",
      state: peekState(deps.sessionStatus?.(s) || ""),
    };
  }

  function build(data: PeekInfo): HTMLElement {
    const box = el("div", "pk-mpeek");
    box.id = CARD_ID;
    // No role="tooltip" (as laolao-metre-cite.js): the Metre skin paints every
    // [role="tooltip"] inverted, which hid the preview text. aria-describedby
    // on the link still points here.
    box.append(el("div", "pk-mpeek__title", data.name));
    box.append(
      el("div", `pk-mpeek__text${data.preview ? "" : " is-empty"}`, data.preview || "还没有消息"),
    );
    const meta = el("div", "pk-mpeek__meta");
    if (data.state) {
      meta.append(el("span", "pk-mpeek__state", data.state));
    }
    if (data.model) {
      meta.append(el("span", "pk-mpeek__model", data.model));
    }
    if (data.when) {
      const t = el("time", "pk-mpeek__time", data.when) as HTMLTimeElement;
      t.dateTime = new Date(data.at).toISOString();
      meta.append(t);
    }
    if (meta.children.length) {
      box.append(meta);
    }
    return box;
  }

  function place(box: HTMLElement, row: Element, r: DOMRect): void {
    const side = row.closest("aside.sidebar")?.getBoundingClientRect() || r;
    const { left, top } = computePlacement({
      boxWidth: box.offsetWidth,
      boxHeight: box.offsetHeight,
      rowTop: r.top,
      sideRight: side.right,
      viewportWidth: win.innerWidth,
      viewportHeight: win.innerHeight,
      gap: GAP,
    });
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  }

  // ID references are separated by ASCII whitespace. Only undo our own
  // addition: the sidebar can replace the link or edit its IDs while open.
  const descriptionIds = (link: Element): string[] =>
    link.getAttribute("aria-describedby")?.match(/[^\t\n\f\r ]+/g) ?? [];

  function hide(): void {
    win.clearTimeout(timer);
    timer = 0;
    pending = null;
    if (describedLink) {
      const ids = descriptionIds(describedLink);
      if (ids.includes(CARD_ID)) {
        const rest = ids.filter((id) => id !== CARD_ID);
        if (rest.length) {
          describedLink.setAttribute("aria-describedby", rest.join(" "));
        } else {
          describedLink.removeAttribute("aria-describedby");
        }
      }
      describedLink = null;
    }
    card?.remove();
    card = null;
    anchor = null;
  }

  function show(row: HTMLElement): void {
    hide();
    if (!isMetre() || !row.isConnected) {
      return;
    }
    const r = row.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) {
      return; // sidebar collapsed / drawer closed: the row is not on screen
    }
    const data = info(row);
    if (!data) {
      return;
    }
    const box = build(data);
    doc.body.append(box);
    place(box, row, r);
    card = box;
    anchor = row;
    // The sidebar's own tooltip for this row's name would duplicate the card's
    // first line; drop it. Button tooltips (置顶 / 归档…) stay.
    const tip = doc.querySelector(".pinkie-sidebar-tooltip");
    if (tip && data.name && String(tip.textContent || "").startsWith(data.name)) {
      tip.remove();
    }
    const link = linkOf(row);
    if (link) {
      const ids = descriptionIds(link);
      if (!ids.includes(box.id)) {
        link.setAttribute("aria-describedby", [...ids, box.id].join(" "));
        describedLink = link;
      }
    }
  }

  function arm(row: HTMLElement): void {
    if (row === anchor || row === pending) {
      return;
    }
    hide();
    pending = row;
    timer = win.setTimeout(() => {
      timer = 0;
      if (pending === row) {
        show(row);
      }
    }, DELAY);
  }

  // A redraw replaces the whole group with new nodes (decorate, then
  // replaceWith): once that is done, find the same session's new row.
  const live = (row: Element): boolean => matches(row, ":hover") || row.contains(doc.activeElement);
  function relocate(row: HTMLElement): HTMLElement | null {
    const key = row.dataset.sessionKey || "";
    const next = doc.querySelector<HTMLElement>(
      `${ROW}[data-session-key="${escapeKey(win, key)}"]`,
    );
    return next && live(next) ? next : null;
  }
  function follow(): void {
    if (anchor && !anchor.isConnected) {
      const next = relocate(anchor);
      hide();
      if (next) {
        show(next);
      }
    }
    if (pending && !pending.isConnected) {
      const next = relocate(pending);
      hide();
      if (next) {
        arm(next);
      }
    }
  }
  function mark(_groups: unknown, byKey: unknown): void {
    if (!isMetre()) {
      return;
    }
    if (byKey instanceof Map) {
      rows = byKey as Map<string, PeekRow>;
    }
    if (anchor || pending) {
      queueMicrotask(follow);
    }
  }

  const close = (): void => {
    if (card || pending) {
      hide();
    }
  };
  const onPointerOver = (event: Event): void => {
    if (!isMetre() || (event as PointerEvent).pointerType === "touch") {
      return;
    }
    const row = rowOf(event.target);
    if (row) {
      arm(row);
    }
  };
  const onPointerOut = (event: Event): void => {
    const row = anchor || pending;
    const related = (event as PointerEvent).relatedTarget as Node | null;
    if (!row || row.contains(related) || rowOf(event.target) !== row) {
      return;
    }
    if (!row.contains(doc.activeElement)) {
      hide(); // keyboard focus still on this row: keep it
    }
  };
  const onFocusIn = (event: Event): void => {
    if (!isMetre()) {
      return;
    }
    const target = event.target as Element | null;
    const row = rowOf(target);
    if (row && target && matches(target, LINK) && matches(target, ":focus-visible")) {
      arm(row);
    }
  };
  const onFocusOut = (event: Event): void => {
    const row = anchor || pending;
    const related = (event as FocusEvent).relatedTarget as Node | null;
    if (
      row &&
      row.contains(event.target as Node) &&
      !row.contains(related) &&
      !matches(row, ":hover")
    ) {
      hide();
    }
  };
  const onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent;
    if (e.key !== "Escape" || e.isComposing || !(card || pending)) {
      return;
    }
    // Only swallow Esc when focus is on this row; under the pointer it passes
    // through (it must not block "Esc stops the run").
    const own = Boolean(card) && Boolean(anchor?.contains(doc.activeElement));
    hide();
    if (own) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  let attached = false;
  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    doc.addEventListener("pointerover", onPointerOver);
    doc.addEventListener("pointerout", onPointerOut);
    doc.addEventListener("focusin", onFocusIn);
    doc.addEventListener("focusout", onFocusOut);
    doc.addEventListener("pointerdown", close, true);
    doc.addEventListener("scroll", close, true);
    win.addEventListener("resize", close, { passive: true });
    win.addEventListener("blur", close);
    win.addEventListener("laolao:modechange", close);
    win.addEventListener("keydown", onKeyDown, true);
  }
  function dispose(): void {
    hide();
    if (!attached) {
      return;
    }
    attached = false;
    doc.removeEventListener("pointerover", onPointerOver);
    doc.removeEventListener("pointerout", onPointerOut);
    doc.removeEventListener("focusin", onFocusIn);
    doc.removeEventListener("focusout", onFocusOut);
    doc.removeEventListener("pointerdown", close, true);
    doc.removeEventListener("scroll", close, true);
    win.removeEventListener("resize", close);
    win.removeEventListener("blur", close);
    win.removeEventListener("laolao:modechange", close);
    win.removeEventListener("keydown", onKeyDown, true);
  }

  return {
    mark,
    hide,
    info,
    get open() {
      return Boolean(card);
    },
    attach,
    dispose,
  };
}
