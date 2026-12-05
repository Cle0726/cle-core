// Pure-function tests for the "crew" sub-session status strip (K6-26, laolao-crew.js).
// Written red-first: summarizeCrew does not exist yet.

import { describe, expect, it } from "vitest";
import { summarizeCrew, type CrewRow } from "./crew-summary";

function row(overrides: Partial<CrewRow> = {}): CrewRow {
  return {
    key: "agent:chat:dashboard:abc",
    status: "running",
    mode: "chat",
    title: "子会话",
    ...overrides,
  };
}

describe("summarizeCrew", () => {
  it("returns an empty summary for an empty or missing family", () => {
    expect(summarizeCrew([])).toEqual({
      rows: [],
      busy: 0,
      total: 0,
      hidden: 0,
      label: "",
      waiting: 0,
    });
    // @ts-expect-error -- defensive: a non-array family must not throw
    expect(summarizeCrew(null).total).toBe(0);
  });

  it("drops rows with no key or an unrecognized status", () => {
    const result = summarizeCrew([
      row({ key: "" }),
      row({ status: "bogus" as CrewRow["status"] }),
      row({ key: "agent:chat:dashboard:ok" }),
    ]);
    expect(result.total).toBe(1);
  });

  it("orders rows waiting < running < error < done", () => {
    const result = summarizeCrew([
      row({ key: "a", status: "done" }),
      row({ key: "b", status: "error" }),
      row({ key: "c", status: "waiting" }),
      row({ key: "d", status: "running" }),
    ]);
    expect(result.rows.map((item) => item.key)).toEqual(["c", "d", "b", "a"]);
  });

  it("caps shown rows at 5 and reports the overflow as hidden", () => {
    const family = Array.from({ length: 7 }, (_, i) => row({ key: `k${i}`, status: "running" }));
    const result = summarizeCrew(family);
    expect(result.rows).toHaveLength(5);
    expect(result.total).toBe(7);
    expect(result.hidden).toBe(2);
  });

  it("counts busy as running+waiting and waiting separately", () => {
    const result = summarizeCrew([
      row({ key: "a", status: "running" }),
      row({ key: "b", status: "waiting" }),
      row({ key: "c", status: "done" }),
      row({ key: "d", status: "error" }),
    ]);
    expect(result.busy).toBe(2);
    expect(result.waiting).toBe(1);
    expect(result.total).toBe(4);
  });

  describe("chat-mode label", () => {
    it("is empty when there are no rows", () => {
      expect(summarizeCrew([]).label).toBe("");
    });

    it("announces the split with a return count while some are still busy", () => {
      const result = summarizeCrew([
        row({ key: "a", status: "running" }),
        row({ key: "b", status: "done" }),
        row({ key: "c", status: "done" }),
      ]);
      expect(result.label).toBe("碧琪分头在忙 · 2/3 回来了");
    });

    it("announces the split with no return yet when nobody is back", () => {
      const result = summarizeCrew([
        row({ key: "a", status: "running" }),
        row({ key: "b", status: "waiting" }),
      ]);
      expect(result.label).toBe("碧琪分成 2 路在忙");
    });

    it("announces full return once everyone is back", () => {
      const result = summarizeCrew([
        row({ key: "a", status: "done" }),
        row({ key: "b", status: "error" }),
      ]);
      expect(result.label).toBe("2 路都回来啦");
    });
  });

  describe("metre-mode label", () => {
    it("uses the Metre vocabulary (声部) when metre=true", () => {
      const result = summarizeCrew(
        [row({ key: "a", status: "running" }), row({ key: "b", status: "done" })],
        true,
      );
      expect(result.label).toBe("2 个声部 · 1 个已交回");
    });

    it("reports all parts still playing when none are back", () => {
      const result = summarizeCrew([row({ key: "a", status: "running" })], true);
      expect(result.label).toBe("1 个声部在奏");
    });

    it("reports full handback when everyone is back", () => {
      const result = summarizeCrew([row({ key: "a", status: "done" })], true);
      expect(result.label).toBe("1 个声部都交回了");
    });
  });
});
