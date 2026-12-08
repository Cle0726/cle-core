// K8-4 (K8-3 K2): board control state kept in the thread event stream.
//
// `metre.board.pause / stopAll / resume` append a `metre.board.control` event on the parent
// (Metre) thread; the state below is a pure reduction of those events, so a replay or a
// fresh snapshot always agrees with what the write methods did.

import type { ThreadEventEnvelope } from "./thread-events.js";

export const METRE_BOARD_CONTROL_KIND = "metre.board.control";

export type BoardControlAction = "pause" | "stopAll" | "resume";

export type BoardLastStop = {
  at: number;
  stoppedThreadIds: string[];
  failedThreadIds: string[];
};

export type BoardControlState = {
  paused: boolean;
  pausedAt: number | null;
  lastStop: BoardLastStop | null;
};

export function emptyBoardControl(): BoardControlState {
  return { paused: false, pausedAt: null, lastStop: null };
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** Reduce control events (any order, any thread) into the current control state. */
export function reduceBoardControl(
  events: readonly ThreadEventEnvelope[] | null | undefined,
): BoardControlState {
  const state = emptyBoardControl();
  const controls = (events ?? [])
    .filter((event) => event.kind === METRE_BOARD_CONTROL_KIND)
    .toSorted((a, b) => a.sequence - b.sequence || a.at - b.at);
  for (const event of controls) {
    const payload =
      event.payload && typeof event.payload === "object"
        ? (event.payload as Record<string, unknown>)
        : {};
    switch (payload.action) {
      case "pause":
        state.paused = true;
        state.pausedAt ??= event.at;
        break;
      case "stopAll":
        state.paused = true;
        state.pausedAt ??= event.at;
        state.lastStop = {
          at: event.at,
          stoppedThreadIds: strings(payload.stoppedThreadIds),
          failedThreadIds: strings(payload.failedThreadIds),
        };
        break;
      case "resume":
        state.paused = false;
        state.pausedAt = null;
        state.lastStop = null;
        break;
      default:
        break;
    }
  }
  return state;
}

/** True when any control event exists, so snapshots stay unchanged for untouched boards. */
export function hasBoardControlEvents(events: readonly ThreadEventEnvelope[]): boolean {
  return events.some((event) => event.kind === METRE_BOARD_CONTROL_KIND);
}
