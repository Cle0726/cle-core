import { describe, expect, it } from "vitest";
import {
  canSteerQueueItem,
  clipQueueText,
  editQueueItem,
  queueItemTag,
  queueItemText,
  removeFromQueue,
  reorderQueue,
  visibleQueueItems,
  type ComposerQueueItem,
} from "./composer-queue-store.js";

function item(overrides: Partial<ComposerQueueItem> & { id: string }): ComposerQueueItem {
  return { ...overrides };
}

describe("visibleQueueItems", () => {
  it("keeps items with no sessionKey regardless of active session", () => {
    const items = [item({ id: "a" }), item({ id: "b", sessionKey: "s1" })];
    expect(visibleQueueItems(items, "s2")).toEqual([items[0]]);
  });

  it("returns everything when there is no active session", () => {
    const items = [item({ id: "a", sessionKey: "s1" }), item({ id: "b", sessionKey: "s2" })];
    expect(visibleQueueItems(items, null)).toEqual(items);
  });

  it("filters to the matching session only", () => {
    const items = [item({ id: "a", sessionKey: "s1" }), item({ id: "b", sessionKey: "s2" })];
    expect(visibleQueueItems(items, "s1")).toEqual([items[0]]);
  });
});

describe("queueItemText", () => {
  it("distinguishes equal captions and counts attachments without reading them", () => {
    const files = [{}, {}];
    Object.defineProperty(files, 0, { get() { throw new Error("metadata is not part of a preview"); } });
    const row = { id: "a", text: "请检查", attachments: files };
    expect(queueItemText(row)).toBe("（2 个附件）请检查");
    expect(queueItemText({ ...row, attachments: [{}] })).toBe("（1 个附件）请检查");
    expect(queueItemText({ ...row, attachments: [] })).toBe("请检查");
    expect(queueItemText({ ...row, text: "" })).toBe("（2 个附件）");
  });

  it("uses a readable fallback for invisible text, preserving joiners in real words", () => {
    const row = { id: "a", text: " \u200B\u200D \u2060\u200C " };
    expect(queueItemText(row)).toBe("（空）");
    expect(queueItemText({ ...row, attachments: [{}] })).toBe("（附件）");
    expect(queueItemText({ id: "a", message: "👩‍💻  e\u0301" })).toBe("👩‍💻 e\u0301");
  });

  it.each(["text", "message"] as const)("collapses Unicode NEXT LINE in %s previews only", (field) => {
    const blank = Object.freeze({ id: "a", [field]: "\u0085" });
    expect(queueItemText(blank)).toBe("（空）");
    expect(queueItemText({ ...blank, attachments: [{}] })).toBe("（附件）");
    expect(queueItemText({ ...blank, attachments: [{}, {}] })).toBe("（2 个附件）");

    const original = "甲\ufeff\u0085\u0085乙";
    const caption = Object.freeze({ id: "b", [field]: original });
    expect(queueItemText(caption)).toBe("甲 乙");
    expect(caption[field]).toBe(original);
  });

  it("collapses internal whitespace", () => {
    expect(queueItemText(item({ id: "a", text: "hello\n\n  world" }))).toBe("hello world");
  });

  it("falls back to message when text is absent", () => {
    expect(queueItemText(item({ id: "a", message: "from message" }))).toBe("from message");
  });

  it("reports an attachment placeholder when there is no text but attachments exist", () => {
    expect(queueItemText(item({ id: "a", attachments: [{}] }))).toBe("（附件）");
  });

  it("reports an empty placeholder when there is nothing at all", () => {
    expect(queueItemText(item({ id: "a" }))).toBe("（空）");
  });
});

describe("queueItemTag", () => {
  it("prioritizes kind=steered over sendState", () => {
    expect(queueItemTag(item({ id: "a", kind: "steered", sendState: "failed" }))).toBe(
      "确认追加中",
    );
  });

  it("reads sendState when kind is not steered", () => {
    expect(queueItemTag(item({ id: "a", sendState: "unconfirmed" }))).toBe("送达待确认");
    expect(queueItemTag(item({ id: "a", sendState: "failed" }))).toBe("发送失败");
  });

  it("returns empty string when there is no tag", () => {
    expect(queueItemTag(item({ id: "a" }))).toBe("");
  });
});

