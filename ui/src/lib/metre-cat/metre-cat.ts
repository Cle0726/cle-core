/**
 * Pure animation-state and frame-index decision logic for the Metre pixel-cat
 * companion, migrated from the legacy laolao-metre-cat.js injection:
 * `stateFor()` and `frameIndex()` -- already frozen onto
 * `window.__pinkieMetreCat` as `model = {stateFor, frameIndex, SLEEP_AFTER_MS}`,
 * so this only gives that existing pure surface its own testable module.
 *
 * Zero DOM, zero canvas, zero window/document access, zero timers, zero
 * event listeners, zero RPC (pinkie.metre.memory). The sprite cache,
 * idle-animation picker (`pickAct`/`startAct`/`actFrame`), perch mounting,
 * the render/animation loop (`loop`/`paint`/`setState`), the memory chip and
 * its popover, and all `pinkie:*`/`laolao:*` event wiring all stay in the
 * injection.
 */

/** How long, in milliseconds, the cat must sit idle before it falls asleep. */
export const SLEEP_AFTER_MS = 10 * 60_000;

/** How long an error tool call keeps the cat in the "error" state after it happened, in milliseconds. */
export const ERROR_MS = 2500;

/** The minimal shape of the run-view detail this module reads. */
export interface RunViewDetail {
  kind?: string;
  live?: {
    active?: boolean;
    state?: string;
    tool?: string;
    toolName?: string;
    toolError?: number;
  };
  ended?: { outcome?: string } | null;
}

const READ_TOOLS =
  /^(?:read|workbench_read|code_search|code_refs|code_check|grep|glob|ls|find|pinkie_session_list|pinkie_sessions|pinkie_models|metre_memory|learning_library|clekk_memory)$/;
const SEARCH_TOOLS =
  /^(?:web_search|web_fetch|pinkie_search|browser|app_browser|web_gpt_activity|web_gpt)$/;
const EXEC_TOOLS = /^(?:exec|bash|process|run_tests|computer|computer_flow)$/;
const WRITE_TOOLS = /^(?:write|edit|apply_patch|code_edit|multi_edit)$/;
const KIND_STATE: Record<string, string> = {
  create: "create",
  write: "write",
  delete: "write",
  move: "write",
  install: "exec",
  build: "exec",
  git: "exec",
  download: "search",
  view: "image",
  shot: "image",
  dispatch: "dispatch",
  wait: "waiting",
  review: "review",
  manage: "read",
  models: "read",
  memory: "read",
};

/**
 * The cat's animation state for the current run-view detail: one of
 * `"stopped"`, `"ask"`, `"error"`, `"done"`, `"waiting"`, `"review"`,
 * `"dispatch"`, `"image"`, `"write"`, `"search"`, `"read"`, `"exec"`,
 * `"think"`, `"sleep"`, or `"idle"`.
 */
export function stateFor(
  detail: RunViewDetail = {},
  now: number = Date.now(),
  idleSince: number = now,
): string {
  const kind = detail.kind || "";
  const live = detail.live || {};
  const ended = detail.ended || null;
  if (kind === "offline" || kind === "offline-idle") {
    return "stopped";
  }
  if (kind === "ask" || live.state === "asking") {
    return "ask";
  }
  if (kind === "stopped") {
    return ended && ended.outcome === "error" ? "error" : "stopped";
  }
  if (kind === "interrupted") {
    return "stopped";
  }
  if (kind === "done") {
    return "done";
  }
  if (kind === "wait") {
    return "waiting";
  }
  if (kind === "review" || kind === "fix") {
    return "review";
  }
  if (live.active) {
    if (live.toolError && now - live.toolError < ERROR_MS) {
      return "error";
    }
    if (live.state === "working") {
      if (live.tool && KIND_STATE[live.tool]) {
        return KIND_STATE[live.tool];
      }
      const name = String(live.toolName || "");
      if (name === "pinkie_session_start" || name === "pinkie_mode_ask") {
        return "dispatch";
      }
      if (name === "image") {
        return "image";
      }
      if (WRITE_TOOLS.test(name)) {
        return "write";
      }
      if (SEARCH_TOOLS.test(name)) {
        return "search";
      }
      if (READ_TOOLS.test(name)) {
        return "read";
      }
      if (EXEC_TOOLS.test(name)) {
        return "exec";
      }
      return "exec";
    }
    if (live.state === "writing") {
      return "write";
    }
    return "think";
  }
  if (
    kind === "steps" ||
    kind === "bg" ||
    kind === "remedy" ||
    kind === "alt" ||
    kind === "recheck" ||
    kind === "trial"
  ) {
    return "exec";
  }
  return now - idleSince >= SLEEP_AFTER_MS ? "sleep" : "idle";
}

/** The minimal shape of a frame-set definition this module reads. */
export interface FrameDef {
  frames: unknown[];
  fps: number;
}

/**
 * The frame index to draw this tick: for `"idle"`, 0 until a blink starts
 * (`blinkAt` set), then one pass through the blink frames before resetting
 * to 0; for any other state, a continuous loop through the frames at
 * `def.fps` against an 8-ticks-per-second base. Returns 0 when motion is
 * reduced, `def` is missing, or `def.frames` has fewer than two entries.
 */
export function frameIndex(
  state: string,
  def: FrameDef | null | undefined,
  tick: number,
  reduced: boolean,
  blinkAt: number | null,
): number {
  if (reduced || !def || def.frames.length < 2) {
    return 0;
  }
  if (state === "idle") {
    if (blinkAt == null) {
      return 0;
    }
    const step = Math.floor(((tick - blinkAt) * def.fps) / 8);
    return step >= 0 && step < def.frames.length ? step : 0;
  }
  return Math.floor((tick * def.fps) / 8) % def.frames.length;
}
