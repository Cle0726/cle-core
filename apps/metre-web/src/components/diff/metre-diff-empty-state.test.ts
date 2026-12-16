/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { parseUnifiedDiff } from "./diff-parser.ts";
import { MetreDiffView } from "./metre-diff-view.ts";

afterEach(() => document.body.replaceChildren());

it.each([
  ["added", "new file mode 100644\nindex 0000000..e69de29", "已新增文件，未显示文本差异。"],
  ["deleted", "deleted file mode 100644\nindex e69de29..0000000", "已删除文件，未显示文本差异。"],
  ["modified", "old mode 100644\nnew mode 100755", "未显示文本差异。"],
  ["renamed", "similarity index 100%\nrename from old\nrename to note", "纯改名，无内容改动。"],
])("describes a %s file with no hunks, without inventing a rename", async (status, header, note) => {
  const old = status === "renamed" ? "old" : "note";
  const { files } = parseUnifiedDiff(`diff --git a/${old} b/note\n${header}\n`);
  expect(files[0]?.status).toBe(status);
  expect(files[0]?.hunks).toEqual([]);
  const view = new MetreDiffView();
  view.file = files[0]!;
  document.body.append(view);
  await view.updateComplete;
  expect(view.shadowRoot?.querySelector("p")?.textContent?.trim()).toBe(note);
  expect(view.shadowRoot?.querySelector("table")).toBeNull();
});
