// apps/metre-web/src/components/memory-editor/memory-editor-state.test.ts
import { describe, expect, it } from "vitest";
import {
  INITIAL_MEMORY_EDIT_STATE,
  MAX_MEMORY_TEXT_LENGTH,
  cancelMemoryEdit,
  commitMemoryEdit,
  handleMemoryEditKeydown,
  isMemoryEditImeEvent,
  startMemoryEdit,
  updateMemoryDraft,
  type MemoryItem,
} from "./memory-editor-state.js";

const ITEM: MemoryItem = {
  id: "m1",
  category: "overview",
  categoryName: "概况",
  text: "一条记忆",
  pinned: false,
  updatedAt: 1,
};

describe("startMemoryEdit / updateMemoryDraft / cancelMemoryEdit", () => {
  it("seeds the draft with the item's current text", () => {
    const state = startMemoryEdit(ITEM);
    expect(state.editingId).toBe("m1");
    expect(state.draft).toBe("一条记忆");
  });

  it("truncates an over-length seed text to MAX_MEMORY_TEXT_LENGTH", () => {
    const longText = "x".repeat(MAX_MEMORY_TEXT_LENGTH + 50);
    const state = startMemoryEdit({ ...ITEM, text: longText });
    expect(state.draft).toHaveLength(MAX_MEMORY_TEXT_LENGTH);
  });

  it("updateMemoryDraft updates the live draft while editing", () => {
    const editing = startMemoryEdit(ITEM);
    const updated = updateMemoryDraft(editing, "改过的记忆");
    expect(updated.editingId).toBe("m1");
    expect(updated.draft).toBe("改过的记忆");
  });

  it("updateMemoryDraft truncates to MAX_MEMORY_TEXT_LENGTH", () => {
    const editing = startMemoryEdit(ITEM);
    const updated = updateMemoryDraft(editing, "y".repeat(MAX_MEMORY_TEXT_LENGTH + 10));
    expect(updated.draft).toHaveLength(MAX_MEMORY_TEXT_LENGTH);
  });

  it("updateMemoryDraft is a no-op when not editing", () => {
    expect(updateMemoryDraft(INITIAL_MEMORY_EDIT_STATE, "whatever")).toBe(INITIAL_MEMORY_EDIT_STATE);
  });

  it("cancelMemoryEdit discards the draft and returns to the initial state", () => {
    const editing = updateMemoryDraft(startMemoryEdit(ITEM), "草稿");
    const cancelled = cancelMemoryEdit(editing);
    expect(cancelled).toEqual(INITIAL_MEMORY_EDIT_STATE);
  });

  it("cancelMemoryEdit is a no-op when not editing (identity-stable)", () => {
    expect(cancelMemoryEdit(INITIAL_MEMORY_EDIT_STATE)).toBe(INITIAL_MEMORY_EDIT_STATE);
  });
});

describe("commitMemoryEdit", () => {
  it("commits a trimmed non-empty draft and resets to the initial state", () => {
    const editing = updateMemoryDraft(startMemoryEdit(ITEM), "  新文本  ");
    const result = commitMemoryEdit(editing);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.id).toBe("m1");
      expect(result.text).toBe("新文本");
      expect(result.nextState).toEqual(INITIAL_MEMORY_EDIT_STATE);
    }
  });

  it("refuses to commit an empty draft (whitespace-only) without touching state", () => {
    const editing = updateMemoryDraft(startMemoryEdit(ITEM), "   ");
    const result = commitMemoryEdit(editing);
    expect(result).toEqual({ ok: false, reason: "empty" });
  });

  it("refuses to commit when not editing", () => {
    const result = commitMemoryEdit(INITIAL_MEMORY_EDIT_STATE);
    expect(result).toEqual({ ok: false, reason: "not-editing" });
  });
});

