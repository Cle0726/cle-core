/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { MetreTimeline } from "../components/thread/metre-timeline.js";
import type { MetreTurnItem } from "../components/thread/metre-turn-item.js";
import { projectThreadSnapshot, projectTurnItems } from "./thread-store.js";

const threadId = "agent:main:plan-wire";
const turnId = "turn-fixture-a";
const codex = { provider: "codex", turnId } as const;

function planUpdate(sequence: number, payload: unknown, thread = threadId) {
  return { threadId: thread, sequence, kind: "plan.updated", payload };
}

describe("Codex plan fragments in projected timeline", () => {
  it("projects the real gateway plan checklist unchanged, keeping other rows in order", () => {
    const fragmentA = planUpdate(1, { ...codex, delta: "核对" });
    const foreignRow = { threadId, sequence: 2, kind: "tool_call", payload: { name: "read" } };
    const fragmentB = planUpdate(3, { ...codex, delta: "清单" });
    const steps = [
      { step: "核对清单", status: "completed" },
      { step: "复查结果", status: "pending" },
    ];
    const checklist = planUpdate(4, { ...codex, plan: steps });
    const nextFragment = planUpdate(5, { ...codex, delta: "刚开始的新片段" });

    expect(projectTurnItems([fragmentA, foreignRow, fragmentB]).map((item) => item.sequence)).toEqual([
      1, 2, 3,
    ]);
    const items = projectTurnItems([nextFragment, checklist, foreignRow, fragmentB, fragmentA]);
    expect(items.map((item) => item.id)).toEqual(["ev-2", "ev-4", "ev-5"]);
    expect(items[0]).toMatchObject({ envelope: foreignRow });
    expect(items[1]).toMatchObject({ envelope: checklist });
    expect(items[2]).toMatchObject({ envelope: nextFragment });
    const planRow = items[1];
    if (planRow?.type !== "event") {
      throw new Error("missing structured plan event");
    }
    expect(planRow.envelope).toBe(checklist);
    expect(planRow.envelope.payload).toEqual({ ...codex, plan: steps });
  });

  it("recognizes Codex's legacy string list without matching another thread, provider or turn", () => {
    const otherThread = "agent:main:another-thread";
    const records = [
      planUpdate(1, { ...codex, delta: "有后续清单" }),
      planUpdate(2, { ...codex, delta: "别的线程" }, otherThread),
      planUpdate(3, { ...codex, provider: "antigravity", delta: "别的提供方" }),
      planUpdate(4, { ...codex, turnId: "turn-fixture-b", delta: "别的一轮" }),
      planUpdate(5, { ...codex, plan: ["第一步", "第二步"] }),
      planUpdate(6, { ...codex, provider: "antigravity", plan: ["其他清单"] }),
      planUpdate(7, { ...codex, turnId: "turn-fixture-c", delta: "未完成这一轮" }),
    ];
    expect(projectTurnItems(records).map((item) => item.sequence)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it("keeps malformed or untagged fragments and does not trust malformed or ambiguous checklists", () => {
    const definitelyKnown = planUpdate(1, { ...codex, delta: "原始片段" });
    const invalidPlan = [undefined];
    const invalidLater = [
      planUpdate(2, { ...codex, plan: [] }),
      planUpdate(3, { ...codex, plan: [{}] }),
      planUpdate(4, { ...codex, plan: [{ step: "可见但不完整校验" }, null] }),
      planUpdate(5, { ...codex, plan: [{ step: "无效状态", status: ["completed"] }] }),
      planUpdate(6, { ...codex, plan: invalidPlan }),
      planUpdate(7, { ...codex, plan: ["被 steps 字段覆盖"], steps: [] }),
      planUpdate(8, { ...codex, plan: ["混合事件"], delta: "混合事件" }),
      planUpdate(9, { turnId, plan: ["未标记提供方"] }),
      planUpdate(10, { provider: "codex", plan: ["未标记轮次"] }),
    ];
    expect(projectTurnItems([definitelyKnown, ...invalidLater]).map((item) => item.sequence)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    );

    const unknownFragments = [
      planUpdate(11, { ...codex, delta: null }),
      planUpdate(12, { ...codex, delta: " " }),
      planUpdate(13, { ...codex, delta: "未识别字段", futureField: "保留" }),
      planUpdate(14, { ...codex, delta: "混合资产", plan: ["内容"] }),
      planUpdate(15, { turnId, delta: "未标记提供方" }),
      planUpdate(16, { provider: "codex", delta: "未标记轮次" }),
      planUpdate(17, { provider: "codex", turnId: " ", delta: "无效轮次" }),
    ];
    const laterChecklist = planUpdate(18, { ...codex, plan: [{ step: "实际清单" }] });
    expect(
      projectTurnItems([definitelyKnown, ...unknownFragments, laterChecklist]).map(
        (item) => item.sequence,
      ),
    ).toEqual([11, 12, 13, 14, 15, 16, 17, 18]);
  });

  it.each(["session_closed", "session_replaced"])(
    "does not cross %s even if turn IDs are reused",
    (kind) => {
      const records = [
        planUpdate(1, { ...codex, delta: "上一个会话" }),
        { threadId, sequence: 2, kind, payload: {} },
        planUpdate(3, { ...codex, delta: "新会话的同轮片段" }),
        planUpdate(4, { ...codex, plan: ["这一会话的清单"] }),
      ];
      expect(projectTurnItems(records).map((item) => item.sequence)).toEqual([1, 2, 4]);
    },
  );

  it("keeps the earlier message segments and their row identity separate", () => {
    const assistant = (sequence: number, delta: string) => ({
      threadId,
      sequence,
      kind: "assistant_message",
      payload: { runId: "run-fixture", role: "assistant", delta },
    });
    const first = assistant(1, "前半段");
    const fragment = planUpdate(2, { ...codex, delta: "临时计划" });
    const next = assistant(3, "后半段");
    const checklist = planUpdate(4, { ...codex, plan: ["正式清单"] });

    expect(projectTurnItems([first, fragment, next, checklist]).map((item) => item.id)).toEqual([
      "ev-1", "ev-3", "ev-4",
    ]);
  });

  it("renders one native checklist and retains the other turn's unmatched preview", async () => {
    const records = [
      planUpdate(1, { ...codex, delta: "核对" }),
      planUpdate(2, { ...codex, delta: "清单" }),
      planUpdate(3, {
        ...codex,
        plan: [
          { step: "核对清单", status: "completed" },
          { step: "复查结果", status: "pending" },
        ],
      }),
      planUpdate(4, { ...codex, turnId: "turn-fixture-b", delta: "另一轮的预览" }),
    ];
    const timeline = document.createElement("metre-timeline") as MetreTimeline;
    timeline.sessionKey = threadId;
    timeline.items = projectTurnItems(records);
    document.body.append(timeline);
    try {
      await timeline.updateComplete;
      const rows = [...timeline.shadowRoot!.querySelectorAll<MetreTurnItem>("metre-turn-item")];
      await Promise.all(rows.map((row) => row.updateComplete));
      expect(rows.map((row) => row.item?.id)).toEqual(["ev-3", "ev-4"]);
      const card = rows[0]?.shadowRoot?.querySelector('[data-testid="turn-plan-card"]');
      expect(card?.querySelector(".plan-progress")?.textContent).toBe("1/2");
      expect(card?.querySelector(".plan-step [aria-label='已完成']")).not.toBeNull();
      expect(card?.querySelector(".plan-step [aria-label='待办']")).not.toBeNull();
      expect(card?.querySelectorAll(".plan-step")).toHaveLength(2);
      expect(rows[0]?.shadowRoot?.querySelector("pre")).toBeNull();
      const preview = rows[1]?.shadowRoot?.querySelector("pre")?.textContent;
      expect(JSON.parse(preview ?? "null")).toEqual(records[3]?.payload);
    } finally {
      timeline.remove();
    }
  });

  it("keeps the input and thread watermark stable after replay and duplicate delivery", () => {
    const fragment = planUpdate(8, { ...codex, delta: "旧片段" });
    const checklist = planUpdate(9, { ...codex, plan: ["正式清单"] });
    const later = planUpdate(10, { ...codex, delta: "仍在更新的片段" });
    const records = Object.freeze([fragment, checklist, later]);
    const snapshot = projectThreadSnapshot(records);
    expect(snapshot.items.map((item) => item.sequence)).toEqual([9, 10]);
    expect(snapshot.lastSequence).toBe(10);
    const replayed = projectThreadSnapshot([later, fragment, checklist, fragment, checklist, later]);
    expect(replayed).toEqual(snapshot);
    expect(records).toEqual([fragment, checklist, later]);
  });
});
