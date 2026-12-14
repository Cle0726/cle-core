import { describe, expect, it } from "vitest";
import {
  beginTitleEdit,
  branchLabel,
  buildWorktreeChips,
  cancelTitleEdit,
  commitTitleEdit,
  handleTitleEscape,
  initialTitleEditState,
  isTitleDraftDirty,
  PINNED_SUMMARY_LOCKED_PLACEHOLDER,
  pinnedSummaryPreview,
  redactPath,
  updateTitleDraft,
  type TitleEditState,
} from "./session-meta-state.ts";

describe("title inline-edit state machine", () => {
  it("starts not editing, with the draft mirroring the original", () => {
    const state = initialTitleEditState("\u5b89\u6392\u53d1\u5e03");
    expect(state).toEqual({ original: "\u5b89\u6392\u53d1\u5e03", draft: "\u5b89\u6392\u53d1\u5e03", editing: false });
  });

  it("begins editing by seeding the draft from the current title", () => {
    const state = beginTitleEdit(initialTitleEditState("\u65e7\u6807\u9898"));
    expect(state.editing).toBe(true);
    expect(state.draft).toBe("\u65e7\u6807\u9898");
  });

  it("updates the draft only while editing", () => {
    const notEditing = initialTitleEditState("A");
    expect(updateTitleDraft(notEditing, "B")).toBe(notEditing);

    const editing = beginTitleEdit(notEditing);
    const updated = updateTitleDraft(editing, "B");
    expect(updated.draft).toBe("B");
    expect(updated.editing).toBe(true);
  });

  it("reports dirty only when editing and the trimmed draft differs", () => {
    const editing = beginTitleEdit(initialTitleEditState("A"));
    expect(isTitleDraftDirty(editing)).toBe(false);
    expect(isTitleDraftDirty(updateTitleDraft(editing, "A "))).toBe(false);
    expect(isTitleDraftDirty(updateTitleDraft(editing, "B"))).toBe(true);
    expect(isTitleDraftDirty(updateTitleDraft(initialTitleEditState("A"), "B"))).toBe(false);
  });

  it("commits a trimmed, changed draft and reports it for persistence", () => {
    const editing = updateTitleDraft(beginTitleEdit(initialTitleEditState("\u65e7")), "  \u65b0\u6807\u9898  ");
    const { state, committed } = commitTitleEdit(editing);
    expect(state).toEqual({ original: "\u65b0\u6807\u9898", draft: "\u65b0\u6807\u9898", editing: false });
    expect(committed).toBe("\u65b0\u6807\u9898");
  });

  it("falls back to the original title for an empty-string commit, without reporting a write", () => {
    const editing = updateTitleDraft(beginTitleEdit(initialTitleEditState("\u539f\u6807\u9898")), "   ");
    const { state, committed } = commitTitleEdit(editing);
    expect(state.original).toBe("\u539f\u6807\u9898");
    expect(committed).toBeNull();
  });

  it("reports no commit when the trimmed draft equals the original (whitespace-only change)", () => {
    const editing = updateTitleDraft(beginTitleEdit(initialTitleEditState("A")), "  A  ");
    const { committed } = commitTitleEdit(editing);
    expect(committed).toBeNull();
  });

  it.each(["  A  ", "A", "\u3000A\t"])(
    "keeps a padded original without a write when the draft is %j",
    (draft) => {
      const original = initialTitleEditState("  A  ");
      const editing = updateTitleDraft(beginTitleEdit(original), draft);
      expect(isTitleDraftDirty(editing)).toBe(false);
      expect(commitTitleEdit(editing)).toEqual({ state: original, committed: null });
    },
  );

  it("still commits a change within a padded title", () => {
    const editing = updateTitleDraft(beginTitleEdit(initialTitleEditState("  A B  ")), "  A  B  ");
    expect(commitTitleEdit(editing)).toEqual({
      state: initialTitleEditState("A  B"),
      committed: "A  B",
    });
  });

  it("commit is a no-op outside of edit mode", () => {
    const notEditing = initialTitleEditState("A");
    const { state, committed } = commitTitleEdit(notEditing);
    expect(state).toBe(notEditing);
    expect(committed).toBeNull();
  });

  it("cancel discards the draft and exits edit mode", () => {
    const editing = updateTitleDraft(beginTitleEdit(initialTitleEditState("A")), "B");
    const cancelled = cancelTitleEdit(editing);
    expect(cancelled).toEqual({ original: "A", draft: "A", editing: false });
  });

  it("cancel is a no-op outside of edit mode", () => {
    const notEditing = initialTitleEditState("A");
    expect(cancelTitleEdit(notEditing)).toBe(notEditing);
  });
});

