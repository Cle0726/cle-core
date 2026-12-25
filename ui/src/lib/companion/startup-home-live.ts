/**
 * Pinkie's written opening phrases. The legacy home starts with its ordinary
 * copy unless the preceding request succeeded, in which case it reserves the
 * greeting line for up to six seconds. A late answer belongs to the next home
 * opening, never an already visible greeting.
 */
import {
  formatDayKey,
  formatRelativeWhen,
  timeBucket,
  type StartupHomeMode,
} from "./startup-home-data.ts";

export type StartupHomeLiveStorage = Pick<Storage, "getItem" | "setItem"> &
  Partial<Pick<Storage, "removeItem">>;

const LIVE_KEY = "laolao:startup-home-live";
const LIVE_WAIT = 6000;

type Recent = ReadonlyArray<{ readonly title: string; readonly at: number }>;
type LiveSlot = {
  text: string | null;
  late?: string;
  asked: boolean;
  deadline: number;
  timer: number | null;
};

type LiveOptions = {
  storage: StartupHomeLiveStorage | null;
  random: () => number;
  now: () => number;
  setTimeout: (callback: () => void, delay: number) => number;
  clearTimeout: (id: number) => void;
  schedule: () => void;
  getRpc: () =>
    | ((method: string, params: Record<string, unknown>, timeoutMs: number) => Promise<unknown>)
    | null
    | undefined;
};

export function createStartupHomeLiveLines(options: LiveOptions) {
  const slots = new Map<string, LiveSlot>();
  let disposed = false;
  let lastLive: string | null = null;
  try {
    lastLive = options.storage?.getItem(LIVE_KEY) ?? null;
  } catch {
    // A blocked store is treated as a fresh profile.
  }

  function clearWait(slot: LiveSlot): void {
    if (slot.timer !== null) {
      options.clearTimeout(slot.timer);
      slot.timer = null;
    }
  }

  function endWait(slot: LiveSlot, text: string): void {
    if (slot.text === null) {
      slot.text = text;
      clearWait(slot);
      options.schedule();
    }
  }

  function expire(slot: LiveSlot): void {
    if (slot.text === null && options.now() >= slot.deadline) {
      endWait(slot, "");
    }
  }

  function accept(slot: LiveSlot, raw: unknown): void {
    if (disposed) {
      return;
    }
    const lines = raw && typeof raw === "object" && "lines" in raw ? raw.lines : null;
    const written = Array.isArray(lines)
      ? lines.filter((line): line is string => typeof line === "string" && Boolean(line))
      : [];
    const fresh = written.filter((line) => line !== lastLive);
    const choices = fresh.length ? fresh : written;
    const pick = choices[Math.floor(options.random() * choices.length)] || "";
    try {
      if (pick) {
        options.storage?.setItem(LIVE_KEY, pick);
      } else {
        options.storage?.removeItem?.(LIVE_KEY);
      }
    } catch {
      // Storage affects the next opening only; the in-memory result is valid.
    }
    lastLive = pick || null;
    // A throttled or paused home can receive the reply before its delayed
    // timeout callback. Keep the same six-second deadline in that case.
    expire(slot);
    if (slot.text === null) {
      endWait(slot, pick);
    } else {
      slot.late = pick;
    }
  }

  function getLine(
    selected: StartupHomeMode,
    date: Date,
    opening: boolean,
    recent: Recent | undefined,
  ): string | null {
    if (disposed || selected === "metre") {
      return "";
    }
    const day = formatDayKey(date);
    const key = `${day}:${selected}:${timeBucket(date)}`;
    let slot = slots.get(key);
    if (!slot) {
      slot = {
        text: lastLive === null ? "" : null,
        asked: false,
        deadline: options.now() + LIVE_WAIT,
        timer: null,
      };
      slots.set(key, slot);
    }
    expire(slot);
    if (opening && !slot.text && slot.late) {
      slot.text = slot.late;
    }
    if (slot.text === null && slot.timer === null) {
      const waiting = slot;
      waiting.timer = options.setTimeout(
        () => {
          waiting.timer = null;
          endWait(waiting, "");
        },
        Math.max(0, Math.ceil(waiting.deadline - options.now())),
      );
    }
    const rpc = options.getRpc();
    if (!slot.asked && recent !== undefined && rpc) {
      const pending = slot;
      pending.asked = true;
      try {
        void rpc(
          "pinkie.home.lines",
          {
            mode: selected,
            date: day,
            hour: date.getHours(),
            recent: recent.map((item) => ({
              title: item.title,
              when: formatRelativeWhen(item.at, date),
            })),
          },
          30_000,
        )
          .then((raw) => accept(pending, raw))
          .catch(() => {
            if (!disposed) {
              endWait(pending, "");
            }
          });
      } catch {
        endWait(pending, "");
      }
    }
    return slot.text;
  }

  function suspend(): void {
    for (const slot of slots.values()) {
      clearWait(slot);
    }
  }

  function destroy(): void {
    disposed = true;
    suspend();
    slots.clear();
  }

  return { getLine, suspend, destroy };
}
