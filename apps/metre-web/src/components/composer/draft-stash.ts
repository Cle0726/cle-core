// Per-session draft stash (K6 migration of the legacy laolao-metre-stash.js
// injection): "put what I'm writing away for now, take it back later".
// Pure module: no DOM, no gateway access, no window globals -- the host
// injects the storage. Stashes stay on this machine only.
//
// Same storage key and limits as the injection (`pinkie.metreStash.v1:<session>`,
// at most 20 per session, newest first), so stashes made before the migration
// are still there afterwards. A stored list that is not a valid array of
// {id, text, at} reads as `null` ("stash unavailable") rather than an empty
// list, so a corrupted entry is never silently overwritten.

export const DRAFT_STASH_STORAGE_PREFIX = "pinkie.metreStash.v1:";
export const MAX_DRAFT_STASH = 20;

export interface DraftStashItem {
  readonly id: string;
  readonly text: string;
  readonly at: number;
}

export interface DraftStashStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function isItem(value: unknown): value is DraftStashItem {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value as Record<string, unknown>;
  return typeof raw.id === "string" && typeof raw.text === "string" && raw.text.length > 0;
}

/** `null` means the stash is unusable (no storage, storage error, or malformed data). */
export function loadDraftStash(
  storage: DraftStashStorage | null,
  sessionKey: string,
): readonly DraftStashItem[] | null {
  if (!storage || !sessionKey) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(storage.getItem(DRAFT_STASH_STORAGE_PREFIX + sessionKey) ?? "[]");
    if (!Array.isArray(parsed) || !parsed.every(isItem)) {
      return null;
    }
    // Restore and delete address one draft by ID. Never write back an ambiguous list.
    return new Set(parsed.map((entry) => entry.id)).size === parsed.length ? parsed : null;
  } catch {
    return null;
  }
}

/** False when the write failed (storage full or unavailable); an empty list removes the key. */
export function saveDraftStash(
  storage: DraftStashStorage | null,
  sessionKey: string,
  items: readonly DraftStashItem[],
): boolean {
  if (!storage || !sessionKey) {
    return false;
  }
  const key = DRAFT_STASH_STORAGE_PREFIX + sessionKey;
  try {
    if (items.length > 0) {
      storage.setItem(key, JSON.stringify(items));
    } else {
      storage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}

/** Newest first. Returns `null` when full or the ID already exists (the caller keeps the draft). */
export function pushDraftStash(
  items: readonly DraftStashItem[],
  item: DraftStashItem,
): readonly DraftStashItem[] | null {
  if (items.length >= MAX_DRAFT_STASH || items.some((existing) => existing.id === item.id)) {
    return null;
  }
  return [item, ...items];
}

export function removeDraftStash(items: readonly DraftStashItem[], id: string): readonly DraftStashItem[] {
  return items.filter((item) => item.id !== id);
}

/** Whitespace collapsed, cut to `max` code points with a trailing ellipsis. */
export function clipDraft(text: string, max: number): string {
  const chars = [...String(text).replace(/\s+/g, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

/** Relative time label, same wording as the injection. */
export function stashAgo(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) {
    return "刚才";
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} 分钟前`;
  }
  if (seconds < 86400) {
    return `${Math.floor(seconds / 3600)} 小时前`;
  }
  return `${Math.floor(seconds / 86400)} 天前`;
}

export function newDraftStashId(now: number): string {
  return now.toString(36) + Math.random().toString(36).slice(2, 6);
}
