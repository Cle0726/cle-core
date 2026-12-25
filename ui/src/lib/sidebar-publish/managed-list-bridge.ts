// Share one live bridge with boot/420, without taking over the legacy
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
import type { FolderValidationRequest } from "../sidebar-state/projects.ts";

const KEY = "PinkieSessionList";
type Target = Record<string, unknown>;
export interface ManagedListSource {
  render(section: unknown, options: unknown): void;
  handleLinkClick(key: unknown, event: unknown): boolean;
  invalidate(): void;
  chooseFolder(path: string, request?: FolderValidationRequest): Promise<unknown>;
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
    render: (...args: [section?: unknown, options?: unknown]) => {
      const source = live();
      // The historical no-argument call is an explicit refresh.
      if (!args.length) {
        source?.invalidate();
      } else {
        source?.render(args[0], args[1]);
      }
    },
    invalidate: () => live()?.invalidate(),
    chooseFolder: (path = "", request?: FolderValidationRequest) =>
      (request ? live()?.chooseFolder(path, request) : live()?.chooseFolder(path)) ??
      Promise.resolve(null),
    viewChildren: (key: string) => live()?.viewChildren(key),
    beginRename: (key: string) => live()?.beginRename(key),
    handleLinkClick: (key: unknown, event: unknown) => live()?.handleLinkClick(key, event) ?? false,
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
  target[KEY] = Object.freeze(bridge);
  return bridge;
}

export function isForeignManagedList(target: Target): boolean {
  const existing = target[KEY];
  if (!existing || typeof existing !== "object") {
    return Boolean(existing);
  }
  return !slots.has(existing);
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
