import { describe, expect, it } from "vitest";
import { buildClassicUrl, isClassicTargetMode, ClassicSwitchEvent } from "./classic-switch.ts";

describe("classic-switch", () => {
  it("builds /?mode=&session= and encodes the key", () => {
    expect(buildClassicUrl({ mode: "chat", sessionKey: "agent:metre:x y" })).toBe("/?mode=chat&session=agent%3Ametre%3Ax+y");
  });
  it("defaults to metre and drops an empty session", () => {
    expect(buildClassicUrl({})).toBe("/?mode=metre");
    expect(buildClassicUrl({ sessionKey: "" })).toBe("/?mode=metre");
  });
  it("accepts only known modes", () => {
    expect(isClassicTargetMode("learning")).toBe(true);
    expect(isClassicTargetMode("x")).toBe(false);
  });
  it("event bubbles and is composed", () => {
    const e = new ClassicSwitchEvent();
    expect(e.type).toBe("metre-classic-switch");
    expect(e.bubbles && e.composed).toBe(true);
  });
});
