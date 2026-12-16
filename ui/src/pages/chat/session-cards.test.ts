// Pure-function tests for the gateway-owned proposal/report/lineage cards
// (K6-26, laolao-session-cards.js). Written red-first.

import { describe, expect, it } from "vitest";
import {
  cardActions,
  cardMeasure,
  chooseAnchor,
  forkEntryId,
  manageSummary,
  plainMarkdown,
  proposalState,
  type SessionCard,
} from "./session-cards.ts";

function card(overrides: Partial<SessionCard> = {}): SessionCard {
  return { kind: "proposal", state: "pending", ...overrides };
}

describe("proposalState", () => {
  it("passes through any non-pending state unchanged", () => {
    expect(proposalState(card({ state: "dismissed" }))).toBe("dismissed");
    expect(proposalState(card({ state: "started" }))).toBe("started");
  });

  it("stays pending before the expiry time", () => {
    expect(proposalState(card({ state: "pending", expiresAt: 2000 }), 1000)).toBe("pending");
  });

  it("expires at or after the expiry time", () => {
    expect(proposalState(card({ state: "pending", expiresAt: 1000 }), 1000)).toBe("expired");
    expect(proposalState(card({ state: "pending", expiresAt: 1000 }), 2000)).toBe("expired");
  });
});

describe("manageSummary", () => {
  it("describes a non-rename action on its target", () => {
    expect(
      manageSummary(card({ action: "archive", actionName: "归档", targetTitle: "周报" })),
    ).toBe("归档「周报」");
  });

  it("falls back to the raw action name and a generic target label", () => {
    expect(manageSummary(card({ action: "stop" }))).toBe("stop「会话」");
  });

  it("appends the new title for a rename with a title", () => {
    expect(
      manageSummary(
        card({ action: "rename", actionName: "重命名", targetTitle: "旧名", title: "新名" }),
      ),
    ).toBe("重命名「旧名」 → 「新名」");
  });

  it("does not append an arrow for a rename with no title", () => {
    expect(
      manageSummary(card({ action: "rename", actionName: "重命名", targetTitle: "旧名" })),
    ).toBe("重命名「旧名」");
  });
});

describe("cardActions", () => {
  it("offers confirm/skip for a pending manage card", () => {
    expect(cardActions(card({ kind: "manage", state: "pending", actionName: "归档" }), 0)).toEqual([
      ["run", "确认归档"],
      ["dismiss", "不用了"],
    ]);
  });

  it("offers nothing for a non-pending manage card", () => {
    expect(cardActions(card({ kind: "manage", state: "dismissed" }), 0)).toEqual([]);
  });

  it("offers adopt/reject for a pending metre-role-draft card", () => {
    expect(cardActions(card({ kind: "metre-role-draft", state: "pending" }), 0)).toEqual([
      ["adopt", "采用"],
      ["reject", "不要"],
    ]);
  });

  it("offers nothing for a non-pending metre-role-draft card", () => {
    expect(cardActions(card({ kind: "metre-role-draft", state: "here" }), 0)).toEqual([]);
  });

  it("offers start-new-session/dismiss for a pending offer proposal", () => {
    expect(
      cardActions(card({ kind: "proposal", state: "pending", initiation: "offer" }), 0),
    ).toEqual([
      ["start", "开新会话"],
      ["here", "就在这里做"],
    ]);
  });

  it("offers start/dismiss for a pending non-offer proposal", () => {
    expect(cardActions(card({ kind: "proposal", state: "pending" }), 0)).toEqual([
      ["start", "开始"],
      ["dismiss", "不用了"],
    ]);
  });

  it("offers nothing once a proposal has expired", () => {
    expect(cardActions(card({ kind: "proposal", state: "pending", expiresAt: 100 }), 200)).toEqual(
      [],
    );
  });

  it("offers nothing for an unrecognized card kind", () => {
    expect(
      cardActions(card({ kind: "report" as SessionCard["kind"], state: "pending" }), 0),
    ).toEqual([]);
  });
});

