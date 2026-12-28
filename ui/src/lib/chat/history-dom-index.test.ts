import { describe, expect, it } from "vitest";
import { historyCandidates, type HistoryDomItem } from "./history-dom-index.ts";

// The filter every caller used before the index: the index has to answer exactly the same.
function linear(history: readonly HistoryDomItem[], domId: string): HistoryDomItem[] {
  return history.filter((item) => {
    const direct = [item?.id, item?.messageId].filter(
      (value): value is string => typeof value === "string" && Boolean(value),
    );
    if (direct.length) {
      return direct.some((value) => domId === `msg:${value}`);
    }
    if (typeof item?.timestamp !== "number") {
      return false;
    }
    const prefix = `msg:${String(item.role || "unknown")}:${item.timestamp}:`;
    return domId.startsWith(prefix) && /^\d+$/.test(domId.slice(prefix.length));
  });
}

const history: HistoryDomItem[] = [
  { role: "user", timestamp: 9 },
  { id: "a", messageId: "a", role: "assistant", timestamp: 10 },
  { messageId: "b" },
  { id: "c", messageId: "d" },
  { role: "user", timestamp: 9 },
  { timestamp: 12 },
  { role: "assistant" },
  { id: "assistant:9:0" },
  { role: "assistant", timestamp: 9 },
];

describe("historyCandidates", () => {
  it("matches the same entries, in the same order, as a full scan", () => {
    const ids = [
      "msg:a",
      "msg:b",
      "msg:c",
      "msg:d",
      "msg:user:9:0",
      "msg:user:9:41",
      "msg:user:9:",
      "msg:user:9:x",
      "msg:assistant:9:0",
      "msg:assistant:10:0",
      "msg:unknown:12:3",
      "msg:missing",
    ];
    for (const id of ids) {
      expect(historyCandidates(history, id), id).toEqual(linear(history, id));
    }
  });

  it("sees a change made after the current pass", async () => {
    const live: HistoryDomItem[] = [{ role: "user", timestamp: 1 }];
    expect(historyCandidates(live, "msg:x")).toEqual([]);
    await Promise.resolve();
    live[0] = { id: "x" };
    expect(historyCandidates(live, "msg:x")).toEqual([{ id: "x" }]);
  });
});
