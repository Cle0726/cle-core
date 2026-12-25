import { render } from "lit";
import { expect, it } from "vitest";
import { installPinkieEnginesSync, PINKIE_ENGINES_SYNC } from "./pinkie-engines.ts";
import { renderSessionBoardList } from "./session-board-view.ts";

it("renders the native summary formatter as plain text without executing preview markup", async () => {
  const target: Record<string, unknown> = {};
  expect(installPinkieEnginesSync(target)).toBe(true);
  const { enginesSync } = target.Pinkie as { enginesSync: typeof PINKIE_ENGINES_SYNC };
  const api = enginesSync.sessionBoard;
  const now = Date.now();
  const board = api.createSessionBoard({
    now: () => now,
    gwRequest: async (method) =>
      method === "sessions.list"
        ? {
            sessions: [
              {
                key: "agent:main:a",
                label: "摘要",
                updatedAt: now - 1000,
                lastMessagePreview: "1. **历史可完整还原**: 系统存的是一串发生过的事件",
              },
              {
                key: "agent:main:b",
                label: "表格",
                updatedAt: now - 2000,
                lastMessagePreview: "| 引擎 | 核心特性 | macOS 表现 | | --- | --- | -",
              },
              {
                key: "agent:main:c",
                label: "纯文本",
                updatedAt: now - 3000,
                lastMessagePreview: "**<img onerror=x>**",
              },
            ],
          }
        : [],
  });
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await board.start();
    const view = board.view();
    expect(view.recent.map((row) => row.doing)).toEqual([
      "1. 历史可完整还原: 系统存的是一串发生过的事件",
      "引擎 · 核心特性 · macOS 表现",
      "<img onerror=x>",
    ]);
    render(renderSessionBoardList(view, { skin: "metre", now }), root);
    expect(
      [...root.querySelectorAll(".pk-sb-doing")].map((cell) => cell.textContent?.trim()),
    ).toEqual(view.recent.map((row) => row.doing));
    expect(root.querySelector("img")).toBeNull();
  } finally {
    board.dispose();
    root.remove();
  }
});
