import { describe, expect, it, vi } from "vitest";
import type { HistoryItem } from "../../lib/metre-outputs/index.ts";
import { createMetreOutputsController } from "./metre-outputs-controller.ts";

const history: HistoryItem[] = [
  { role: "user", content: "写个文件" },
  {
    role: "assistant",
    content: [
      { type: "toolCall", name: "write", id: "c1", arguments: { path: "src/a.ts" } },
      { type: "toolCall", name: "edit", id: "c2", arguments: { file_path: "src/a.ts" } },
      { type: "toolCall", name: "read", id: "c3", arguments: { path: "src/r.ts" } },
    ],
  },
];

describe("N11b metre-outputs controller", () => {
  it("derives rows from history and ignores read tools", () => {
    const c = createMetreOutputsController();
    c.setHistory(history);
    const rows = c.getRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: "src/a.ts", edits: 2, turns: [1], artifact: null });
  });

  it("merges artifact items by path and adds artifact-only rows", () => {
    const c = createMetreOutputsController();
    c.setHistory(history);
    c.setArtifacts([{ path: "src\\a.ts" }, { path: "out/b.png" }]);
    const rows = c.getRows();
    expect(rows.map((r) => r.path)).toEqual(["src/a.ts", "out/b.png"]);
    expect(rows[0]?.artifact).not.toBeNull();
    expect(rows[1]?.edits).toBe(0);
  });

  it("only notifies when rows change", () => {
    const onChange = vi.fn();
    const c = createMetreOutputsController({ onChange });
    c.setHistory(history);
    c.setHistory([...history]);
    expect(onChange).toHaveBeenCalledTimes(1);
    c.setArtifacts([{ path: "out/b.png" }]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("uses the injected relOf for dedup and tolerates bad input", () => {
    const c = createMetreOutputsController({ relOf: (p) => p.replace(/^\/ws\//, "") });
    c.setHistory([
      {
        role: "assistant",
        content: [{ type: "toolCall", name: "write", arguments: { path: "/ws/x.ts" } }],
      },
    ]);
    c.setArtifacts([{ path: "x.ts" }]);
    expect(c.getRows()).toHaveLength(1);
    c.setHistory(null);
    c.setArtifacts(undefined);
    expect(c.getRows()).toHaveLength(0);
  });

  it("stops after dispose", () => {
    const onChange = vi.fn();
    const c = createMetreOutputsController({ onChange });
    c.dispose();
    c.setHistory(history);
    expect(onChange).not.toHaveBeenCalled();
    expect(c.getRows()).toHaveLength(0);
  });
});
