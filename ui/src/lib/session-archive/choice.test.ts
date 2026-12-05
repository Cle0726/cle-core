import { describe, expect, it } from "vitest";
import {
  archiveChildPromptCopy,
  defaultArchiveChoiceForRunningChildren,
  isArchiveChildChoice,
  normalizeRunningChildren,
  type ArchiveChildChoice,
} from "./choice.ts";

describe("normalizeRunningChildren", () => {
  it("passes through non-negative finite counts", () => {
    expect(normalizeRunningChildren(0)).toBe(0);
    expect(normalizeRunningChildren(1)).toBe(1);
    expect(normalizeRunningChildren(7)).toBe(7);
  });

  it("floors negative counts to zero", () => {
    expect(normalizeRunningChildren(-1)).toBe(0);
    expect(normalizeRunningChildren(-99)).toBe(0);
  });

  it("treats NaN, Infinity, and non-numeric values as zero", () => {
    expect(normalizeRunningChildren(Number.NaN)).toBe(0);
    expect(normalizeRunningChildren(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeRunningChildren(undefined)).toBe(0);
    expect(normalizeRunningChildren(null)).toBe(0);
    expect(normalizeRunningChildren("")).toBe(0);
    expect(normalizeRunningChildren("not-a-number")).toBe(0);
  });

  it("coerces numeric strings", () => {
    expect(normalizeRunningChildren("3")).toBe(3);
    expect(normalizeRunningChildren("0")).toBe(0);
  });
});

describe("archiveChildPromptCopy", () => {
  it("renders the running-children count into the title and aria label", () => {
    const copy = archiveChildPromptCopy(3);
    expect(copy.title).toBe("还有 3 个子会话在跑");
    expect(copy.ariaLabel).toBe(copy.title);
  });

  it("renders a count of one the same way (no singular/plural branching)", () => {
    expect(archiveChildPromptCopy(1).title).toBe("还有 1 个子会话在跑");
  });

  it("normalizes an invalid count before rendering", () => {
    expect(archiveChildPromptCopy(-5).title).toBe("还有 0 个子会话在跑");
    expect(archiveChildPromptCopy(Number.NaN).title).toBe("还有 0 个子会话在跑");
  });

  it("has stable body and button copy", () => {
    const copy = archiveChildPromptCopy(2);
    expect(copy.body).toBe("这些子会话可能仍在运行或等待启动。");
    expect(copy.actions).toEqual({
      stop: "一起停掉并归档",
      parent: "让它们跑完再说（只归档父会话）",
      cancel: "取消",
    });
  });
});

describe("isArchiveChildChoice", () => {
  it("accepts the three valid choices", () => {
    const valid: ArchiveChildChoice[] = ["stop", "parent", "cancel"];
    for (const choice of valid) {
      expect(isArchiveChildChoice(choice)).toBe(true);
    }
  });

  it("rejects anything else", () => {
    expect(isArchiveChildChoice("")).toBe(false);
    expect(isArchiveChildChoice("STOP")).toBe(false);
    expect(isArchiveChildChoice(undefined)).toBe(false);
    expect(isArchiveChildChoice(null)).toBe(false);
    expect(isArchiveChildChoice(0)).toBe(false);
    expect(isArchiveChildChoice({})).toBe(false);
  });
});

describe("defaultArchiveChoiceForRunningChildren", () => {
  it("defaults to 'parent' (archive without asking) when nothing is running", () => {
    expect(defaultArchiveChoiceForRunningChildren(0)).toBe("parent");
  });

  it("defaults to 'parent' for invalid/negative counts too (treated as zero)", () => {
    expect(defaultArchiveChoiceForRunningChildren(-3)).toBe("parent");
    expect(defaultArchiveChoiceForRunningChildren(Number.NaN)).toBe("parent");
    expect(defaultArchiveChoiceForRunningChildren(undefined)).toBe("parent");
  });

  it("returns null (must ask the user) when at least one child is running", () => {
    expect(defaultArchiveChoiceForRunningChildren(1)).toBeNull();
    expect(defaultArchiveChoiceForRunningChildren(5)).toBeNull();
  });
});
