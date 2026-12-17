/**
 * K6 game-progress: interruptible resume progress for Study Desk guard & drill
 * modes, IME-safe choice key decoding, and lecture explanation handoff.
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-game-progress.js`.
 * Pages only report answers; local resume drafts are cleared only after server
 * settlement succeeds.
 */

export const GUARD_STORE_KEY = "pinkie-guard-resume-v1";
export const DRILL_STORE_KEY = "pinkie-drill-progress-v1";

const DRILL_TTL_MS = 14 * 86_400_000;
const DRILL_MAX_BUCKETS = 20;

export interface GuardItemLike {
  itemId?: string;
  [key: string]: unknown;
}

export interface GuardPayloadLike {
  attemptId?: string;
  items?: GuardItemLike[];
  doneIds?: string[];
  rightCount?: number;
  combo?: number;
  resumed?: boolean;
  [key: string]: unknown;
}

export interface GuardRouteLike {
  node?: unknown;
  payload?: GuardPayloadLike;
  at?: number;
  [key: string]: unknown;
}

export interface GuardLocalState {
  guardRoute?: GuardRouteLike;
  gameOpts?: GuardRouteLike;
  [key: string]: unknown;
}

export interface GuardProgressHandle {
  opts: GuardRouteLike;
  payload: GuardPayloadLike;
  items: GuardItemLike[];
  done: Set<string>;
  start: number;
  save: (id: string | null | undefined, right: number, combo: number) => boolean;
  clear: () => void;
  prompt: (right: number, combo: number) => string;
}

export interface DrillRouteLike {
  demo?: boolean;
  source?: string;
  scope?: unknown;
  size?: unknown;
  returnTo?: unknown;
  task?: unknown;
  [key: string]: unknown;
}

export interface DrillReadState {
  phase?: string;
  index: number;
  sessionId?: string;
  queue: unknown[];
  correct?: unknown[];
  first?: unknown[];
  original?: number;
  [key: string]: unknown;
}

export interface DrillSnapshot extends Record<string, unknown> {
  source: string;
  scope?: unknown;
  size?: unknown;
  returnTo?: unknown;
  task?: unknown;
  sessionId: string;
  queue: unknown[];
  index: number;
  correct?: unknown[];
  first?: unknown[];
  original?: number;
  savedAt?: number;
}

export interface DrillLocalState {
  drillSaved?: DrillSnapshot | null;
  [key: string]: unknown;
}

export interface DrillProgressHandle {
  clear: () => void;
  saved: DrillSnapshot | null;
  label: string;
  snapshot: (nextIndex?: number | null) => void;
  stop: () => void;
}

export interface StudyLectureLike {
  lectureNode: (text: string) => Node;
}

export interface StudyProgressApi {
  guard: (local: GuardLocalState) => GuardProgressHandle;
  choice: (event: Pick<KeyboardEvent, "key" | "code">) => number;
  drill: (
    route: DrillRouteLike,
    local: DrillLocalState,
    read: () => DrillReadState,
  ) => DrillProgressHandle;
  explain: (node: Element, text: string) => void;
}

export interface StudyProgressOptions {
  doc?: Document;
  win?: Window;
  storage?: () => Storage | null;
  now?: () => number;
  getStudyLecture?: () => StudyLectureLike | null | undefined;
}

function scopeKey(scope: unknown): string {
  try {
    return JSON.stringify(scope ?? null);
  } catch {
    return "";
  }
}

function drillBucket(source: unknown, scope: unknown): string {
  return `${String(source || "mixed")}:${scopeKey(scope)}`;
}

/**
 * Decodes 1-9 / A-I answer choices, falling back to physical key `code` so
 * Chinese IME ("Process") does not break shortcuts.
 */
export function decodeStudyChoice(event: Pick<KeyboardEvent, "key" | "code">): number {
  const key = String(event.key || "").toLowerCase();
  if (/^[1-9]$/.test(key)) {
    return Number(key);
  }
  if (/^[a-i]$/.test(key)) {
    return key.charCodeAt(0) - 96;
  }
  const code = String(event.code || "");
  if (/^(?:Digit|Numpad)[1-9]$/.test(code)) {
    return Number(code.at(-1));
  }
  if (/^Key[A-I]$/.test(code)) {
    return code.charCodeAt(3) - 64;
  }
  return 0;
}

