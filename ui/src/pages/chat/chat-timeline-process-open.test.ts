// The run card holds what was read and run; only the answer belongs in the chat.
import { describe, expect, it } from "vitest";
import { pinkieProcessOpen, pinkieTimelineView } from "./chat-timeline-view.ts";

describe("run card open state", () => {
  it("is open while working or unfinished, and folds once answered", () => {
    expect(pinkieProcessOpen({ key: "open-test:a", processLive: true })).toBe(true);
    expect(pinkieProcessOpen({ key: "open-test:a", processLive: false })).toBe(false);
    expect(pinkieProcessOpen({ key: "open-test:b", processUnfinished: true })).toBe(true);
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
