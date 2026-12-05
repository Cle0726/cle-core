// apps/metre-web/src/components/context-menu/metre-action-menu.test.ts
// This package's vitest `environment` is "node" (no jsdom), so no DOM render
// assertions belong here -- the full menu/keyboard/double-confirm logic is
// already covered by `action-menu-state.test.ts`. This file only smoke-tests
// that the component module imports cleanly and registers its custom element
// tag, mirroring `metre-memory-editor.test.ts`'s scope for this package.
import { describe, expect, it } from "vitest";
import "./metre-action-menu.js";

describe("metre-action-menu module", () => {
  it("registers the <metre-action-menu> custom element", () => {
    expect(customElements.get("metre-action-menu")).toBeDefined();
  });
});
