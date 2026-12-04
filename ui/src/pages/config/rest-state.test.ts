// K6-18 settings family: pure rest / auto-easing decisions from laolao-rest.js.
import { describe, expect, it } from "vitest";
import {
  AWAY_BLUR_MS,
  AWAY_IDLE_MS,
  CALM_MS,
  EASE_LADDER,
  RUN_GRACE_MS,
  WINDOW_MS,
  clampLevel,
  closeEaseWindow,
  decideRest,
  isSlowFrame,
  nextRefreshMs,
  nextRunEndedAt,
} from "./rest-state.ts";

const base = {
  now: 1_000_000,
  lastInputAt: 1_000_000,
  blurredAt: 0,
  runEndedAt: 1_000_000,
  running: false,
  hidden: false,
  reducedMotion: false,
  staging: false,
};

describe("decideRest", () => {
  it("stays awake until 20s blurred or 5 minutes idle", () => {
    expect(decideRest({ ...base, blurredAt: base.now - AWAY_BLUR_MS + 1 })).toEqual({
      away: false,
      rest: false,
    });
    expect(decideRest({ ...base, blurredAt: base.now - AWAY_BLUR_MS })).toEqual({
      away: true,
      rest: false,
    });
    expect(decideRest({ ...base, lastInputAt: base.now - AWAY_IDLE_MS })).toEqual({
      away: true,
      rest: false,
    });
  });

  it("rests only when away, idle from work for 30s and not running", () => {
    const away = { ...base, blurredAt: base.now - AWAY_BLUR_MS };
    expect(decideRest({ ...away, runEndedAt: base.now - RUN_GRACE_MS + 1 })).toEqual({
      away: true,
      rest: false,
    });
    expect(decideRest({ ...away, runEndedAt: base.now - RUN_GRACE_MS })).toEqual({
      away: true,
      rest: true,
    });
    expect(decideRest({ ...away, runEndedAt: base.now - RUN_GRACE_MS, running: true })).toEqual({
      away: true,
      rest: false,
    });
  });

  it("never rests when hidden, reduced-motion or staging", () => {
    const away = {
      ...base,
      blurredAt: base.now - AWAY_BLUR_MS,
      runEndedAt: base.now - RUN_GRACE_MS,
    };
    expect(decideRest({ ...away, hidden: true })).toEqual({ away: false, rest: false });
    expect(decideRest({ ...away, reducedMotion: true })).toEqual({ away: false, rest: false });
    expect(decideRest({ ...away, staging: true })).toEqual({ away: false, rest: false });
  });
});

describe("nextRunEndedAt", () => {
  it("records the stop, ignores ongoing runs, and resets during staging", () => {
    expect(nextRunEndedAt(100, 500, true, false, false)).toBe(500);
    expect(nextRunEndedAt(100, 500, false, false, false)).toBe(100);
    expect(nextRunEndedAt(100, 500, true, false, true)).toBe(500);
    expect(nextRunEndedAt(100, 500, false, true, false)).toBe(100);
  });
});

describe("closeEaseWindow", () => {
  const win = {
    now: 10_000,
    windowStart: 10_000 - WINDOW_MS,
    frames: 10,
    slowMs: 4_000,
    level: 0,
    badStreak: 0,
    calmSince: 0,
    allowed: true,
  };

  it("lowers one rung only after three consecutive bad windows", () => {
    const one = closeEaseWindow({ ...win, badStreak: 1 });
    expect(one.level).toBe(0);
    expect(one.badStreak).toBe(2);
    const three = closeEaseWindow({ ...win, badStreak: 2 });
    expect(three.level).toBe(1);
    expect(three.badStreak).toBe(0);
    expect(three.calmSince).toBe(win.now);
    expect(three.windowStart).toBe(win.now);
  });

  it("needs at least 5 frames and over half the window in slow frames", () => {
    expect(closeEaseWindow({ ...win, frames: 4 }).badStreak).toBe(0);
    expect(closeEaseWindow({ ...win, slowMs: 2_500, badStreak: 2 }).level).toBe(0);
  });

  it("raises one rung after 60 calm seconds, and snaps to 0 when disabled", () => {
    const raised = closeEaseWindow({
      ...win,
      frames: 0,
      slowMs: 0,
      level: 1,
      calmSince: win.now - CALM_MS,
      badStreak: 2,
    });
    expect(raised.level).toBe(0);
    expect(raised.badStreak).toBe(0);
    expect(closeEaseWindow({ ...win, level: 2, allowed: false })).toMatchObject({
      level: 0,
      badStreak: 0,
      calmSince: win.now,
    });
  });

  it("caps levels at the ladder bounds", () => {
    expect(clampLevel(-1)).toBe(0);
    expect(clampLevel(99)).toBe(EASE_LADDER.length - 1);
    expect(EASE_LADDER[2]).toEqual({
      "effects.ambientFps": 20,
      "render.pixelRatio": "low",
      "effects.particles": 0.5,
    });
  });
});

describe("frame timing", () => {
  it("marks a frame slow only above 50ms and 3x the observed refresh", () => {
    expect(isSlowFrame(60, 16.7)).toBe(true);
    expect(isSlowFrame(40, 16.7)).toBe(false);
    expect(isSlowFrame(60, 30)).toBe(false);
  });

  it("uses shorter gaps and relaxes slowly, floored at 4ms", () => {
    expect(nextRefreshMs(10, 16.7)).toBe(10);
    expect(nextRefreshMs(20, 16.7)).toBeCloseTo(16.7 * 1.0005, 4);
    expect(nextRefreshMs(100, 4)).toBeCloseTo(4 * 1.0005, 4);
  });
});
