/**
 * DOM message id ("msg:...") -> history entries, without walking the whole history per bubble.
 *
 * The thread asks this once for every bubble on every repaint. A plain `filter` made a repaint cost
 * bubbles x history, which is what made long conversations feel heavy. The index is built once per
 * synchronous pass and dropped right after it, so a later in-place change can never be served stale.
 *
 * Matching rules are the ones every caller already used: an entry with its own `id` / `messageId`
 * matches `msg:<that>`; otherwise `msg:<role>:<timestamp>:<digits>`. Results keep history order.
 */
export type HistoryDomItem = {
  id?: unknown;
  messageId?: unknown;
  role?: unknown;
  timestamp?: unknown;
};

type DomIndex = { own: Map<string, number[]>; stamped: Map<string, number[]> };

let indexes: WeakMap<readonly unknown[], DomIndex> | null = null;

function add(map: Map<string, number[]>, key: string, position: number): void {
  const positions = map.get(key);
  if (!positions) {
    map.set(key, [position]);
  } else if (positions[positions.length - 1] !== position) {
    positions.push(position);
  }
}

function buildIndex(history: readonly HistoryDomItem[]): DomIndex {
  const index: DomIndex = { own: new Map(), stamped: new Map() };
  history.forEach((item, position) => {
    let hasOwnId = false;
    for (const value of [item?.id, item?.messageId]) {
      if (typeof value === "string" && value) {
        hasOwnId = true;
        add(index.own, `msg:${value}`, position);
      }
    }
    if (!hasOwnId && typeof item?.timestamp === "number") {
      add(index.stamped, `msg:${String(item.role || "unknown")}:${item.timestamp}:`, position);
    }
  });
  return index;
}

function indexFor(history: readonly HistoryDomItem[]): DomIndex {
  if (!indexes) {
    indexes = new WeakMap();
    queueMicrotask(() => {
      indexes = null;
    });
  }
  let index = indexes.get(history);
  if (!index) {
    index = buildIndex(history);
    indexes.set(history, index);
  }
  return index;
}

export function historyCandidates<T extends HistoryDomItem>(
  history: readonly T[],
  domId: string,
): T[] {
  const index = indexFor(history);
  const positions = [...(index.own.get(domId) ?? [])];
  const cut = domId.lastIndexOf(":") + 1;
  if (/^\d+$/.test(domId.slice(cut))) {
    const stamped = index.stamped.get(domId.slice(0, cut));
    if (stamped) {
      positions.push(...stamped);
      positions.sort((left, right) => left - right);
    }
  }
  return positions.map((position) => history[position] as T);
}
