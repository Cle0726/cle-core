import { describe, expect, it } from "vitest";
import type { NotificationItem } from "./notification-store.ts";
import { redactAllForDisplay, redactForDisplay } from "./notification-redactor.ts";

function makeItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: "n1",
    title: "secret session title",
    body: "secret session body",
    createdAt: 1000,
    read: false,
    sensitive: true,
    ...overrides,
  };
}

describe("redactForDisplay", () => {
  it("passes sensitive content through unchanged when unlocked", () => {
    const view = redactForDisplay(makeItem(), false);
    expect(view.title).toBe("secret session title");
    expect(view.body).toBe("secret session body");
    expect(view.redacted).toBe(false);
  });

  it("redacts sensitive content when locked", () => {
    const view = redactForDisplay(makeItem(), true);
    expect(view.title).not.toContain("secret");
    expect(view.body).not.toContain("secret");
    expect(view.redacted).toBe(true);
  });

  it("never leaks the original title or body string when locked, even as a substring", () => {
    const item = makeItem({
      title: "UNIQUE_MARKER_TITLE_12345",
      body: "UNIQUE_MARKER_BODY_67890",
    });
    const view = redactForDisplay(item, true);
    expect(view.title.includes("UNIQUE_MARKER_TITLE_12345")).toBe(false);
    expect(view.body.includes("UNIQUE_MARKER_BODY_67890")).toBe(false);
  });

  it("shows content when locked only if sensitive is the exact boolean false", () => {
    const view = redactForDisplay(makeItem({ sensitive: false }), true);
    expect(view.title).toBe("secret session title");
    expect(view.redacted).toBe(false);
  });

  it("treats a truthy-but-non-boolean sensitive value as sensitive (fail closed)", () => {
    const item = { ...makeItem(), sensitive: "false" as unknown as boolean };
    const view = redactForDisplay(item, true);
    expect(view.redacted).toBe(true);
  });

  it("treats a missing sensitive field as sensitive (fail closed)", () => {
    const item = { ...makeItem() };
    // @ts-expect-error -- deliberately simulating a malformed/legacy payload
    delete item.sensitive;
    const view = redactForDisplay(item, true);
    expect(view.redacted).toBe(true);
  });

  it("preserves id, createdAt, and read through redaction", () => {
    const item = makeItem({ id: "xyz", createdAt: 42, read: true });
    const view = redactForDisplay(item, true);
    expect(view.id).toBe("xyz");
    expect(view.createdAt).toBe(42);
    expect(view.read).toBe(true);
  });
});

describe("redactAllForDisplay", () => {
  it("maps every item through redactForDisplay preserving order", () => {
    const items = [makeItem({ id: "a" }), makeItem({ id: "b", sensitive: false })];
    const views = redactAllForDisplay(items, true);
    expect(views.map((view) => view.id)).toEqual(["a", "b"]);
    expect(views[0]?.redacted).toBe(true);
    expect(views[1]?.redacted).toBe(false);
  });

  it("returns an empty array for an empty list", () => {
    expect(redactAllForDisplay([], true)).toEqual([]);
  });
});
