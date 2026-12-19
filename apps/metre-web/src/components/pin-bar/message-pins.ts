// Per-session pinned chat messages (K6 migration of the legacy
// laolao-metre-pins.js injection). Pure module: no DOM, no gateway access,
// no window globals -- the host injects the storage.
//
// Pins are stored under the same key the injection used
// (`pinkie.metre.pins:<session>`), so pins a user already made keep working
// after the migration. Each pin keeps its own role + 140-char preview, so the
// pinned list stays readable (and unpinnable) even when the message is not in
// the currently loaded history window.
//
// A pin id must survive history paging/compaction, so it never uses the
// position in the loaded window: the message's own envelope id when present,
// otherwise role + timestamp + a short hash of the text (two messages can
// share a timestamp -- seeded/imported history does), and only as a last
// resort the per-thread sequence number.

export const MESSAGE_PINS_STORAGE_PREFIX = "pinkie.metre.pins:";
/** Pinning beyond this drops the oldest pin first. */
export const MAX_MESSAGE_PINS = 50;
/** Stored preview length (characters). */
export const MESSAGE_PIN_PREVIEW_LENGTH = 140;

export type MessagePinRole = "user" | "assistant";

export interface MessagePin {
  readonly id: string;
  readonly role: MessagePinRole;
  readonly text: string;
  readonly at: number;
}

export interface MessagePinStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Pins only apply to Metre sessions, same as the injection. */
export function isPinnableSessionKey(sessionKey: string): boolean {
  return sessionKey.startsWith("agent:metre:");
}

/** djb2-xor over the first 400 code points, base36 -- same as the injection. */
export function hashPinText(text: string): string {
  let h = 5381;
  for (const ch of String(text).slice(0, 400)) {
    h = ((h * 33) ^ (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return h.toString(36);
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The preview stored with a pin: whitespace collapsed, first 140 characters. */
export function pinPreview(text: string): string {
  const preview: string[] = [];
  for (const point of collapseWhitespace(String(text))) {
    preview.push(point);
    if (preview.length === MESSAGE_PIN_PREVIEW_LENGTH) {
      break;
    }
  }
  return preview.join("");
}

export interface PinIdSource {
  readonly id?: string;
  readonly at?: number;
  readonly sequence: number;
}

/** A pin id that stays the same across history paging (see header). */
export function pinIdFor(source: PinIdSource, role: MessagePinRole, text: string): string {
  if (typeof source.id === "string" && source.id.length > 0) {
    return source.id;
  }
  if (typeof source.at === "number" && Number.isFinite(source.at)) {
    return `${role}:${source.at}:${hashPinText(collapseWhitespace(text))}`;
  }
  return `seq:${source.sequence}`;
}

function normalizePin(value: unknown): MessagePin | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || raw.id.length === 0) {
    return null;
  }
  return {
    id: raw.id,
    role: raw.role === "user" ? "user" : "assistant",
    text: typeof raw.text === "string" ? raw.text : "",
    at: typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0,
  };
}

/** Never throws: missing key, bad JSON, wrong shape or storage failure all read as no pins. */
export function loadMessagePins(
  storage: MessagePinStorage | null,
  sessionKey: string,
): readonly MessagePin[] {
  if (!storage || !isPinnableSessionKey(sessionKey)) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(storage.getItem(MESSAGE_PINS_STORAGE_PREFIX + sessionKey) ?? "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    // Rows are keyed by ID. Keep the last occurrence in append order.
    const pins = new Map<string, MessagePin>();
    for (const entry of parsed) {
      const pin = normalizePin(entry);
      if (pin) {
        pins.delete(pin.id);
        pins.set(pin.id, pin);
      }
    }
    return [...pins.values()];
  } catch {
    return [];
  }
}

/** An empty list removes the key rather than storing `[]`. Never throws (quota errors are swallowed). */
export function saveMessagePins(
  storage: MessagePinStorage | null,
  sessionKey: string,
  pins: readonly MessagePin[],
): void {
  if (!storage || !isPinnableSessionKey(sessionKey)) {
    return;
  }
  const key = MESSAGE_PINS_STORAGE_PREFIX + sessionKey;
  try {
    if (pins.length > 0) {
      storage.setItem(key, JSON.stringify(pins));
    } else {
      storage.removeItem(key);
    }
  } catch {
    // Storage full or unavailable: the pin simply does not persist.
  }
}

export interface PinCandidate {
  readonly id: string;
  readonly role: MessagePinRole;
  readonly text: string;
}

/** Unpins when already pinned, otherwise appends (dropping the oldest past MAX_MESSAGE_PINS). */
export function toggleMessagePin(
  pins: readonly MessagePin[],
  candidate: PinCandidate,
  now: number,
): readonly MessagePin[] {
  if (pins.some((pin) => pin.id === candidate.id)) {
    return removeMessagePin(pins, candidate.id);
  }
  const next = [...pins, { id: candidate.id, role: candidate.role, text: pinPreview(candidate.text), at: now }];
  return next.length > MAX_MESSAGE_PINS ? next.slice(next.length - MAX_MESSAGE_PINS) : next;
}

export function removeMessagePin(pins: readonly MessagePin[], id: string): readonly MessagePin[] {
  return pins.filter((pin) => pin.id !== id);
}
