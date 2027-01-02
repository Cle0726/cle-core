import { describe, expect, it } from "vitest";
import { stripInboundDisplayText } from "../../lib/chat/inbound-display-text.ts";
import { pinkieAcceptFinalMessage, pinkieApplySessionMessage } from "./chat-timeline-live.ts";
import { collapseTimelineRows } from "./chat-timeline-rows.ts";
import { pinkieLegacyHistoryView, pinkieSelectMessageWindow } from "./chat-timeline-view.ts";
import { isInternalUserRow, type TimelineItem } from "./chat-timeline.ts";

function text(role: string, value: string, extra: Record<string, unknown> = {}) {
  return { role, content: [{ type: "text", text: value }], ...extra };
}

describe("isInternalUserRow", () => {
  it("hides only user control rows, never assistant rows", () => {
    expect(isInternalUserRow(text("user", "[pinkie-watchdog] ping"))).toBe(true);
    expect(
      isInternalUserRow(
        text(
          "user",
          "【接着做】刚才电脑或碧琪重启了，这件事没有做完。先核对现场。\n\n原来的要求：\n做完整理",
        ),
      ),
    ).toBe(true);
    expect(
      isInternalUserRow(
        text(
          "user",
          "[Fri 2027-01-01 20:55 PST] 【压缩续工恢复】上一轮在自动压缩后的交接阶段中断。",
        ),
      ),
    ).toBe(true);
    expect(
      isInternalUserRow(text("user", "Pre-compaction memory flush. Store durable notes.")),
    ).toBe(true);
    expect(isInternalUserRow(text("user", "hi", { __openclaw: { kind: "pending-send" } }))).toBe(
      true,
    );
    expect(isInternalUserRow({ role: "user", content: [] })).toBe(true);
    expect(isInternalUserRow(text("user", "hello"))).toBe(false);
    expect(isInternalUserRow(text("user", "接着做刚才的PPT"))).toBe(false);
    expect(isInternalUserRow({ role: "assistant", content: [] })).toBe(false);
    expect(isInternalUserRow(text("assistant", "[pinkie-watchdog] ping"))).toBe(false);
  });
});

describe("pinkieSelectMessageWindow", () => {
  it("grows the Windows live page without losing earlier history, browsing or search", () => {
    const rows = Array.from({ length: 100 }, (_, i) =>
      text("user", "entry " + i, { timestamp: i }),
    );
    const opts = { messages: rows, sessionKey: "win-live-test", historyRenderLimit: 30 };
    const pane = document.createElement("openclaw-chat-pane");
    Object.assign(pane, {
      state: { sessionKey: opts.sessionKey, chatMessages: rows },
    });
    const root = document.documentElement;
    const original = root.getAttribute("data-pinkie-platform");
    try {
      document.body.append(pane);
      root.dataset.pinkiePlatform = "windows";
      expect(pinkieSelectMessageWindow(rows, undefined, opts)).toEqual(rows.slice(-30));
      const view = pinkieLegacyHistoryView(opts);
      expect(view.source).toHaveLength(100);
      expect(view.hasPrevious).toBe(true);
      expect(
        pinkieSelectMessageWindow(rows, undefined, { ...opts, historyRenderLimit: 60 }),
      ).toEqual(rows.slice(-60));
      expect(pinkieSelectMessageWindow(rows, undefined, { ...opts, searchOpen: true })).toEqual(
        rows,
      );
      view.browsing = true;
      expect(pinkieSelectMessageWindow(rows, undefined, opts)).toEqual(rows);
      view.browsing = false;
      root.dataset.pinkiePlatform = "mac";
      expect(pinkieSelectMessageWindow(rows, undefined, opts)).toEqual(rows);
    } finally {
      pane.remove();
      if (original === null) {
        root.removeAttribute("data-pinkie-platform");
      } else {
        root.setAttribute("data-pinkie-platform", original);
      }
    }
  });

  it("keeps all loaded history without options and drops only internal user rows", () => {
    const messages = [
      ...Array.from({ length: 150 }, (_, index) => text("user", `message ${index}`)),
      text("user", "[pinkie-tier] switch"),
      { role: "assistant", content: [] },
    ];
    const selected = pinkieSelectMessageWindow(messages);
    expect(selected).toHaveLength(151);
    expect(selected[0]).toBe(messages[0]);
    expect(selected.at(-1)).toBe(messages[151]);
  });
});

describe("collapseTimelineRows", () => {
  const rows = (count: number): TimelineItem[] =>
    Array.from({ length: count }, (_, index) => ({
      kind: "group",
      key: `row-${index}`,
      role: "tool",
      messages: [],
      timestamp: index,
    }));

  it("leaves short timelines untouched", () => {
    const input = rows(10);
    expect(collapseTimelineRows(input, 80, "turn")).toBe(input);
  });

  it("folds the oldest rows into one overflow group", () => {
    const collapsed = collapseTimelineRows(rows(100), 80, "turn");
    expect(collapsed).toHaveLength(80);
    expect(collapsed[0]).toMatchObject({
      key: "pinkie:timeline:overflow:turn",
      timelineOverflow: true,
      overflowCount: 21,
      timestamp: 0,
    });
    expect(collapsed[1]?.key).toBe("row-21");
    expect(collapsed.at(-1)?.key).toBe("row-99");
  });
});

describe("stripInboundDisplayText", () => {
  it("clears the caption-less media placeholder", () => {
    expect(stripInboundDisplayText("[User sent media without caption]")).toBe("");
    expect(stripInboundDisplayText("look at this")).toBe("look at this");
  });
});

describe("session.message and chat.final reconciliation", () => {
  const receipt = { sessionKey: "main", sessionId: "", runId: "run-1" };

  it("replaces a received final with the later durable message", () => {
    const state = {
      sessionKey: "main",
      chatRunId: "run-1",
      chatMessages: [text("user", "do it")] as unknown[],
    };
    const accepted = pinkieAcceptFinalMessage(
      state,
      { state: "final", runId: "run-1" },
      text("assistant", "Done"),
    );
    expect(accepted).toMatchObject({ stopReason: "stop", __pinkieReceivedFinal: receipt });
    state.chatMessages = [...state.chatMessages, accepted];

    const changed = pinkieApplySessionMessage(
      state,
      { message: text("assistant", "Done", { __openclaw: { id: "m1" } }) },
      true,
    );
    expect(changed).toBe(true);
    expect(state.chatMessages).toHaveLength(2);
    expect(state.chatMessages[1]).toMatchObject({
      __openclaw: { id: "m1" },
      __pinkieReceivedFinal: receipt,
    });
  });

  it("replaces an earlier durable message when the final arrives second", () => {
    const state = {
      sessionKey: "main",
      chatRunId: "run-1",
      chatMessages: [text("user", "do it")] as unknown[],
    };
    pinkieApplySessionMessage(
      state,
      { message: text("assistant", "Done", { __openclaw: { id: "m1" } }) },
      true,
    );
    expect(state.chatMessages).toHaveLength(2);

    const accepted = pinkieAcceptFinalMessage(
      state,
      { state: "final", runId: "run-1" },
      text("assistant", "Done"),
    );
    expect(state.chatMessages).toHaveLength(1);
    expect(accepted).toMatchObject({ __openclaw: { id: "m1" }, __pinkieReceivedFinal: receipt });
  });
});
