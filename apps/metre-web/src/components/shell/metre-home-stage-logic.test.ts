import { describe, expect, it } from "vitest";
import { catStatusLabel, STAGE_MIN_HEIGHT_PX, STAGE_RECAP_OVERLAP_PX } from "./metre-home-stage-logic.ts";

describe("catStatusLabel", () => {
  it("labels known statuses in Chinese", () => {
    expect(catStatusLabel("think")).toBe("想着");
    expect(catStatusLabel("error")).toBe("出错了");
    expect(catStatusLabel("done")).toBe("做完了");
    expect(catStatusLabel("idle")).toBe("闲着");
  });

  it("falls back to the idle label for an unknown or empty status", () => {
    expect(catStatusLabel("not-a-real-status")).toBe("闲着");
    expect(catStatusLabel("")).toBe("闲着");
  });
});

describe("stage layout constants", () => {
  it("keeps the documented minimum stage height and zero recap overlap", () => {
    expect(STAGE_MIN_HEIGHT_PX).toBe(180);
    expect(STAGE_RECAP_OVERLAP_PX).toBe(0);
  });
});
