/**
 * K6 metre-engine (3/3: changes drawer). Native port of the 「改动」 drawer in
 * super-pinkie `ui/injections/laolao-metre-engine.js` (loadDiff /
 * paintDrawer): the stage's 改动 chip opens an aside on the right with the
 * engine thread's changed files and its diff, read from
 * `pinkie.engines.diff {threadId}`.
 *
 * Same markup, copy and cadence as the injection: a forced read when the chip
 * opens it, then at most one read per 4s from the refresh loop while it stays
 * open. The one change: a read that lands after the session changed is
 * dropped, so the old thread's diff never shows in the new one.
 */

import { esc, type EngineStore } from "./metre-engine-store.ts";
import { diffHtml, type StageChange } from "./metre-engine-text.ts";

/** The aside appended to the stage after the dock (CSS grid column 2). */
export const DRAWER_HTML =
  '<aside class="pk-eng-drawer" hidden aria-label="改动"><header class="pk-eng-drawer__head"><span class="pk-eng-drawer__title">Changes</span><span class="pk-eng-drawer__sum"></span><button type="button" class="pk-eng-drawer__close" aria-label="关上">×</button></header><div class="pk-eng-drawer__files"></div><pre class="pk-eng-diff"></pre></aside>';

/** Re-read no sooner than this while the drawer stays open. */
export const DIFF_FRESH_MS = 4000;

type DiffData = { diff?: string; changes?: StageChange[]; error?: string };

export interface DrawerPaint {
  stage: HTMLElement;
  open: boolean;
  /** The summary's own list, shown until the first read lands. */
  changes: StageChange[];
  shortPath: (file: string | undefined) => string;
}

export interface EngineDrawer {
  paint(ctx: DrawerPaint): void;
  /** Reads the diff; `force` skips the 4s freshness window. */
  load(force: boolean): Promise<void>;
  /** A different session: forget what was read (and anything in flight). */
  reset(): void;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createEngineDrawer(deps: { store: EngineStore }): EngineDrawer {
  const { store } = deps;
  let data: DiffData | null = null;
  let at = 0;
  let generation = 0;
  let last: DrawerPaint | null = null;

  let thread: string | undefined;
  let loading = false;

  function syncThread() {
    const id = store.pref().threadId ?? undefined;
    if (id !== thread) {
      thread = id;
      generation++;
      data = null;
      at = 0;
      loading = false;
    }
    return id;
  }

  function paint(ctx: DrawerPaint) {
    syncThread();
    last = ctx;
    const box = ctx.stage.querySelector<HTMLElement>(".pk-eng-drawer");
    if (!box) {
      return;
    }
    box.hidden = !ctx.open;
    ctx.stage.classList.toggle("pk-eng-stage--drawer", ctx.open);
    if (!ctx.open) {
      return;
    }
    const changes = data?.changes || ctx.changes || [];
    box.querySelector(".pk-eng-drawer__sum")!.textContent = changes.length
      ? `${changes.length} 个文件`
      : "";
    box.querySelector(".pk-eng-drawer__files")!.innerHTML =
      changes
        .map(
          (c) =>
            `<div class="pk-eng-drawer__file"><span title="${esc(c.file)}">${esc(ctx.shortPath(c.file))}</span>${c.counted === false ? '<span class="pk-eng-drawer__note">改了</span>' : `<span class="pk-eng-add">+${c.additions}</span><span class="pk-eng-del">−${c.deletions}</span>`}</div>`,
        )
        .join("") || '<div class="pk-eng-quiet">暂无改动</div>';
    box.querySelector(".pk-eng-diff")!.innerHTML = data?.error
      ? esc("读不到改动：" + data.error)
      : data?.diff
        ? diffHtml(data.diff)
        : data
          ? ""
          : "正在读改动…";
  }

  async function load(force: boolean) {
    const threadId = syncThread();
    if (!threadId || (!force && (loading || (data && Date.now() - at < DIFF_FRESH_MS)))) {
      return;
    }
    loading = true;
    const mine = ++generation;
    let next: DiffData;
    try {
      next = ((await store.rpc("pinkie.engines.diff", { threadId }, 30000)) || {}) as DiffData;
    } catch (error) {
      next = { diff: "", changes: [], error: errorText(error) };
    }
    if (syncThread() !== threadId || mine !== generation) {
      return;
    }
    loading = false;
    at = next.error ? 0 : Date.now();
    data = next;
    if (last?.stage.isConnected) {
      paint(last);
    }
  }

  return {
    paint,
    load,
    reset() {
      generation += 1;
      loading = false;
      thread = undefined;
      data = null;
      at = 0;
      last = null;
    },
  };
}