export function createStudyProgress(options: StudyProgressOptions = {}): StudyProgressApi {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const getNow = options.now ?? (() => Date.now());
  const getStorage =
    options.storage ??
    (() => {
      try {
        return win.localStorage ?? null;
      } catch {
        return null;
      }
    });
  const getStudyLecture = options.getStudyLecture ?? (() => null);

  function guard(local: GuardLocalState): GuardProgressHandle {
    let opts: GuardRouteLike = local.guardRoute || local.gameOpts || {};
    if (!opts.payload?.items?.length) {
      try {
        const store = getStorage();
        const saved = JSON.parse(
          store?.getItem(GUARD_STORE_KEY) || "null",
        ) as GuardRouteLike | null;
        if (saved?.payload?.attemptId && Array.isArray(saved.payload.items)) {
          opts = saved;
          local.guardRoute = saved;
        }
      } catch {
        // No usable local copy.
      }
    }
    const payload: GuardPayloadLike = opts.payload || {};
    const items: GuardItemLike[] = payload.items || [];
    const done = new Set<string>(Array.isArray(payload.doneIds) ? payload.doneIds : []);
    const startIdx = items.findIndex((it) => !done.has(it.itemId ?? ""));
    const save = (id: string | null | undefined, right: number, combo: number): boolean => {
      if (id) {
        done.add(id);
      }
      if (!payload.attemptId) {
        return false;
      }
      opts.payload = {
        ...payload,
        doneIds: [...done],
        rightCount: right,
        combo,
        resumed: true,
      };
      try {
        const store = getStorage();
        if (!store) {
          return false;
        }
        store.setItem(
          GUARD_STORE_KEY,
          JSON.stringify({
            node: opts.node || null,
            payload: opts.payload,
            at: getNow(),
          }),
        );
        return true;
      } catch {
        return false;
      }
    };
    const clear = (): void => {
      try {
        const store = getStorage();
        if (!store) {
          return;
        }
        const saved = JSON.parse(store.getItem(GUARD_STORE_KEY) || "null") as GuardRouteLike | null;
        if (saved?.payload?.attemptId === payload.attemptId) {
          store.removeItem(GUARD_STORE_KEY);
        }
      } catch {
        // Server settlement is authoritative.
      }
    };
    const prompt = (right: number, combo: number): string => {
      const saved = save(null, right, combo);
      return `这次不算完成。已答 ${done.size} / ${items.length}${saved ? " 题，下次可接着打。" : " 题。"}`;
    };
    return {
      opts,
      payload,
      items,
      done,
      start: startIdx < 0 ? items.length : startIdx,
      save,
      clear,
      prompt,
    };
  }

  function readDrillStore(): Record<string, DrillSnapshot> {
    try {
      const store = getStorage();
      const raw = JSON.parse(store?.getItem(DRILL_STORE_KEY) || "null") as unknown;
      if (!raw || typeof raw !== "object") {
        return {};
      }
      const nowMs = getNow();
      const out: Record<string, DrillSnapshot> = {};
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        const entry = value as Partial<DrillSnapshot> | null;
        if (!entry?.sessionId || !Array.isArray(entry.queue) || entry.queue.length === 0) {
          continue;
        }
        if (nowMs - (entry.savedAt || 0) > DRILL_TTL_MS) {
          continue;
        }
        out[key] = entry as DrillSnapshot;
      }
      return out;
    } catch {
      return {};
    }
  }

  function writeDrillStore(map: Record<string, DrillSnapshot>): void {
    try {
      const store = getStorage();
      if (!store) {
        return;
      }
      const entries = Object.entries(map || {})
        .toSorted((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0))
        .slice(0, DRILL_MAX_BUCKETS);
      store.setItem(DRILL_STORE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore storage quota failures.
    }
  }

  function loadDrillBucket(bucket: string): DrillSnapshot | null {
    return readDrillStore()[bucket] || null;
  }

  function saveDrillBucket(bucket: string, snap: DrillSnapshot): void {
    const map = readDrillStore();
    map[bucket] = { ...snap, savedAt: getNow() };
    writeDrillStore(map);
  }

  function clearDrillBucket(bucket: string): void {
    const map = readDrillStore();
    if (bucket in map) {
      delete map[bucket];
      writeDrillStore(map);
    }
  }

  function drill(
    route: DrillRouteLike,
    local: DrillLocalState,
    read: () => DrillReadState,
  ): DrillProgressHandle {
    const bucket = drillBucket(route.source, route.scope);
    const matches = (saved: DrillSnapshot | null | undefined): saved is DrillSnapshot =>
      Boolean(saved && drillBucket(saved.source, saved.scope) === bucket);
    const clear = (): void => {
      if (matches(local.drillSaved)) {
        local.drillSaved = null;
      }
      clearDrillBucket(bucket);
    };
    const snapshot = (nextIndex: number | null = null): void => {
      if (route.demo) {
        return;
      }
      const state = read();
      const { phase, index, sessionId, queue, ...meta } = state;
      if (phase === "over" || !sessionId || !queue.length) {
        return;
      }
      const idx =
        typeof nextIndex === "number" && Number.isInteger(nextIndex)
          ? nextIndex
          : phase === "sheet"
            ? index + 1
            : index;
      // After the last item is answered, resume settles directly instead of re-answering.
      if (idx > queue.length) {
        return;
      }
      const snap: DrillSnapshot = {
        ...meta,
        source: route.source || "mixed",
        scope: route.scope,
        size: route.size,
        returnTo: route.returnTo,
        task: route.task,
        sessionId,
        queue,
        index: idx,
      };
      local.drillSaved = snap;
      const correctCount = Array.isArray(snap.correct) ? snap.correct.length : 0;
      const firstCount = Array.isArray(snap.first) ? snap.first.length : 0;
      if (idx > 0 || correctCount > 0 || firstCount > 0) {
        saveDrillBucket(bucket, snap);
      }
    };
    const hide = (): void => {
      if (doc.hidden) {
        snapshot();
      }
    };
    const leave = (): void => {
      snapshot();
    };
    doc.addEventListener?.("visibilitychange", hide);
    win.addEventListener?.("pagehide", leave);
    const stop = (): void => {
      doc.removeEventListener?.("visibilitychange", hide);
      win.removeEventListener?.("pagehide", leave);
      snapshot();
    };
    const saved = loadDrillBucket(bucket) || (matches(local.drillSaved) ? local.drillSaved : null);
    const total = saved?.original || saved?.queue?.length || 0;
    const doneCount = saved?.correct?.length || Math.min(saved?.index || 0, total);
    const label = total ? `已完成 ${doneCount} / ${total}，进度已自动保存。` : "进度还在这一页上。";
    return { clear, saved, label, snapshot, stop };
  }

  function explain(node: Element, text: string): void {
    const lecture = getStudyLecture();
    if (lecture && typeof lecture.lectureNode === "function") {
      node.replaceWith(lecture.lectureNode(text));
    } else {
      node.textContent = text;
    }
  }

  return {
    guard,
    choice: decodeStudyChoice,
    drill,
    explain,
  };
}
