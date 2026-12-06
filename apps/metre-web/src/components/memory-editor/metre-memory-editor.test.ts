// apps/metre-web/src/components/memory-editor/metre-memory-editor.test.ts
// Only tests the pure `memoryEditTriggerSelector` helper: the component itself is a Lit
// render layer, and this package's vitest `environment` is "node" (no jsdom), so no DOM
// render assertions belong here. The actual edit/cancel/commit and Escape-does-not-propagate
// logic is already fully covered by `memory-editor-state.test.ts`.
import { describe, expect, it } from "vitest";
import { memoryEditTriggerSelector } from "./metre-memory-editor.js";

describe("memoryEditTriggerSelector", () => {
  it("builds an attribute selector keyed by the memory item id", () => {
    expect(memoryEditTriggerSelector("m1")).toBe('[data-memory-edit-trigger="m1"]');
  });

  it("safely quotes an id containing characters that would otherwise break the selector", () => {
    expect(memoryEditTriggerSelector('m"1')).toBe('[data-memory-edit-trigger="m\\"1"]');
  });
});
