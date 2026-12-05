/**
 * Crew strip, migrated from the legacy laolao-crew.js injection: the small
 * row of tokens that appears above the composer while sibling sessions in
 * the current family are running, waiting, or have just finished. Pure
 * summarization (`summarize`) has no DOM dependency; `createCrew(deps)`
 * wires the strip into a host document via explicit DI. See this module's
 * `index.ts` barrel for the legacy global name -> new API mapping used in
 * the migration report.
 */

export const MODES = {
  chat: { name: "嘎嘎模式" },
  project: { name: "项目模式" },
  ideas: { name: "想法模式" },
  thinking: { name: "想法模式" },
  learning: { name: "学习模式" },
  unrestricted: { name: "无限制模式" },
} as const;

export type CrewMode = keyof typeof MODES;

export const STATUS = {
  running: "正在忙",
  waiting: "等你回复",
  done: "做完了",
  error: "出错了",
} as const;

export type CrewStatus = keyof typeof STATUS;

export const MAX = 5;
export const LINGER_MS = 6000;

// 圆弧收尾时画的勾/叉：只有 done / error 两种状态需要静态标记。
export const MARKS: Partial<Record<CrewStatus, string>> = {
  done: "M6.4 10.4l2.4 2.4 4.8-5.2",
  error: "M7.4 7.4l5.2 5.2M12.6 7.4l-5.2 5.2",
};

export const SVG_NS = "http://www.w3.org/2000/svg";

export interface CrewRow {
  readonly key: string;
  readonly status: CrewStatus;
  readonly title?: string;
  readonly mode?: string;
}

export interface CrewSummary {
  readonly rows: readonly CrewRow[];
  readonly busy: number;
  readonly total: number;
  readonly hidden: number;
  readonly label: string;
  readonly waiting: number;
}

export interface CrewMotion {
  reduce?: boolean;
}

export interface CrewDeps {
  doc: Document;
  win: Window;
  setTimeout(handler: () => void, timeoutMs?: number): number;
  clearTimeout(handle: number): void;
  motion?: CrewMotion;
  createEvent?(type: string, detail: unknown): Event;
}

export interface CrewApi {
  render(
    composer: HTMLElement | null | undefined,
    family: unknown,
    sessionKey?: string,
  ): CrewSummary;
  summarize(family: unknown, metre?: boolean): CrewSummary;
  clear(): void;
}

function isCrewRow(value: unknown): value is CrewRow {
  if (!value || typeof value !== "object") {
    return false;
  }
  const row = value as { key?: unknown; status?: unknown };
  return (
    typeof row.key === "string" &&
    row.key.length > 0 &&
    typeof row.status === "string" &&
    row.status in STATUS
  );
}

const ORDER: Record<CrewStatus, number> = { waiting: 0, running: 1, error: 2, done: 3 };

/**
 * Pure summarization of a session family into the rows/label shown by the
 * crew strip. No DOM dependency: `metre` defaults to `false` here since
 * there is no document to read `data-laolao-mode` from; `createCrew`'s
 * `summarize` wraps this with that default restored.
 */
export function summarize(family: unknown, metre = false): CrewSummary {
  const rows = (Array.isArray(family) ? family : []).filter(isCrewRow);
  const busy = rows.filter((row) => row.status === "running" || row.status === "waiting");
  const shown = rows.toSorted((a, b) => ORDER[a.status] - ORDER[b.status]).slice(0, MAX);
  const back = rows.length - busy.length;
  const label = !rows.length
    ? ""
    : metre
      ? busy.length
        ? back
          ? `${rows.length} 个声部 · ${back} 个已交回`
          : `${rows.length} 个声部在奏`
        : `${rows.length} 个声部都交回了`
      : busy.length
        ? back
          ? `碧琪分头在忙 · ${back}/${rows.length} 回来了`
          : `碧琪分成 ${rows.length} 路在忙`
        : `${rows.length} 路都回来啦`;
  return {
    rows: shown,
    busy: busy.length,
    total: rows.length,
    hidden: rows.length - shown.length,
    label,
    waiting: busy.filter((row) => row.status === "waiting").length,
  };
}

/**
 * Creates the crew strip controller. All DOM access, timers, and global
 * reads are explicit dependencies — importing this module has no side
 * effects, and nothing is built until `render` is first called.
 */
