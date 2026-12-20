/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { buildSessionTree } from "../../state/session-tree-store.js";
import type { SessionRow } from "../../transport/rpc-types.js";
import { classifySessionRowBadge } from "./badges.js";
import "./metre-sidebar-panel.js";

afterEach(() => document.querySelector("metre-sidebar-panel")?.remove());

it("updates the unread badge when the gateway changes only the read state", async () => {
  const panel = document.createElement("metre-sidebar-panel");
  document.body.append(panel);
  const row = { key: "agent:main:main", label: "项目讨论" };
  for (const unread of [true, false, true]) {
    panel.roots = buildSessionTree([{ ...row, unread }]);
    await panel.updateComplete;
    expect(panel.shadowRoot?.querySelector(".badge.unread")?.textContent).toBe(
      unread ? "未读" : undefined,
    );
  }
});

it("prefers an explicit read state over title hints and retains the legacy fallback", () => {
  const row = { key: "a", label: "未读消息处理方案" };
  expect(classifySessionRowBadge({ ...row, unread: false })).toBe("idle");
  expect(classifySessionRowBadge(row)).toBe("unread");
});

it("keeps pending, running and error indicators above unread", () => {
  const row: SessionRow = { key: "a", unread: true };
  expect(classifySessionRowBadge(row, new Set(["a"]))).toBe("pending");
  expect(classifySessionRowBadge({ ...row, activeRunIds: ["r"] })).toBe("running");
  expect(classifySessionRowBadge({ ...row, label: "出错" })).toBe("error");
});
