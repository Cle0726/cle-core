import {
  roundToTenth,
  whiteboardBbox,
  type WhiteboardItem,
  type WhiteboardRect,
} from "./chat-whiteboard.ts";

export function enclosedItems(items: Iterable<WhiteboardItem>, area: WhiteboardRect) {
  const ids = new Set<string>();
  for (const item of items) {
    const b = whiteboardBbox(item);
    if (
      b &&
      b.x >= area.x &&
      b.y >= area.y &&
      b.x + b.w <= area.x + area.w &&
      b.y + b.h <= area.y + area.h
    ) {
      ids.add(item.id);
    }
  }
  return ids;
}

export function moveItems(items: WhiteboardItem[], dx: number, dy: number): WhiteboardItem[] {
  return items.map((it) => {
    if (it.kind === "link") {
      return it;
    }
    if (it.kind === "ink") {
      return {
        ...it,
        points: it.points.map(([x, y]): [number, number] => [
          roundToTenth(x + dx),
          roundToTenth(y + dy),
        ]),
      };
    }
    return { ...it, x: roundToTenth(it.x + dx), y: roundToTenth(it.y + dy) };
  });
}

// Copy only internal arrows. Deleting and undoing needs the crossing arrows as well.
// Keep endpoints first so a batch boundary cannot put links before their endpoints.
export function selectionWithLinks(
  items: Map<string, WhiteboardItem>,
  ids: Set<string>,
  crossing = false,
): WhiteboardItem[] {
  const nodes: WhiteboardItem[] = [];
  const links: WhiteboardItem[] = [];
  for (const it of items.values()) {
    if (it.kind !== "link") {
      if (ids.has(it.id)) {
        nodes.push(it);
      }
    } else if (
      crossing
        ? ids.has(it.id) || ids.has(it.from) || ids.has(it.to)
        : ids.has(it.from) && ids.has(it.to)
    ) {
      links.push(it);
    }
  }
  return nodes.concat(links);
}

export function copyItems(
  source: WhiteboardItem[],
  newId: (kind: WhiteboardItem["kind"]) => string,
): WhiteboardItem[] {
  const ids = new Map(source.map((it) => [it.id, newId(it.kind)]));
  return moveItems(source, 24, 24).map((it) => {
    const meta = { id: ids.get(it.id)!, rev: 0, by: "user" as const };
    return it.kind === "link"
      ? Object.assign({}, it, meta, { from: ids.get(it.from)!, to: ids.get(it.to)! })
      : Object.assign({}, it, meta);
  });
}

export function arrangeItems(nodes: WhiteboardItem[], mode: string): WhiteboardItem[] {
  const boxes = nodes.map((it) => ({ it, box: whiteboardBbox(it)! }));
  const horizontal = mode === "row";
  const axis = horizontal ? "x" : "y";
  const left = Math.min(...boxes.map(({ box }) => box.x));
  const top = Math.min(...boxes.map(({ box }) => box.y));
  let next = horizontal ? left : top;
  const result: WhiteboardItem[] = [];
  for (const { it, box } of boxes.toSorted((a, b) => a.box[axis] - b.box[axis])) {
    const x = mode === "top" ? box.x : horizontal ? next : left;
    const y = mode === "left" ? box.y : mode === "column" ? next : top;
    result.push(...moveItems([it], x - box.x, y - box.y));
    next += (horizontal ? box.w : box.h) + 24;
  }
  return result;
}
