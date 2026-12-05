// K6-15 reading-view pure helper tests.
import { describe, expect, it } from "vitest";
import {
  carriedDraft,
  computeReadingSnapshot,
  isReadingPane,
  resolvePrimaryPaneId,
} from "./reading-view-helpers.ts";

describe("isReadingPane", () => {
  it("only secondary panes in a multi-pane document are reading views", () => {
    const panes = ["primary", "secondary"];
    expect(isReadingPane("primary", "primary", panes)).toBe(false);
    expect(isReadingPane("secondary", "primary", panes)).toBe(true);
    expect(isReadingPane("unknown", "primary", panes)).toBe(false);
    expect(isReadingPane("secondary", "primary", ["primary"])).toBe(false);
    expect(isReadingPane("secondary", "secondary", panes)).toBe(false);
  });
});

describe("resolvePrimaryPaneId", () => {
  it("keeps an existing primary that is still mounted", () => {
    expect(resolvePrimaryPaneId("primary", ["other", "primary"])).toBe("primary");
  });

  it("falls back to the first pane when the previous primary was replaced", () => {
    expect(resolvePrimaryPaneId("old", ["new", "second"])).toBe("new");
    expect(resolvePrimaryPaneId(null, ["new"])).toBe("new");
    expect(resolvePrimaryPaneId("old", [])).toBeNull();
  });
});

describe("computeReadingSnapshot", () => {
  it("marks only non-primary panes and reports ready", () => {
    expect(computeReadingSnapshot(null, ["a", "b", "c"])).toEqual({
      primaryId: "a",
      readingIds: ["b", "c"],
      ready: true,
    });
  });

  it("preserves the primary across reorders", () => {
    expect(computeReadingSnapshot("b", ["a", "b", "c"])).toEqual({
      primaryId: "b",
      readingIds: ["a", "c"],
      ready: true,
    });
  });
});

describe("carriedDraft", () => {
  const KEY = "agent:main:main";

  it("carries a draft when a promotion replaces the primary of the same session", () => {
    expect(
      carriedDraft({ sessionKey: KEY, chatMessage: "draft" }, { sessionKey: KEY, chatMessage: "" }),
    ).toBe("draft");
  });

  it("does not carry across sessions or when the next pane already has the same draft", () => {
    expect(
      carriedDraft(
        { sessionKey: KEY, chatMessage: "draft" },
        { sessionKey: "other", chatMessage: "" },
      ),
    ).toBeNull();
    expect(
      carriedDraft(
        { sessionKey: KEY, chatMessage: "draft" },
        { sessionKey: KEY, chatMessage: "draft" },
      ),
    ).toBeNull();
    expect(carriedDraft(null, { sessionKey: KEY, chatMessage: "" })).toBeNull();
  });
});
