// Peer kind match tests cover group/channel compatibility in routing.
import { describe, expect, it } from "vitest";
import type { ChatType } from "../channels/chat-type.js";
import { peerKindMatches } from "./peer-kind-match.js";

describe("peerKindMatches", () => {
  const kinds: ChatType[] = ["direct", "group", "channel"];

  it.each(kinds)("matches identical kind %s", (kind) => {
    expect(peerKindMatches(kind, kind)).toBe(true);
  });

  it("treats group and channel as compatible in both directions", () => {
    expect(peerKindMatches("group", "channel")).toBe(true);
    expect(peerKindMatches("channel", "group")).toBe(true);
  });

  it("never matches direct against group or channel", () => {
    expect(peerKindMatches("direct", "group")).toBe(false);
    expect(peerKindMatches("direct", "channel")).toBe(false);
    expect(peerKindMatches("group", "direct")).toBe(false);
    expect(peerKindMatches("channel", "direct")).toBe(false);
  });
});
