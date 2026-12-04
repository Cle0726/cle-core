import { describe, expect, it } from "vitest";
import {
  createFirstPersonController,
  isFirstPersonSpeech,
  isPathLikeLinkText,
  type FirstPersonScope,
} from "./first-person-controller.ts";

function scope(extra: Partial<FirstPersonScope> = {}): FirstPersonScope {
  return {
    inSpeech: true,
    inSkippedElement: false,
    inToolGroupWithoutTextRow: false,
    betweenRules: false,
    pathLikeLink: false,
    ...extra,
  };
}

describe("K6-15c first-person scoping planner", () => {
  it("rejects non-speech contexts", () => {
    expect(isFirstPersonSpeech(scope({ inSpeech: false }))).toBe(false);
    expect(isFirstPersonSpeech(scope({ inSkippedElement: true }))).toBe(false);
    expect(isFirstPersonSpeech(scope({ inToolGroupWithoutTextRow: true }))).toBe(false);
    expect(isFirstPersonSpeech(scope({ betweenRules: true }))).toBe(false);
    expect(isFirstPersonSpeech(scope({ pathLikeLink: true }))).toBe(false);
    expect(isFirstPersonSpeech(scope())).toBe(true);
  });

  it("recognises path-like link text", () => {
    expect(isPathLikeLinkText("/Users/我/简历.docx")).toBe(true);
    expect(isPathLikeLinkText("https://example.com/我")).toBe(true);
    expect(isPathLikeLinkText("我的链接")).toBe(false);
  });

  it("plans a rewrite only for Pinkie speech outside Metre", () => {
    const plan = createFirstPersonController();
    expect(plan.plan("我来帮你", scope())).toEqual({ apply: true, text: "碧琪来帮你" });
    expect(plan.plan("我来帮你", scope({ mode: "metre" }))).toEqual({
      apply: false,
      text: "我来帮你",
    });
    expect(plan.plan("我来帮你", scope({ inSkippedElement: true }))).toEqual({
      apply: false,
      text: "我来帮你",
    });
  });

  it("does not apply when the text has no 我", () => {
    const plan = createFirstPersonController();
    expect(plan.plan("hello", scope())).toEqual({ apply: false, text: "hello" });
  });
});
