/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createThreadEventStore } from "../../../../src/gateway/thread-events.js";
import "../components/metre-app.js";
import type { MetreApp } from "../components/metre-app.js";
import type { MetreTurnItem } from "../components/thread/metre-turn-item.js";
import type { ThreadRpc } from "../transport/thread-stream-client.js";

const threadId = "agent:metre:k8-synthetic";

function harness(maxItems = 128) {
  const log = createThreadEventStore({ maxItems });
  const replays: Array<{
    params: Readonly<Record<string, unknown>>;
    mode: "delta" | "snapshot";
    synchronized: boolean;
  }> = [];
  let hold: Promise<void> | undefined;

  // Only the transport boundary is local. The journal owns sequence allocation,
  // pruning and replay selection; metre-app owns its own stream client and store.
  const rpc: ThreadRpc = {
    async request(method, params) {
      if (method === "chat.history") {
        return { sessionKey: threadId, messages: [] };
      }
      if (method !== "thread.events.replay") {
        throw new Error("No fixture for " + method);
      }
      if (params.threadId !== threadId) {
        throw new Error("Foreign replay request");
      }
      const after = params.afterSequence;
      if (after !== undefined && typeof after !== "number") {
        throw new Error("Invalid cursor");
      }
      const result = log.replayAfter(threadId, after);
      const reply = {
        ...result,
        threadId,
        streamId: log.streamId,
        lastSequence: log.stats(threadId).lastSequence,
      };
      replays.push({ params, mode: result.mode, synchronized: result.synchronized });
      const gate = hold;
      hold = undefined;
      if (gate) {
        await gate;
      }
      return reply;
    },
  };
  const app = document.createElement("metre-app") as MetreApp;
  app.model = {
    selectedKey: threadId,
    sessions: [{ key: threadId }],
    connection: "connected",
    rpc,
  };
  return {
    app,
    log,
    replays,
    mount() {
      document.body.append(app);
    },
    holdNextReplay() {
      let release!: () => void;
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}

function turns(app: MetreApp): MetreTurnItem[] {
  return [
    ...(app.shadowRoot
      ?.querySelector("metre-timeline")
      ?.shadowRoot?.querySelectorAll<MetreTurnItem>("metre-turn-item") ?? []),
  ];
}

async function setConnection(app: MetreApp, connection: "connected" | "reconnecting") {
  app.model = { ...app.model, connection };
  await app.updateComplete;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("K8-3 event dictionary across the live Metre shell", () => {
  it("renders every known dictionary entry from its server envelope, not a raw JSON fallback", async () => {
    const { app, log, mount } = harness();
    const cases = [
      ["user_message", { role: "user", text: "第一条提问" }, ".message-body--user", "第一条提问"],
      [
        "assistant_message",
        { runId: "r", stream: "assistant", data: { text: "第一条回复" } },
        ".message-body",
        "第一条回复",
      ],
      ["agent_thinking", { data: { text: "正在梳理" } }, "metre-thinking-block", "正在梳理"],
      ["tool_call", { data: { toolName: "合成查询" } }, "metre-tool-card", "合成查询"],
      [
        "command_output.delta",
        { data: { output: "合成输出", language: "text" } },
        "metre-code-block",
        "合成输出",
      ],
      [
        "agent_patch",
        { files: [{ path: "synthetic.txt", status: "modified", insertions: 3 }] },
        '[data-testid="turn-patch-card"]',
        "synthetic.txt",
      ],
      [
        "agent_error",
        { code: 504, message: "request timed out" },
        '[role="alert"]',
        "网络请求超时",
      ],
      [
        "agent_lifecycle",
        { phase: "end", startedAt: 1000, endedAt: 4000 },
        '[role="status"]',
        "本轮已完成",
      ],
      [
        "approval_request",
        { state: "pending", summary: "合成审批" },
        '[role="status"]',
        "合成审批",
      ],
      [
        "session_replaced",
        { reason: "compaction", previousSessionKey: "a", newSessionKey: "b" },
        '[role="separator"]',
        "压缩换记录",
      ],
      [
        "session_replaced",
        { reason: "midnight_rollover", previousSessionKey: "b", newSessionKey: "c" },
        '[role="separator"]',
        "跨天换记录",
      ],
      [
        "session_replaced",
        { reason: "new_session", previousSessionKey: "c", newSessionKey: "d" },
        '[role="separator"]',
        "新会话记录",
      ],
      ["continuation_wake", { jobId: "synthetic-job" }, '[role="status"]', "synthetic-job"],
      [
        "subagent.updated",
        { childThreadId: "agent:metre:child", status: "completed", summary: "子任务完成" },
        '[data-testid="turn-subagent-card"]',
        "子任务完成",
      ],
      [
        "plan.updated",
        { title: "起草计划", steps: [{ text: "检查结果", status: "completed" }] },
        '[data-testid="turn-plan-card"]',
        "检查结果",
      ],
    ] as const;
    const expected = cases.map(([kind, payload]) => log.append(threadId, kind, payload));
    mount();
    await vi.waitFor(() => {
      const rows = turns(app);
      expect(rows.map((row) => row.item?.sequence)).toEqual(expected.map((e) => e.sequence));
      for (const [i, entry] of cases.entries()) {
        const [kind, , selector, copy] = entry;
        const view = rows[i]!.shadowRoot!;
        const content = view.querySelector(selector);
        expect(content, kind).not.toBeNull();
        expect((content?.shadowRoot ?? content)?.textContent, kind).toContain(copy);
        expect(view.querySelector(".event > pre"), kind).toBeNull();
      }
    });
  });

  it("renders adapter command output from flat and nested delta fields", async () => {
    const { app, log, mount } = harness();
    const delta = {
      provider: "claude",
      turnId: "turn",
      itemId: "item",
      channel: "stdout",
      delta: "echo hi\n",
    };
    log.append(threadId, "command_output.delta", delta);
    log.append(threadId, "command_output.delta", { data: { ...delta, delta: "nested output" } });
    log.append(threadId, "command_output.delta", { ...delta, data: { output: "existing output" } });
    mount();
    await vi.waitFor(() => {
      const rows = turns(app);
      expect(rows).toHaveLength(3);
      for (const [index, expected] of ["echo hi", "nested output", "existing output"].entries()) {
        const view = rows[index]?.shadowRoot;
        expect(view?.querySelector("metre-code-block")?.shadowRoot?.textContent).toContain(
          expected,
        );
        expect(view?.querySelector(".event > pre")).toBeNull();
      }
    });
  });

  it("advances the replay cursor past an unknown kind without showing a row", async () => {
    const { app, log, mount, replays } = harness();
    const before = log.append(threadId, "user_message", { text: "之前" });
    mount();
    await vi.waitFor(() =>
      expect(turns(app).map((row) => row.item?.sequence)).toEqual([before.sequence]),
    );
    const unknown = log.append(threadId, "future.unknown", { synthetic: "opaque" });
    app.onThreadEvent(unknown);
    // The next request must use the unknown event's cursor even though no card is supported.
    await app.syncThread(threadId);
    expect(replays.at(-1)?.params.afterSequence).toBe(unknown.sequence);
    const after = log.append(threadId, "user_message", { text: "之后" });
    app.onThreadEvent(after);
    await vi.waitFor(() =>
      expect(turns(app).at(-1)?.shadowRoot?.querySelector(".message-body")?.textContent).toBe(
        "之后",
      ),
    );
    expect(turns(app).map((row) => row.item.sequence)).toEqual([before.sequence, after.sequence]);
  });

  it.each([
    { label: "inside", maxItems: 12, missed: 3, mode: "delta" },
    { label: "outside", maxItems: 4, missed: 6, mode: "snapshot" },
  ] as const)(
    "reconciles $label the retention window, including reordered live/replay overlap",
    async ({ maxItems, missed, mode }) => {
      const { app, log, mount, replays, holdNextReplay } = harness(maxItems);
      const append = (text: string) => log.append(threadId, "user_message", { text });
      const first = append("before");
      mount();
      await vi.waitFor(() =>
        expect(turns(app)[0]?.shadowRoot?.querySelector(".message-body")?.textContent).toBe(
          "before",
        ),
      );
      await setConnection(app, "reconnecting");
      for (let i = 0; i < missed; i++) {
        append("offline-" + i);
      }
      const beforeReconnect = log.replayAfter(threadId).events;
      const release = holdNextReplay();
      try {
        await setConnection(app, "connected");
        await vi.waitFor(() =>
          expect(replays.at(-1)).toEqual({
            params: { threadId, streamId: log.streamId, afterSequence: first.sequence },
            mode,
            synchronized: true,
          }),
        );
        // Reorder live deliveries, never the authoritative journal. In-window, two
        // new events race the captured delta. Outside it, duplicate already-retained
        // rows so the final DOM can be checked against the exact current server window.
        const early = mode === "delta" ? append("live-early") : beforeReconnect.at(-2)!;
        const late = mode === "delta" ? append("live-late") : beforeReconnect.at(-1)!;
        app.onThreadEvent(late);
        app.onThreadEvent(beforeReconnect.at(-1)!);
        app.onThreadEvent(early);
      } finally {
        release();
      }

      const expected = log.replayAfter(threadId).events;
      await vi.waitFor(() => {
        const seen = turns(app).map((row) => [
          row.item?.sequence,
          row.shadowRoot?.querySelector(".message-body")?.textContent,
        ]);
        expect(seen).toEqual(
          expected.map((e) => [e.sequence, (e.payload as { text: string }).text]),
        );
        expect(replays.at(-1)?.params.afterSequence).toBe(expected.at(-1)!.sequence);
      });
    },
  );
});
