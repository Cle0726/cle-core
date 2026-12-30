// Pure decision logic migrated from super-pinkie's ui/injections/laolao-rest.js
// (K6-18 settings family). No DOM, no window, no observers, no timers.
// The caller supplies the observed inputs; this module only decides the state.

export const AWAY_BLUR_MS = 20_000;
export const AWAY_IDLE_MS = 300_000;
// On a high-refresh Windows display, a foreground idle canvas alone can
// keep the renderer and GPU process busy. Don't wait five minutes to park it.
const WINDOWS_IDLE_MS = 30_000;
export const RUN_GRACE_MS = 30_000;

/** Easing levels. Every rung only tunes smoothness/detail; no visual element
 *  is ever removed. These are the existing advanced-tuning options. */
export const EASE_LADDER = [
  {},
  { "effects.ambientFps": 20, "render.pixelRatio": "low" },
  { "effects.ambientFps": 20, "render.pixelRatio": "low", "effects.particles": 0.5 },
] as const;

export type RestInputs = {
  now: number;
  lastInputAt: number;
  windows?: boolean;
  blurredAt: number; // 0 when the window has focus
  runEndedAt: number;
  running: boolean;
  hidden: boolean;
  reducedMotion: boolean;
  staging: boolean;
};

export type RestState = { away: boolean; rest: boolean };

/** Decide away / rest from the current observations. `runEndedAt` is updated
 *  by `nextRunEndedAt` before calling, so the grace period starts on the exact
 *  frame the run stops. */
export function decideRest(inputs: RestInputs): RestState {
  const blurred = inputs.blurredAt > 0 && inputs.now - inputs.blurredAt >= AWAY_BLUR_MS;
  const idleMs = inputs.windows ? WINDOWS_IDLE_MS : AWAY_IDLE_MS;
  const idle = inputs.now - inputs.lastInputAt >= idleMs;
  const away = !inputs.hidden && !inputs.reducedMotion && !inputs.staging && (blurred || idle);
  const rest = away && !inputs.running && inputs.now - inputs.runEndedAt >= RUN_GRACE_MS;
  return { away, rest };
}

/** Track the moment a run stops; staging resets it so the opening / mode
 *  transition animation is never interrupted. */
export function nextRunEndedAt(
  previous: number,
  now: number,
  wasRunning: boolean,
  running: boolean,
  staging: boolean,
): number {
  if (staging) {
    return now;
  }
  return wasRunning && !running ? now : previous;
}

const WINDOW_MS = 5_000;
const BAD_WINDOWS = 3;
const CALM_MS = 60_000;

export type EaseInputs = {
  now: number;
  windowStart: number;
  frames: number;
  slowMs: number;
  level: number;
  badStreak: number;
  calmSince: number;
  allowed: boolean;
};

export type EaseResult = {
  level: number;
  badStreak: number;
  calmSince: number;
  windowStart: number;
  frames: number;
  slowMs: number;
};

/** Close one 5s measurement window. A window is "bad" when at least 5 frames
 *  were seen and more than half the elapsed time was spent in slow frames.
 *  Three consecutive bad windows lower performance one rung; 60 calm seconds
 *  raise it one rung. When auto-easing is off, snap to level 0 immediately. */
export function closeEaseWindow(inputs: EaseInputs): EaseResult {
  const span = inputs.now - inputs.windowStart;
  const bad = inputs.frames >= 5 && inputs.slowMs / span > 0.5;
  const reset = {
    windowStart: inputs.now,
    frames: 0,
    slowMs: 0,
    badStreak: inputs.badStreak,
    calmSince: inputs.calmSince,
    level: inputs.level,
  };
  if (!inputs.allowed) {
    return { ...reset, level: 0, badStreak: 0, calmSince: inputs.now };
  }
  if (bad) {
    const streak = inputs.badStreak + 1;
    return streak >= BAD_WINDOWS
      ? { ...reset, badStreak: 0, calmSince: inputs.now, level: clampLevel(inputs.level + 1) }
      : { ...reset, badStreak: streak, calmSince: inputs.now };
  }
  return inputs.level > 0 && inputs.now - inputs.calmSince >= CALM_MS
    ? { ...reset, badStreak: 0, calmSince: inputs.now, level: clampLevel(inputs.level - 1) }
    : { ...reset, badStreak: 0 };
}

export function clampLevel(level: number): number {
  return Math.max(0, Math.min(EASE_LADDER.length - 1, level));
}

/** Is this frame interval "slow"? Compared to the display's observed refresh
 *  rate, floored at 50ms so a 30Hz screen is not penalized. */
export function isSlowFrame(gap: number, refreshMs: number): boolean {
  return gap > 50 && gap > refreshMs * 3;
}

/** Advance the observed refresh interval: use the smaller value seen, then
 *  relax slowly so a monitor change is picked up without jitter. */
export function nextRefreshMs(gap: number, refreshMs: number): number {
  return Math.max(4, gap < refreshMs ? gap : Math.min(34, refreshMs * 1.0005));
}

export { WINDOW_MS, BAD_WINDOWS, CALM_MS };
