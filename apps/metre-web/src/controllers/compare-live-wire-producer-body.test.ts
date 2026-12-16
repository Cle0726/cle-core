/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { MetreCompare } from "../components/compare/metre-compare.js";
import { bindCompareLive } from "./compare-live-wire.js";

const KEY = "agent:metre:compare-reader-fixture";
const A = "compare-reader-a";
const B = "compare-reader-b";
const text = (value: string) => ({ type: "text", text: value });

async function mountCompare() {
  const target = new EventTarget();
  const card = document.createElement("metre-compare") as MetreCompare;
  const wire = bindCompareLive({
    target,
    createId: () => "reader",
    onChange: () => {
      const model = wire.getModelFields().compareModel;
      if (model) {
        card.model = model;
      }
    },
    rpc: {
      async request(method, params) {
        // Never a real transport, provider, account, send or abort.
        expect(method).toBe("chat.send");
        expect(params?.sessionKey).toBe(KEY);
        expect([A, B]).toContain(params?.idempotencyKey);
        return { runId: params?.idempotencyKey };
      },
    },
  });
  document.body.append(card);
  target.dispatchEvent(
    new CustomEvent("metre-compare-start", {
      detail: {
        sessionKey: KEY,
        prompt: "只读合成测试",
        sideA: { model: "fixture-a", label: "甲" },
        sideB: { model: "fixture-b", label: "乙" },
      },
    }),
  );
  await Promise.resolve();
  await card.updateComplete;
  const read = () =>
    [...card.shadowRoot!.querySelectorAll("section.column")].map((col) => ({
      label: col.getAttribute("aria-label"),
      status: col.querySelector(".status")?.textContent,
      text: col.querySelector(".body")?.textContent,
    }));
  const emit = async (payload: Record<string, unknown>) => {
    wire.ingestGatewayEvent({ event: "chat", payload: { sessionKey: KEY, ...payload } });
    await card.updateComplete;
  };
  return { emit, read, close: () => wire.dispose() };
}

describe("compare view reads the existing gateway chat reply shape", () => {
  afterEach(() => document.body.replaceChildren());

  it("renders canonical snapshots and terminal content in fixed order with no duplicate or metadata", async () => {
    const f = await mountCompare();
    try {
      // server-chat.ts sends cumulative assistant content plus deltaText/replace.
      await f.emit({
        runId: A,
        state: "delta",
        seq: 1,
        deltaText: "甲开头",
        message: { role: "assistant", content: [text("甲开头")] },
      });
      expect(f.read()).toEqual([
        { label: "回复 甲", status: "正在生成…", text: "甲开头" },
        { label: "回复 乙", status: "正在生成…", text: "" },
      ]);
      await f.emit({
        runId: A,
        state: "delta",
        seq: 2,
        deltaText: "接续",
        message: { role: "assistant", content: [text("甲开头接续")] },
      });
      expect(f.read()[0]?.text).toBe("甲开头接续");

      // Reversed completion order doesn't change the compare column identities.
      await f.emit({
        runId: B,
        state: "final",
        seq: 1,
        message: { role: "assistant", content: [text("乙先完成")] },
      });
      expect(f.read()[1]).toEqual({ label: "回复 乙", status: "已完成", text: "乙先完成" });

      await f.emit({
        runId: A,
        state: "delta",
        seq: 3,
        deltaText: "甲修订",
        replace: true,
        message: { role: "assistant", content: [text("甲修订")] },
      });
      expect(f.read()[0]?.text).toBe("甲修订");
      // A flush delta and terminal can share a sequence: final is still authoritative.
      await f.emit({
        runId: A,
        state: "final",
        seq: 3,
        message: {
          role: "assistant",
          content: [
            text("甲最终"),
            { type: "thinking", text: "not-displayable-reasoning" },
            { type: "tool_result", text: "not-displayable-tool-data" },
            text("第二段"),
          ],
          text: "not-displayable-message-metadata",
        },
      });
      expect(f.read()).toEqual([
        { label: "回复 甲", status: "已完成", text: "甲最终\n第二段" },
        { label: "回复 乙", status: "已完成", text: "乙先完成" },
      ]);
      await f.emit({
        runId: A,
        state: "delta",
        seq: 4,
        deltaText: "late",
        message: { role: "assistant", content: [text("late")] },
      });
      expect(f.read()[0]?.text).toBe("甲最终\n第二段");
    } finally {
      f.close();
    }
  });

  it("renders direct nested final when no live delta was presented", async () => {
    const f = await mountCompare();
    try {
      await f.emit({
        runId: B,
        state: "final",
        seq: 1,
        message: { role: "assistant", content: [text("乙最终可读")] },
      });
      expect(f.read()[1]).toEqual({ label: "回复 乙", status: "已完成", text: "乙最终可读" });
    } finally {
      f.close();
    }
  });

  it("honors fragment replace when a delta has no cumulative snapshot", async () => {
    const f = await mountCompare();
    try {
      await f.emit({ runId: A, state: "delta", text: "起点" });
      await f.emit({ runId: A, state: "delta", deltaText: "续段" });
      expect(f.read()[0]?.text).toBe("起点续段");
      await f.emit({ runId: A, state: "delta", deltaText: "修订", replace: true });
      expect(f.read()[0]?.text).toBe("修订");
    } finally {
      f.close();
    }
  });

  it("preserves top-level text/delta and refuses foreign or non-displayable content", async () => {
    const f = await mountCompare();
    try {
      await f.emit({
        runId: A,
        state: "delta",
        text: "兼容旧快照",
        message: { role: "assistant", content: [text("conflicting-snapshot")] },
      });
      await f.emit({ runId: A, state: "delta", delta: "接续" });
      await f.emit({
        runId: A,
        sessionKey: "fixture-other",
        state: "final",
        message: { role: "assistant", content: [text("foreign-thread")] },
      });
      await f.emit({
        runId: "fixture-other-run",
        state: "final",
        message: { role: "assistant", content: [text("foreign-run")] },
      });
      await f.emit({
        runId: A,
        state: "final",
        message: {
          role: "assistant",
          content: [{ type: "tool_result", text: "non-displayable-tool" }],
          text: "non-displayable-fallback",
        },
      });
      expect(f.read()).toEqual([
        { label: "回复 甲", status: "已完成", text: "兼容旧快照接续" },
        { label: "回复 乙", status: "正在生成…", text: "" },
      ]);
    } finally {
      f.close();
    }
  });
});
