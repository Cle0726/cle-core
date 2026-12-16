// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { rowFor, sigOf, type RowContext } from "./metre-engine-rows.ts";
import type { StageItem } from "./metre-engine-text.ts";

describe("engine timeline row reuse", () => {
  it.each([
    { kind: "reply", field: "text" },
    { kind: "command", field: "output" },
    { kind: "command", field: "command" },
    { kind: "edit", field: "file" },
    { kind: "edit", field: "diff" },
  ])(
    "invalidates a same-length $kind $field correction without exposing its body",
    ({ kind, field }) => {
      const ctx: RowContext = {
        doc: document,
        open: new Set(["row"]),
        think: new Map(),
        shortPath: (file) => file ?? "",
        replaceRow: vi.fn(),
        paint: vi.fn(),
        respond: vi.fn(),
        runPlan: vi.fn(),
        showSetup: vi.fn(),
      };
      const before: StageItem = { id: "row", kind, [field]: "+old content" };
      const after = { ...before, [field]: "+new content" };
      expect(rowFor(before, null, ctx).textContent).toContain("+old content");
      expect(rowFor(after, null, ctx).textContent).toContain("+new content");
      const sig = sigOf(after, ctx);
      expect(sig).not.toBe(sigOf(before, ctx));
      expect(sig).toBe(sigOf({ ...after }, ctx));
      expect(sig).not.toContain("new content");
    },
  );
});
