// Install before boot/420's inert fallback, without taking over the legacy
// object. The existing global is a compatibility boundary, not a new namespace.
import {
  buildTree,
  dateGroup,
  dateLabel,
  nextSelection,
  recentPage,
  searchRanges,
  sessionStatus,
} from "../session-list-tree.ts";
import { isBadTitle } from "../session-titles.ts";

const KEY = "PinkieSessionList";
type Target = Record<string, unknown>;
export interface ManagedListSource {
  invalidate(): void;
  chooseFolder(path: string): Promise<unknown>;
  viewChildren(key: string): void;
  beginRename(key: string): void;
}
const slots = new WeakMap<object, { source: ManagedListSource | null }>();

export function offerManagedListBridge(target: Target = globalThis as unknown as Target): unknown {
  if (Object.hasOwn(target, KEY)) {
    return target[KEY];
  }
  const slot: { source: ManagedListSource | null } = { source: null };
  const live = () => (target[KEY] === bridge ? slot.source : null);
  const bridge = {
    render: () => live()?.invalidate(),
    invalidate: () => live()?.invalidate(),
    chooseFolder: (path = "") => live()?.chooseFolder(path) ?? Promise.resolve(null),
    viewChildren: (key: string) => live()?.viewChildren(key),
    beginRename: (key: string) => live()?.beginRename(key),
    handleLinkClick: () => false, // Native Lit link owns clicks; legacy receives its own events.
    isBadTitle,
    buildTree,
    recentPage,
    sessionStatus,
    dateGroup,
    dateLabel,
    searchRanges,
    nextSelection,
  };
  slots.set(bridge, slot);
  // Legacy code may assign the existing global when it loads afterwards.
  target[KEY] = bridge;
  return bridge;
}

export function isForeignManagedList(target: Target): boolean {
  const existing = target[KEY];
  if (!existing || typeof existing !== "object") {
    return Boolean(existing);
  }
  // Recognize the older frozen boot/420 pure adapter too, if it installed first.
  return !slots.has(existing) && (existing as { buildTree?: unknown }).buildTree !== buildTree;
}

export function attachManagedList(
  source: ManagedListSource,
  target: Target = globalThis as unknown as Target,
): () => void {
  const bridge = offerManagedListBridge(target);
  const slot = bridge && typeof bridge === "object" ? slots.get(bridge) : undefined;
  if (!slot) {
    return () => {};
  }
  slot.source = source;
  return () => {
    if (slot.source === source) {
      slot.source = null;
    }
  };
}
