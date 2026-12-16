/* @vitest-environment jsdom */
import { expect, it } from "vitest";
import { parseUnifiedDiff, type DiffFile } from "../components/diff/diff-parser.ts";
import { MetreDiffView } from "../components/diff/metre-diff-view.ts";
import { buildScenarioDiffText, resolveScenarioFromQuery } from "./scenario-app-adapter.ts";

async function visibleRanges(file: DiffFile) {
  const view = new MetreDiffView();
  view.file = file;
  document.body.append(view);
  try {
    await view.updateComplete;
    return Array.from(view.shadowRoot!.querySelectorAll("tbody"), (body) => {
      // Count occupied line numbers, not rows: a replacement spans two rows but one line per side.
      const numbers = (column: number) =>
        Array.from(body.querySelectorAll(`.lineno:nth-child(${column})`), (cell) => cell.textContent!.trim())
          .filter(Boolean)
          .map(Number);
      const before = numbers(1);
      const after = numbers(2);
      const header = body.querySelector(".hunk-header")!.textContent!.trim();
      expect(header).toBe(`@@ -${before[0] ?? 0},${before.length} +${after[0] ?? 0},${after.length} @@`);
      return [before, after];
    });
  } finally {
    view.remove();
  }
}

it("matches the modified file's visible old and new line numbers in mw-diff-panel", async () => {
  const model = resolveScenarioFromQuery("?scenario=mw-diff-panel")!.diff!;
  const { files } = parseUnifiedDiff(buildScenarioDiffText(model));
  const modified = files.find((file) => file.status === "modified")!;
  expect(await visibleRanges(modified)).toEqual([[[1, 2], [1, 2]]]);
});

it("counts each modified hunk independently without changing its start", async () => {
  const text = buildScenarioDiffText({ fileCount: 1, fileTreeStatusesZh: ["修改"], hunkCount: 3 });
  const [file] = parseUnifiedDiff(text).files;
  expect(await visibleRanges(file!)).toEqual([
    [[1, 2], [1, 2]],
    [[11, 12], [11, 12]],
    [[21, 22], [21, 22]],
  ]);
});

it("leaves the absent side of additions and deletions empty", async () => {
  const text = buildScenarioDiffText({ fileCount: 2, fileTreeStatusesZh: ["新增", "删除"], hunkCount: 1 });
  const [added, deleted] = parseUnifiedDiff(text).files;
  expect(await visibleRanges(added!)).toEqual([[[], [1, 2]]]);
  expect(await visibleRanges(deleted!)).toEqual([[[1, 2], []]]);
});

it("does not invent a hunk when there are no files", () => {
  const text = buildScenarioDiffText({ fileCount: 0, fileTreeStatusesZh: [], hunkCount: 0 });
  expect(text).toBe("");
  expect(parseUnifiedDiff(text).files).toHaveLength(0);
});
