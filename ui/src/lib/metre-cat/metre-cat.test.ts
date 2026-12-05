import { describe, expect, it } from "vitest";
import { ERROR_MS, frameIndex, SLEEP_AFTER_MS, stateFor } from "./metre-cat.js";
import type { RunViewDetail } from "./metre-cat.js";

describe("stateFor", () => {
  it("returns stopped for offline and offline-idle kinds", () => {
    expect(stateFor({ kind: "offline" })).toBe("stopped");
    expect(stateFor({ kind: "offline-idle" })).toBe("stopped");
  });

  it("returns ask for an ask kind or an asking live state", () => {
    expect(stateFor({ kind: "ask" })).toBe("ask");
    expect(stateFor({ live: { state: "asking" } })).toBe("ask");
  });

  it("returns error for a stopped kind with an error outcome, else stopped", () => {
    expect(stateFor({ kind: "stopped", ended: { outcome: "error" } })).toBe("error");
    expect(stateFor({ kind: "stopped", ended: { outcome: "ok" } })).toBe("stopped");
    expect(stateFor({ kind: "stopped" })).toBe("stopped");
  });

  it("returns stopped for an interrupted kind, not done or waiting", () => {
    expect(stateFor({ kind: "interrupted" })).toBe("stopped");
  });

  it("returns done for a done kind", () => {
    expect(stateFor({ kind: "done" })).toBe("done");
  });

  it("returns waiting for a wait kind", () => {
    expect(stateFor({ kind: "wait" })).toBe("waiting");
  });

  it("returns review for review and fix kinds", () => {
    expect(stateFor({ kind: "review" })).toBe("review");
    expect(stateFor({ kind: "fix" })).toBe("review");
  });

  it("returns error when live.active and a recent toolError, within ERROR_MS", () => {
    const now = 100_000;
    expect(stateFor({ live: { active: true, toolError: now - (ERROR_MS - 1) } }, now)).toBe(
      "error",
    );
  });

  it("does not treat a stale toolError (at or past ERROR_MS) as error", () => {
    const now = 100_000;
    const detail: RunViewDetail = {
      live: { active: true, toolError: now - ERROR_MS, state: "working" },
    };
    expect(stateFor(detail, now)).not.toBe("error");
  });

  it("maps a known live.tool via KIND_STATE when working", () => {
    expect(stateFor({ live: { active: true, state: "working", tool: "create" } })).toBe("create");
    expect(stateFor({ live: { active: true, state: "working", tool: "delete" } })).toBe("write");
    expect(stateFor({ live: { active: true, state: "working", tool: "download" } })).toBe("search");
    expect(stateFor({ live: { active: true, state: "working", tool: "wait" } })).toBe("waiting");
  });

  it("maps pinkie_session_start/pinkie_mode_ask toolName to dispatch when working and tool is unmapped", () => {
    expect(
      stateFor({ live: { active: true, state: "working", toolName: "pinkie_session_start" } }),
    ).toBe("dispatch");
    expect(
      stateFor({ live: { active: true, state: "working", toolName: "pinkie_mode_ask" } }),
    ).toBe("dispatch");
  });

  it("maps an image toolName to image when working", () => {
    expect(stateFor({ live: { active: true, state: "working", toolName: "image" } })).toBe("image");
  });

  it("matches toolName against the write/search/read/exec regexes in priority order when working", () => {
    expect(stateFor({ live: { active: true, state: "working", toolName: "edit" } })).toBe("write");
    expect(stateFor({ live: { active: true, state: "working", toolName: "web_search" } })).toBe(
      "search",
    );
    expect(stateFor({ live: { active: true, state: "working", toolName: "grep" } })).toBe("read");
    expect(stateFor({ live: { active: true, state: "working", toolName: "bash" } })).toBe("exec");
  });

  it("falls back to exec when working with an unrecognized toolName", () => {
    expect(
      stateFor({ live: { active: true, state: "working", toolName: "something_unknown" } }),
    ).toBe("exec");
  });

  it("returns write when live.active and live.state is writing", () => {
    expect(stateFor({ live: { active: true, state: "writing" } })).toBe("write");
  });

  it("returns think when live.active with neither working nor writing state", () => {
    expect(stateFor({ live: { active: true, state: "something-else" } })).toBe("think");
  });

  it("returns exec for the steps/bg/remedy/alt/recheck/trial kinds", () => {
    for (const kind of ["steps", "bg", "remedy", "alt", "recheck", "trial"]) {
      expect(stateFor({ kind })).toBe("exec");
    }
  });

  it("returns idle when not idle long enough, else sleep, once SLEEP_AFTER_MS has elapsed", () => {
    const idleSince = 0;
    expect(stateFor({}, SLEEP_AFTER_MS - 1, idleSince)).toBe("idle");
    expect(stateFor({}, SLEEP_AFTER_MS, idleSince)).toBe("sleep");
  });

  it("defaults now and idleSince so a bare call without detail returns idle", () => {
    expect(stateFor()).toBe("idle");
  });
});

describe("frameIndex", () => {
  const def = { frames: [0, 1, 2, 3], fps: 8 };

  it("returns 0 when reduced motion is on", () => {
    expect(frameIndex("read", def, 100, true, null)).toBe(0);
  });

  it("returns 0 when def is missing", () => {
    expect(frameIndex("read", null, 100, false, null)).toBe(0);
    expect(frameIndex("read", undefined, 100, false, null)).toBe(0);
  });

  it("returns 0 when def has fewer than two frames", () => {
    expect(frameIndex("read", { frames: [0], fps: 8 }, 100, false, null)).toBe(0);
  });

  it("returns 0 for idle with no blink in progress", () => {
    expect(frameIndex("idle", def, 100, false, null)).toBe(0);
  });

  it("steps through the blink frames once blinkAt is set, for idle", () => {
    expect(frameIndex("idle", def, 10, false, 10)).toBe(0);
    expect(frameIndex("idle", def, 11, false, 10)).toBe(1);
  });

  it("resets to 0 once the idle blink step runs past the frame count", () => {
    expect(frameIndex("idle", def, 10 + 4, false, 10)).toBe(0);
  });

  it("resets to 0 if tick is somehow before blinkAt (negative step)", () => {
    expect(frameIndex("idle", def, 5, false, 10)).toBe(0);
  });

  it("loops continuously through the frames at def.fps against an 8-tick-per-second base for non-idle states", () => {
    expect(frameIndex("read", def, 0, false, null)).toBe(0);
    expect(frameIndex("read", def, 1, false, null)).toBe(1);
    expect(frameIndex("read", def, 4, false, null)).toBe(0);
  });
});