describe("clipQueueText", () => {
  it.each(["👩‍💻", "🇨🇳", "👍🏽", "e\u0301", "✈️"])("keeps %s whole within 30 code points", (glyph) => {
    const before = "字".repeat(29);
    expect(clipQueueText(before + glyph + "尾", 30)).toBe(before + "…");
    const exact = "字".repeat(30 - [...glyph].length) + glyph;
    expect(clipQueueText(exact, 30)).toBe(exact);
    expect(clipQueueText(exact + "尾", 30)).toBe(exact + "…");
  });

  it("omits an over-budget first grapheme rather than returning part of it", () => {
    const long = "e" + "\u0301".repeat(30);
    expect(clipQueueText(long, 30)).toBe("…");
    expect(clipQueueText("首" + long, 30)).toBe("首…");
    expect(clipQueueText("尾", 0)).toBe("…");
  });

  it("returns the original string when under the limit", () => {
    expect(clipQueueText("hello", 10)).toBe("hello");
  });

  it("clips by code point count and appends an ellipsis", () => {
    expect(clipQueueText("abcdefgh", 4)).toBe("abcd…");
  });

  it("counts surrogate-pair characters as one unit", () => {
    const text = "😀😀😀😀😀"; // 5 emoji, each a surrogate pair
    expect(clipQueueText(text, 3)).toBe("😀😀😀…");
  });
});

describe("reorderQueue", () => {
  const items = [item({ id: "a" }), item({ id: "b" }), item({ id: "c" })];

  it("swaps with the previous item when moving up", () => {
    const next = reorderQueue(items, "b", "up");
    expect(next?.map((entry) => entry.id)).toEqual(["b", "a", "c"]);
  });

  it("swaps with the next item when moving down", () => {
    const next = reorderQueue(items, "b", "down");
    expect(next?.map((entry) => entry.id)).toEqual(["a", "c", "b"]);
  });

  it("returns null when already at the top boundary", () => {
    expect(reorderQueue(items, "a", "up")).toBeNull();
  });

  it("returns null when already at the bottom boundary", () => {
    expect(reorderQueue(items, "c", "down")).toBeNull();
  });

  it("returns null when the id is missing", () => {
    expect(reorderQueue(items, "missing", "up")).toBeNull();
  });

  it("does not mutate the input array", () => {
    const copy = items.slice();
    reorderQueue(items, "b", "up");
    expect(items).toEqual(copy);
  });
});

describe("removeFromQueue", () => {
  it("removes the matching item", () => {
    const items = [item({ id: "a" }), item({ id: "b" })];
    expect(removeFromQueue(items, "a").map((entry) => entry.id)).toEqual(["b"]);
  });

  it("returns the same reference when the id is absent", () => {
    const items = [item({ id: "a" })];
    expect(removeFromQueue(items, "missing")).toBe(items);
  });
});

describe("editQueueItem", () => {
  it("pops the item and returns its text as draftText", () => {
    const items = [item({ id: "a", text: "draft me" }), item({ id: "b" })];
    const result = editQueueItem(items, "a");
    expect(result?.draftText).toBe("draft me");
    expect(result?.items.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("falls back to message for draftText when text is absent", () => {
    const items = [item({ id: "a", message: "from message" })];
    const result = editQueueItem(items, "a");
    expect(result?.draftText).toBe("from message");
  });

  it("returns null when the id is missing", () => {
    expect(editQueueItem([item({ id: "a" })], "missing")).toBeNull();
  });
});

describe("canSteerQueueItem", () => {
  it("is true for a normal queued item", () => {
    expect(canSteerQueueItem(item({ id: "a" }))).toBe(true);
  });

  it("is false once the item is already being steered", () => {
    expect(canSteerQueueItem(item({ id: "a", kind: "steered" }))).toBe(false);
  });
});