export function createCrew(deps: CrewDeps): CrewApi {
  const { doc, win, setTimeout, clearTimeout, motion, createEvent } = deps;

  const isMetre = () => doc.documentElement?.getAttribute("data-laolao-mode") === "metre";
  const reduced = () => Boolean(motion?.reduce);

  const el = (tag: string, className = "", text = ""): HTMLElement => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text) {
      node.textContent = text;
    }
    return node;
  };

  const shape = (
    tag: string,
    className: string,
    attrs: Record<string, string | number>,
  ): SVGElement => {
    const node = doc.createElementNS(SVG_NS, tag) as unknown as SVGElement;
    node.setAttribute("class", className);
    for (const [name, value] of Object.entries(attrs)) {
      node.setAttribute(name, String(value));
    }
    return node;
  };

  function glyph(status: CrewStatus): SVGElement {
    const svg = shape("svg", "pinkie-crew__glyph", { viewBox: "0 0 20 20", "aria-hidden": "true" });
    const circle = { cx: 10, cy: 10, r: 7, pathLength: 100 };
    svg.append(
      shape("circle", "pinkie-crew__track", circle),
      shape("circle", "pinkie-crew__arc", circle),
    );
    if (status === "waiting" || status === "running") {
      svg.append(
        shape("circle", "pinkie-crew__core", {
          cx: 10,
          cy: 10,
          r: status === "waiting" ? 2.6 : 1.4,
        }),
      );
    }
    const markPath = MARKS[status];
    if (markPath) {
      svg.append(shape("path", "pinkie-crew__mark", { d: markPath, pathLength: 100 }));
    }
    return svg;
  }

  function token(row: CrewRow, previous: CrewStatus | undefined): HTMLElement {
    const mode = MODES[(row.mode as CrewMode) in MODES ? (row.mode as CrewMode) : "chat"];
    const button = el(
      "button",
      "pinkie-crew__one pinkie-crew__one--" + row.status,
    ) as HTMLButtonElement;
    button.type = "button";
    button.dataset.mode = row.mode && row.mode in MODES ? row.mode : "chat";
    const title = row.title || (isMetre() ? "声部" : "子会话");
    const tip = `${title} · ${mode.name} · ${STATUS[row.status]}`;
    button.setAttribute("aria-label", tip);
    button.dataset.pinkieTooltip = tip;
    button.addEventListener("click", () =>
      win.dispatchEvent(
        createEvent
          ? createEvent("pinkie:open-session-in-mode", { sessionKey: row.key })
          : new CustomEvent("pinkie:open-session-in-mode", { detail: { sessionKey: row.key } }),
      ),
    );
    if (row.status === "done" && previous && previous !== "done" && !reduced()) {
      button.classList.add("is-fresh");
    }
    const text = el("span", "pinkie-crew__text");
    text.append(
      el("span", "pinkie-crew__name", title),
      el("span", "pinkie-crew__where", mode.name + " · " + STATUS[row.status]),
    );
    button.append(glyph(row.status), text);
    return button;
  }

  let strip: HTMLElement | null = null;
  let lastSignature = "";
  let lingerTimer = 0;
  let seen = new Map<string, CrewStatus>();

  function clear(): void {
    clearTimeout(lingerTimer);
    lingerTimer = 0;
    strip?.remove();
    strip = null;
    lastSignature = "";
  }

  function render(
    composer: HTMLElement | null | undefined,
    family: unknown,
    sessionKey = "",
  ): CrewSummary {
    const summary = summarize(family, isMetre());
    if (!composer?.parentElement || !summary.total) {
      clear();
      if (!summary.total) {
        seen = new Map();
      }
      return summary;
    }
    const signature = JSON.stringify([
      sessionKey,
      summary.rows.map((row) => [row.key, row.status, row.title, row.mode]),
      summary.total,
    ]);
    const allBack = summary.busy === 0;
    const hadBusy = [...seen.values()].some(
      (status) => status === "running" || status === "waiting",
    );
    if (allBack && !hadBusy && !strip) {
      seen = new Map(summary.rows.map((row) => [row.key, row.status]));
      return summary;
    }
    if (signature !== lastSignature || !strip?.isConnected) {
      lastSignature = signature;
      if (!strip) {
        strip = el("div", "pinkie-crew");
        strip.setAttribute("role", "group");
      }
      strip.setAttribute("aria-label", summary.label);
      strip.classList.toggle("is-all-back", allBack);
      const label = el("span", "pinkie-crew__label", summary.label);
      const row = el("span", "pinkie-crew__row");
      for (const item of summary.rows) {
        row.append(token(item, seen.get(item.key)));
      }
      if (summary.hidden) {
        row.append(el("span", "pinkie-crew__more", "+" + summary.hidden));
      }
      strip.replaceChildren(label, row);
      if (strip.parentElement !== composer.parentElement || strip.nextElementSibling !== composer) {
        composer.before(strip);
      }
      seen = new Map(summary.rows.map((item) => [item.key, item.status]));
    }
    clearTimeout(lingerTimer);
    lingerTimer = 0;
    if (allBack) {
      lingerTimer = setTimeout(() => {
        strip?.classList.add("is-leaving");
        lingerTimer = setTimeout(clear, 600);
      }, LINGER_MS);
    }
    return summary;
  }

  return {
    render,
    summarize: (family: unknown, metre = isMetre()) => summarize(family, metre),
    clear,
  };
}