describe("isMemoryEditImeEvent", () => {
  it("is true when isComposing is set", () => {
    expect(isMemoryEditImeEvent({ key: "Escape", isComposing: true })).toBe(true);
  });

  it("is true when keyCode is 229 even if isComposing is false", () => {
    expect(isMemoryEditImeEvent({ key: "Escape", isComposing: false, keyCode: 229 })).toBe(true);
  });

  it("is false for a normal key event", () => {
    expect(isMemoryEditImeEvent({ key: "Escape", isComposing: false, keyCode: 27 })).toBe(false);
  });
});

describe("handleMemoryEditKeydown", () => {
  it("Escape while editing cancels the edit and reports handled:true (fixes the dead-code regression)", () => {
    const editing = updateMemoryDraft(startMemoryEdit(ITEM), "草稿");
    const outcome = handleMemoryEditKeydown(editing, { key: "Escape", isComposing: false });
    expect(outcome.handled).toBe(true);
    if (outcome.handled && outcome.action === "cancel") {
      expect(outcome.editedId).toBe("m1");
      expect(outcome.nextState).toEqual(INITIAL_MEMORY_EDIT_STATE);
    } else {
      throw new Error("expected a cancel outcome");
    }
  });

  it("Enter while editing commits and reports handled:true", () => {
    const editing = updateMemoryDraft(startMemoryEdit(ITEM), "改过的记忆");
    const outcome = handleMemoryEditKeydown(editing, { key: "Enter", isComposing: false });
    expect(outcome.handled).toBe(true);
    if (outcome.handled && outcome.action === "commit") {
      expect(outcome.editedId).toBe("m1");
      expect(outcome.result).toEqual({
        ok: true,
        id: "m1",
        text: "改过的记忆",
        nextState: INITIAL_MEMORY_EDIT_STATE,
      });
    } else {
      throw new Error("expected a commit outcome");
    }
  });

  it("Enter on an empty draft while editing still reports handled:true with a failed commit result", () => {
    const editing = updateMemoryDraft(startMemoryEdit(ITEM), "   ");
    const outcome = handleMemoryEditKeydown(editing, { key: "Enter", isComposing: false });
    expect(outcome.handled).toBe(true);
    if (outcome.handled && outcome.action === "commit") {
      expect(outcome.result).toEqual({ ok: false, reason: "empty" });
    } else {
      throw new Error("expected a commit outcome");
    }
  });

  it("reports handled:false when not editing, so Escape falls through to close the whole board (unchanged legacy behavior)", () => {
    const outcome = handleMemoryEditKeydown(INITIAL_MEMORY_EDIT_STATE, { key: "Escape", isComposing: false });
    expect(outcome).toEqual({ handled: false });
  });

  it("reports handled:false for an IME composition event even while editing -- the IME layer outranks inline-edit", () => {
    const editing = startMemoryEdit(ITEM);
    const outcome = handleMemoryEditKeydown(editing, { key: "Escape", isComposing: true });
    expect(outcome).toEqual({ handled: false });
  });

  it("reports handled:false for an IME composition event identified by keyCode 229", () => {
    const editing = startMemoryEdit(ITEM);
    const outcome = handleMemoryEditKeydown(editing, { key: "Enter", isComposing: false, keyCode: 229 });
    expect(outcome).toEqual({ handled: false });
  });

  it("reports handled:false for any other key while editing (e.g. a plain character), letting it fall through to the input itself", () => {
    const editing = startMemoryEdit(ITEM);
    const outcome = handleMemoryEditKeydown(editing, { key: "a", isComposing: false });
    expect(outcome).toEqual({ handled: false });
  });
});

it("keeps whole characters at the edit limit when loading and saving a draft", () => {
  const prefix = "字".repeat(MAX_MEMORY_TEXT_LENGTH - 1);
  const text = prefix + "𠮷";
  expect(startMemoryEdit({ ...ITEM, text }).draft).toBe(prefix);
  const editing = startMemoryEdit(ITEM);
  expect(commitMemoryEdit(updateMemoryDraft(editing, text))).toMatchObject({ ok: true, text: prefix });
  const fits = prefix.slice(1) + "𠮷";
  expect(updateMemoryDraft(editing, fits + "!").draft).toBe(fits);
});
