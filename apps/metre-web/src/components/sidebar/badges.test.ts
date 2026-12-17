import { describe, expect, it } from "vitest";
import { classifySessionBadge, classifySessionRowBadge } from "./badges.ts";
import type { SessionRow } from "../../transport/rpc-types.ts";

describe("classifySessionBadge", () => {
  it("classifies an idle session with no signals as idle", () => {
    expect(classifySessionBadge({})).toBe("idle");
  });

  it("classifies an active run as running", () => {
    expect(classifySessionBadge({ hasActiveRun: true })).toBe("running");
  });

  it("classifies an unread label as unread", () => {
    expect(classifySessionBadge({ label: "3 条未读" })).toBe("unread");
  });

  it("classifies an error label as error", () => {
    expect(classifySessionBadge({ label: "运行出错" })).toBe("error");
  });

  it("classifies a waiting label as pending", () => {
    expect(classifySessionBadge({ label: "等待批复" })).toBe("pending");
  });

  it("classifies an explicit pending request as pending even without a label", () => {
    expect(classifySessionBadge({ hasPendingRequest: true })).toBe("pending");
  });

  it("prioritizes error over every other signal", () => {
    expect(
      classifySessionBadge({ hasActiveRun: true, hasPendingRequest: true, label: "出错" }),
    ).toBe("error");
  });

  it("prioritizes pending over a concurrently active run", () => {
    expect(classifySessionBadge({ hasActiveRun: true, hasPendingRequest: true })).toBe("pending");
  });

  it("prioritizes running over an unread label", () => {
    expect(classifySessionBadge({ hasActiveRun: true, label: "未读" })).toBe("running");
  });

  it("treats an undefined label the same as an empty one", () => {
    expect(classifySessionBadge({ label: undefined })).toBe("idle");
  });
});

describe("classifySessionRowBadge", () => {
  const row: SessionRow = { key: "agent:main:main", label: "主会话" };

  it("looks up pending state from the provided key set", () => {
    expect(classifySessionRowBadge(row, new Set([row.key]))).toBe("pending");
  });

  it("defaults to an empty pending set when none is provided", () => {
    expect(classifySessionRowBadge(row)).toBe("idle");
  });

  it("does not match a pending key that isn't this row's key", () => {
    expect(classifySessionRowBadge(row, new Set(["agent:other:main"]))).toBe("idle");
  });
});

it("uses active run IDs below pending and above unread", () => {
  const active = { key: "a", label: "未读", activeRunIds: ["r1"] };
  expect(classifySessionRowBadge(active)).toBe("running");
  expect(classifySessionRowBadge(active, new Set(["a"]))).toBe("pending");
  expect(classifySessionRowBadge({ ...active, activeRunIds: [] })).toBe("unread");
});