describe("plainMarkdown", () => {
  it("strips bold, italic-code, inline code, and links to plain text", () => {
    expect(plainMarkdown("**bold** and `code` and [label](https://x.test)")).toBe(
      "bold and code and label",
    );
  });

  it("turns a heading into plain text", () => {
    expect(plainMarkdown("### Title")).toBe("Title");
  });

  it("turns a bullet list item into a middle-dot prefix", () => {
    expect(plainMarkdown("- one\n- two")).toBe("· one\n· two");
  });

  it("strips blockquote markers", () => {
    expect(plainMarkdown("> quoted")).toBe("quoted");
  });

  it("drops fence lines and table separator lines (then trims the overall result)", () => {
    expect(plainMarkdown("```\ncode\n```")).toBe("code");
    expect(plainMarkdown("a|b\n---|---")).toBe("a|b");
  });

  it("collapses 3+ blank lines down to one blank line and trims the ends", () => {
    expect(plainMarkdown("\n\none\n\n\n\ntwo\n\n")).toBe("one\n\ntwo");
  });
});

describe("chooseAnchor", () => {
  it("finds the message whose id matches the card's anchor entry id", () => {
    const messages = [{ ids: ["a"] }, { ids: ["msg:b"] }, { ids: ["message:c"] }];
    expect(chooseAnchor(card({ anchor: { entryId: "b" } }), messages)).toBe(1);
    expect(chooseAnchor(card({ anchor: { entryId: "c" } }), messages)).toBe(2);
  });

  it("falls back to the message nearest the card's createdAt timestamp", () => {
    const messages = [{ at: 100 }, { at: 500 }, { at: 1000 }];
    expect(chooseAnchor(card({ createdAt: 480 }), messages)).toBe(1);
  });

  it("returns -1 when there is no anchor id and no usable createdAt", () => {
    expect(chooseAnchor(card({}), [{ at: 100 }])).toBe(-1);
  });

  it("returns -1 for an empty message list with no matching anchor", () => {
    expect(chooseAnchor(card({ createdAt: 100 }), [])).toBe(-1);
  });
});

describe("cardMeasure", () => {
  it("returns null when there is no composer or it has no width", () => {
    expect(cardMeasure(null, null)).toBeNull();
    expect(cardMeasure({ left: 0, right: 0, width: 0 }, null)).toBeNull();
  });

  it("uses the composer bounds alone when there is no message", () => {
    expect(cardMeasure({ left: 10, right: 110, width: 100 }, null)).toEqual({
      left: 10,
      width: 100,
    });
  });

  it("intersects composer and message bounds when the message has width", () => {
    expect(
      cardMeasure({ left: 10, right: 110, width: 100 }, { left: 20, right: 90, width: 70 }),
    ).toEqual({
      left: 20,
      width: 70,
    });
  });

  it("falls back to the composer alone when the intersection is empty", () => {
    expect(
      cardMeasure({ left: 10, right: 20, width: 10 }, { left: 50, right: 80, width: 30 }),
    ).toEqual({
      left: 10,
      width: 10,
    });
  });
});

describe("forkEntryId", () => {
  it("returns empty for a non-msg: prefixed id", () => {
    expect(forkEntryId("abc", [])).toBe("");
  });

  it("matches a direct id/messageId prefixed with msg:", () => {
    const history = [{ id: "xyz", __openclaw: { id: "real-1" } }];
    expect(forkEntryId("msg:xyz", history)).toBe("real-1");
  });

  it("matches by role:timestamp: prefix with a numeric suffix when there is exactly one candidate", () => {
    const history = [{ role: "user", timestamp: 42, __openclaw: { id: "real-2" } }];
    expect(forkEntryId("msg:user:42:7", history)).toBe("real-2");
  });

  it("returns empty when more than one history entry could match", () => {
    const history = [
      { role: "user", timestamp: 42, __openclaw: { id: "real-3" } },
      { role: "user", timestamp: 42, __openclaw: { id: "real-4" } },
    ];
    expect(forkEntryId("msg:user:42:7", history)).toBe("");
  });

  it("returns empty when the one candidate has no real __openclaw id", () => {
    const history = [{ id: "xyz" }];
    expect(forkEntryId("msg:xyz", history)).toBe("");
  });
});