describe("handleTitleEscape (design doc \u00a73.4 B row 5)", () => {
  it("consumes Escape while editing: cancels the draft and signals the caller to stop propagation", () => {
    const editing = updateTitleDraft(beginTitleEdit(initialTitleEditState("A")), "B");
    const result = handleTitleEscape(editing);
    expect(result.consumed).toBe(true);
    expect(result.state).toEqual({ original: "A", draft: "A", editing: false });
  });

  it("does not consume Escape when there is no inline edit in progress, so the outer overlay still closes on its own Escape handler", () => {
    const notEditing = initialTitleEditState("A");
    const result = handleTitleEscape(notEditing);
    expect(result.consumed).toBe(false);
    expect(result.state).toBe(notEditing);
  });

  it("never asks the caller to close the outer score/drawer -- only ever cancels the local edit", () => {
    const states: TitleEditState[] = [
      initialTitleEditState("A"),
      beginTitleEdit(initialTitleEditState("A")),
      updateTitleDraft(beginTitleEdit(initialTitleEditState("A")), "changed"),
    ];
    for (const state of states) {
      const result = handleTitleEscape(state);
      expect(result.state.editing).toBe(false);
    }
  });
});

describe("redactPath", () => {
  it("keeps only the last two segments of a backslash path and marks the truncation", () => {
    expect(redactPath("C:\\Users\\jane\\Projects\\cle-core\\apps\\metre-web")).toBe("\u2026\\apps\\metre-web");
  });

  it("keeps only the last two segments of a forward-slash path and marks the truncation", () => {
    expect(redactPath("/Users/jane/Projects/cle-core/apps/metre-web")).toBe("\u2026/apps/metre-web");
  });

  it("does not add a truncation marker when the whole path already fits in two segments", () => {
    expect(redactPath("apps/metre-web")).toBe("apps/metre-web");
    expect(redactPath("metre-web")).toBe("metre-web");
  });

  it("returns null for an empty, missing, or separator-only path", () => {
    expect(redactPath("")).toBeNull();
    expect(redactPath(null)).toBeNull();
    expect(redactPath(undefined)).toBeNull();
    expect(redactPath("///")).toBeNull();
  });
});

describe("branchLabel", () => {
  it("trims a branch name", () => {
    expect(branchLabel("  win/kx6-k8-3-session-meta  ")).toBe("win/kx6-k8-3-session-meta");
  });

  it("returns null for an empty, whitespace-only, or missing branch", () => {
    expect(branchLabel("")).toBeNull();
    expect(branchLabel("   ")).toBeNull();
    expect(branchLabel(null)).toBeNull();
    expect(branchLabel(undefined)).toBeNull();
  });
});

describe("buildWorktreeChips", () => {
  it("redacts workdir and worktree paths and trims the branch", () => {
    const chips = buildWorktreeChips({
      workdir: "C:\\Users\\jane\\Projects\\cle-core",
      branch: " win/kx6-k8-3-session-meta ",
      worktree: "C:\\Users\\jane\\Projects\\pinkie-wt\\cle-kx6-k8-3-session-meta",
    });
    expect(chips).toEqual({
      workdir: "\u2026\\Projects\\cle-core",
      branch: "win/kx6-k8-3-session-meta",
      worktree: "\u2026\\pinkie-wt\\cle-kx6-k8-3-session-meta",
    });
  });

  it("reports null fields when the model has none", () => {
    expect(buildWorktreeChips({})).toEqual({ workdir: null, branch: null, worktree: null });
  });
});

describe("pinnedSummaryPreview (session detail flyover, \u00a73.1 -- locked sessions must not leak body text)", () => {
  it("shows the real text when not locked", () => {
    expect(pinnedSummaryPreview({ text: "\u6b63\u5728\u6539 3 \u4e2a\u6587\u4ef6", locked: false })).toBe(
      "\u6b63\u5728\u6539 3 \u4e2a\u6587\u4ef6",
    );
  });

  it("shows only the fixed locked placeholder when locked, never a fragment of the real text", () => {
    const sensitive = "\u5ba2\u6237\u5bc6\u94a5 sk-abc123 \u6cc4\u6f0f\u6392\u67e5";
    const preview = pinnedSummaryPreview({ text: sensitive, locked: true });
    expect(preview).toBe(PINNED_SUMMARY_LOCKED_PLACEHOLDER);
    expect(preview).not.toContain(sensitive);
    expect(preview.includes("sk-abc123")).toBe(false);
  });
});
