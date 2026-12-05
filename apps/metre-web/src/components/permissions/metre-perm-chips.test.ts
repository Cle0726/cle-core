// apps/metre-web/src/components/permissions/metre-perm-chips.test.ts
// 只测两个纯函数（buildPermChipDefs / resolvePermChipLayout）：组件本身是 Lit 渲染层，
// 这个包的 vitest environment 是 "node"（无 jsdom），不在这里做真实 DOM 渐染断言；
// 真正的几何与状态机逻辑已经在 perm-policy.test.ts / allowlist-store.test.ts /
// floating-anchor.test.ts 里覆盖了。
import { describe, expect, it } from "vitest";
import { buildPermChipDefs, resolvePermChipLayout } from "./metre-perm-chips.js";
import { ANTIGRAVITY_RUNTIME_POLICY } from "./perm-policy.js";

describe("buildPermChipDefs", () => {
  it("auto level: only the level chip, no allowlist chip", () => {
    const chips = buildPermChipDefs("auto", null);
    expect(chips.map((c) => c.id)).toEqual(["level"]);
  });

  it("ask level: level chip followed by the allowlist chip", () => {
    const chips = buildPermChipDefs("ask", null);
    expect(chips.map((c) => c.id)).toEqual(["level", "allowlist"]);
  });

  it("off level: only the level chip, no allowlist chip", () => {
    const chips = buildPermChipDefs("off", null);
    expect(chips.map((c) => c.id)).toEqual(["level"]);
  });

  it("with a runtimePolicy (external engine), appends a runtime-mode chip capped by maxRuntimeMode", () => {
    const chips = buildPermChipDefs("auto", ANTIGRAVITY_RUNTIME_POLICY);
    expect(chips.map((c) => c.id)).toEqual(["level", "runtime-mode"]);
    expect(chips.find((c) => c.id === "runtime-mode")?.label).toContain("全放手");
  });

  it("every chip has a positive estimated width", () => {
    const chips = buildPermChipDefs("ask", ANTIGRAVITY_RUNTIME_POLICY);
    for (const chip of chips) {
      expect(chip.estimatedWidth).toBeGreaterThan(0);
    }
  });
});

describe("resolvePermChipLayout", () => {
  it("shows every chip when the container is wide enough", () => {
    const chips = buildPermChipDefs("ask", null);
    const layout = resolvePermChipLayout(chips, 640, 72, 40, 8);
    expect(layout.folded).toBe(false);
    expect(layout.visibleChips).toHaveLength(chips.length);
    expect(layout.overflowChips).toHaveLength(0);
  });

  it("folds the lower-priority chips first (allowlist/runtime-mode), keeping the level chip visible on a narrow container", () => {
    const chips = buildPermChipDefs("ask", ANTIGRAVITY_RUNTIME_POLICY);
    const layout = resolvePermChipLayout(chips, 200, 72, 40, 8);
    expect(layout.folded).toBe(true);
    expect(layout.visibleChips.map((c) => c.id)).toEqual(["level"]);
    expect(layout.overflowChips.map((c) => c.id)).toEqual(["allowlist", "runtime-mode"]);
  });

  it("folds every chip, including the level chip, on an extremely narrow container", () => {
    const chips = buildPermChipDefs("ask", ANTIGRAVITY_RUNTIME_POLICY);
    const layout = resolvePermChipLayout(chips, 140, 72, 40, 8);
    expect(layout.folded).toBe(true);
    expect(layout.visibleChips).toHaveLength(0);
    expect(layout.overflowChips.map((c) => c.id)).toEqual(["level", "allowlist", "runtime-mode"]);
  });

  it("visibleChips + overflowChips always reconstructs the full original chip list in order", () => {
    const chips = buildPermChipDefs("ask", ANTIGRAVITY_RUNTIME_POLICY);
    const layout = resolvePermChipLayout(chips, 160, 72, 40, 8);
    expect([...layout.visibleChips, ...layout.overflowChips].map((c) => c.id)).toEqual(chips.map((c) => c.id));
  });
});
