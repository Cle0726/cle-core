// K6 learning stage: guard the gap between the quiz controls and the composer Pinkie.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "learning-stage.css"), "utf8");

describe("learning-stage composer buddy clearance", () => {
  it("reserves space at the end of the action row so 提交答案 clears the composer buddy", () => {
    const actions = css.match(/\.laolao-learning-stage__actions\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(actions).toMatch(/justify-content:\s*flex-end/);
    // The buddy is 168px at right:72px (132px at right:36px below 850px) and
    // reaches over the stage's bottom-right corner; the button row must end
    // before it. Removing this padding regresses into the overlapping shot.
    expect(actions).toMatch(/padding-right:\s*(?:7[6-9]|[89]\d|\d{3,})px/);
  });
});
