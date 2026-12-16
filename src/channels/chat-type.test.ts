// Chat type tests cover channel conversation kind normalization.
import { describe, expect, it } from "vitest";
import { normalizeChatType } from "./chat-type.js";

describe("normalizeChatType", () => {
  it("maps direct and dm labels to direct", () => {
    expect(normalizeChatType("direct")).toBe("direct");
    expect(normalizeChatType("dm")).toBe("direct");
  });

  it("maps group and channel labels", () => {
    expect(normalizeChatType("group")).toBe("group");
    expect(normalizeChatType("channel")).toBe("channel");
  });

  it("is case-insensitive and trims whitespace", () => {
    expect(normalizeChatType(" DM ")).toBe("direct");
    expect(normalizeChatType("Group")).toBe("group");
    expect(normalizeChatType("CHANNEL")).toBe("channel");
  });

  it("returns undefined for empty, missing, or unknown labels", () => {
    expect(normalizeChatType(undefined)).toBeUndefined();
    expect(normalizeChatType("")).toBeUndefined();
    expect(normalizeChatType("   ")).toBeUndefined();
    expect(normalizeChatType("thread")).toBeUndefined();
  });
});
