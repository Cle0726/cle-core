/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { createDiffWorkbenchBridge } from "../../controllers/diff-workbench-bridge.ts";
import { MetreDiffPanel } from "./metre-diff-panel.ts";
import type { MetreDiffView } from "./metre-diff-view.ts";

afterEach(() => document.body.replaceChildren());

it.each([
  ["LF", "\n"],
  ["CRLF", "\r\n"],
])("renders one %s-framed patch event without losing source text or line numbers", async (_name, eol) => {
  const bridge = createDiffWorkbenchBridge();
  const threadId = "synthetic-single-source";
  bridge.setActiveThread(threadId);
  // The removed line ends in a source CR before the framing newline.
  const diff = [
    "diff --git a/example.txt b/example.txt",
    "--- a/example.txt",
    "+++ b/example.txt",
    "@@ -7,3 +9,3 @@ section",
    " first",
    "-old\r",
    "+new",
    " last",
    "",
  ].join(eol);
  bridge.ingestThreadEvent({ sequence: 1, threadId, kind: "agent_patch", payload: { diff } });

  const panel = new MetreDiffPanel();
  panel.diffText = bridge.getSnapshot().diffText;
  document.body.append(panel);
  await panel.updateComplete;
  const view = panel.shadowRoot!.querySelector<MetreDiffView>("metre-diff-view")!;
  await view.updateComplete;
  const root = view.shadowRoot!;
  expect(root.querySelector(".path-header span")?.textContent).toBe("example.txt");
  expect(panel.shadowRoot!.querySelector(".summary .add")?.textContent).toBe("+1");
  expect(panel.shadowRoot!.querySelector(".summary .del")?.textContent).toBe("-1");
  expect(root.querySelector(".hunk-header")?.textContent).toContain("@@ -7,3 +9,3 @@ section");
  // No trim/normalization: even a stray transport CR in a rendered cell must fail.
  const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>("tr.context, tr.del, tr.add"), (row) => [
    row.className, row.cells[0]?.textContent, row.cells[1]?.textContent, row.cells[2]?.textContent,
  ]);
  expect(rows).toEqual([
    ["context", "7", "9", "first"],
    ["del", "8", "", "old\r"],
    ["add", "", "10", "new"],
    ["context", "9", "11", "last"],
  ]);
});
