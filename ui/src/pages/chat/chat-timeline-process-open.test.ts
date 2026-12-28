// The run card stays on screen while the job is going and folds once it is done.
import { describe, expect, it } from "vitest";
import { pinkieProcessOpen, pinkieTimelineView } from "./chat-timeline-view.ts";

describe("run card open state", () => {
  it("follows the job state the timeline gave the card", () => {
    expect(pinkieProcessOpen({ key: "open-test:a", processOpen: true })).toBe(true);
    expect(pinkieProcessOpen({ key: "open-test:a", processOpen: false })).toBe(false);
    expect(pinkieProcessOpen({ key: "open-test:b", processUnfinished: true })).toBe(true);
  });

  it("stays open while a sub-agent of the current job is running", () => {
    const card = { key: "open-test:d", processOpen: false, processJob: true };
    expect(pinkieProcessOpen(card, true)).toBe(true);
    expect(pinkieProcessOpen(card, false)).toBe(false);
    expect(pinkieProcessOpen({ ...card, processJob: false }, true)).toBe(false);
  });

  it("keeps the choice made by a click", () => {
    const key = "open-test:c";
    pinkieProcessOpen({ key });
    pinkieTimelineView(key).processChoice = true;
    expect(pinkieProcessOpen({ key })).toBe(true);
    pinkieTimelineView(key).processChoice = false;
    expect(pinkieProcessOpen({ key, processLive: true })).toBe(false);
  });
});
