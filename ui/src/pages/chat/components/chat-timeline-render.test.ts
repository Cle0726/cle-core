import { html, render } from "lit";
import { describe, expect, it, vi } from "vitest";
import type { MessageGroup, ToolCard } from "../../../lib/chat/chat-types.ts";
import { buildChatTimelineItems } from "../chat-thread.ts";
import { collapseTimelineRows } from "../chat-timeline-rows.ts";
import { pinkieTimelineView } from "../chat-timeline-view.ts";
import type { TimelineItem } from "../chat-timeline.ts";
import { createProcessCardController } from "../process-card-controller.ts";
import {
  renderTimelineGroup,
  renderTimelineMessageGroup,
  renderTimelineStep,
} from "./chat-timeline-render.ts";
import type { ProcessStatusPill } from "./process-status-pill.ts";
import type { ProcessThinkingBox } from "./process-thinking-box.ts";

// These rendered step/status slots do not contain math; leave optional KaTeX
// asset loading to the markdown renderer's own tests.
vi.mock("../../../lib/rich-math/render-markdown-math.ts", () => ({
  renderMarkdownMath: () => {},
  hasPendingMath: () => false,
}));

function mount(template: unknown): HTMLElement {
  const host = document.createElement("div");
  render(template, host);
  return host;
}

function stepGroup(role: string, message: unknown, extra: Record<string, unknown> = {}) {
  return {
    kind: "group",
    key: `step-${role}`,
    role,
    messages: [{ message, key: `step-${role}:0` }],
    timestamp: 1,
    isTimelineStep: true,
    ...extra,
  } as TimelineItem;
}

const stubRender = (entry: { key: string }) => html`<p data-row=${entry.key}></p>`;

describe("renderTimelineStep", () => {
  it("splits a tool step into one row per call plus its prose", () => {
    const message = {
      role: "assistant",
      content: [
        { type: "text", text: "Checking files" },
        { type: "tool_call", name: "exec", callId: "c1", arguments: { cmd: "ls" } },
        { type: "tool_call", name: "read", callId: "c2", arguments: { path: "a" } },
      ],
    };
    const calls: ToolCard[] = [
      { id: "t1", callId: "c1", name: "exec" },
      { id: "t2", callId: "c2", name: "read" },
    ];
    const host = mount(
      renderTimelineStep(stepGroup("tool", message), "tool", () => calls, stubRender),
    );
    expect(host.querySelectorAll(".chat-group--timeline-tools")).toHaveLength(1);
    expect(host.querySelectorAll(".chat-timeline-tool-row")).toHaveLength(2);
    expect(host.querySelectorAll(".chat-timeline-text-row")).toHaveLength(1);
    expect(
      [...host.querySelectorAll("[data-row]")].map((el) => el.getAttribute("data-row")),
    ).toEqual([
      "step-tool:0:timeline:text:0",
      "step-tool:0:timeline:tool:1",
      "step-tool:0:timeline:tool:2",
    ]);
  });

  it("returns null for groups the native renderer keeps", () => {
    const message = { role: "assistant", content: [{ type: "text", text: "hi" }] };
    expect(
      renderTimelineStep(
        stepGroup("assistant", message, { isTimelineStep: false }),
        "assistant",
        () => [],
        stubRender,
      ),
    ).toBeNull();
    expect(renderTimelineStep(stepGroup("user", message), "user", () => [], stubRender)).toBeNull();
  });
});

describe("renderTimelineMessageGroup", () => {
  it("draws an assistant step without avatar or footer", () => {
    const group = stepGroup("assistant", {
      role: "assistant",
      content: [{ type: "text", text: "Interim note" }],
      timestamp: 1,
    }) as unknown as MessageGroup;
    const host = mount(renderTimelineMessageGroup(group, { showReasoning: false }));
    expect(host.querySelector(".chat-group--timeline-step")).not.toBeNull();
    expect(host.querySelector(".chat-avatar")).toBeNull();
    expect(host.querySelector(".chat-group-footer")).toBeNull();
    expect(host.textContent).toContain("Interim note");
  });

  it("still hides a tool step when tool calls are hidden", () => {
    const group = stepGroup("tool", {
      role: "assistant",
      content: [{ type: "tool_call", name: "exec", callId: "c1" }],
    }) as unknown as MessageGroup;
    const host = mount(
      renderTimelineMessageGroup(group, { showReasoning: false, showToolCalls: false }),
    );
    expect(host.querySelector(".chat-group")).toBeNull();
  });
});

describe("process snapshots in the real timeline view", () => {
  it.each([
    ["agent:main:second", "agent:main:second"],
    ["main", "main"],
    ["agent:main:main", "main"],
    ["main", "agent:main:main"],
  ])(
    "feeds only the owning card's native thinking and status slots (%s / %s)",
    async (session, keySession) => {
      const key = `pinkie:process:${keySession}:run:r`;
      const controller = createProcessCardController({
        getSessionKey: () => session,
        resolveCardKey: () => key,
        reducedMotion: () => true,
        storage: { getItem: () => null, setItem: () => {} },
      });
      const host = document.createElement("div");
      document.body.append(host);
      try {
        controller.start();
        const emit = (stream: string, data: Record<string, unknown>) =>
          controller.handleGatewayEvent("agent", { runId: "r", sessionKey: session, stream, data });
        emit("lifecycle", { phase: "start" });
        emit("thinking", { delta: "one real thought" });
        emit("tool", { phase: "start", name: "read" });
        const snapshot = controller.getSnapshot(key);
        expect(snapshot.statusState).toBe("working");
        const card = (id: string) =>
          ({
            kind: "group",
            key: id,
            role: "assistant",
            messages: [],
            timestamp: 1,
            isProcessCard: true,
            processLive: true,
            processRows: [],
            processRowCount: 1,
          }) as TimelineItem;
        render(
          [key, "unrelated", "pinkie:process:agent:main:foreign:run:r"].map((id) =>
            renderTimelineGroup(
              card(id),
              session,
              () => null,
              () => snapshot,
            ),
          ),
          host,
        );
        const pills = [...host.querySelectorAll<ProcessStatusPill>("laolao-process-status")];
        const slots = [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")];
        await Promise.all([...pills, ...slots].map((el) => el.updateComplete));
        expect(pills[0].view).toEqual({
          state: "working",
          phrase: snapshot.statusPhrase,
          time: snapshot.statusTime,
        });
        expect(pills[0].querySelector(".pinkie-status__phrase")?.textContent).toBe(
          snapshot.statusPhrase,
        );
        expect(slots[0].episodes[0].typing).toEqual(snapshot.typingViews[0]);
        expect(slots[0].textContent).toContain("one real thought");
        expect(pills[1].view).toBeNull();
        expect(pills[2].view).toBeNull();
        expect(host.querySelector('[data-pinkie-process="unrelated"] .pinkie-thinking')).toBeNull();
      } finally {
        controller.dispose();
        host.remove();
      }
    },
  );
});

describe("native history thought slots", () => {
  it("renders each history burst once at the next available slot and restores stopped status", async () => {
    const session = "agent:main:history-fixture";
    const key = `pinkie:process:${session}:run:recorded`;
    const card = {
      kind: "group",
      key,
      role: "assistant",
      messages: [],
      timestamp: 1,
      isProcessCard: true,
      processLive: false,
      processUnfinished: true,
      processState: "oops",
      processThinking: "first\n\nsecond\n\nthird",
      processThinkingSegments: [
        { text: "first", ms: 0, anchor: 0 },
        { text: "second", ms: 0, anchor: 1 },
        { text: "third", ms: 0, anchor: 3 },
      ],
      processRows: [{ kind: "group", key: "visible-row", pinkieThinkingAnchor: 2 }],
      processRowCount: 3,
    } as TimelineItem;
    const host = document.createElement("div");
    document.body.append(host);
    try {
      render(
        renderTimelineGroup(card, session, () => null),
        host,
      );
      await Promise.all(
        [
          ...host.querySelectorAll<ProcessThinkingBox | ProcessStatusPill>(
            "laolao-process-thinking, laolao-process-status",
          ),
        ].map((element) => element.updateComplete),
      );
      const details = host.querySelector("details.pinkie-process")!;
      expect(details.getAttribute("data-pinkie-has-thinking")).toBe("1");
      const slots = [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")];
      expect(
        slots.map((slot) => slot.querySelector(".pinkie-thinking__text")?.textContent),
      ).toEqual(["first", "second", "third"]);
      expect(host.querySelectorAll(".pinkie-thinking.is-entering")).toHaveLength(0);
      expect(host.querySelector(".pinkie-status-pill")?.getAttribute("data-state")).toBe("oops");
    } finally {
      host.remove();
    }
  });

  it("does not duplicate a history-only card's first and tail segment at zero rows", async () => {
    const card = {
      kind: "group",
      key: "record-with-no-tool-rows",
      role: "assistant",
      messages: [],
      isProcessCard: true,
      processLive: false,
      processThinking: "history without tools",
      processThinkingSegments: [{ text: "history without tools", ms: 0, anchor: 0 }],
      processRows: [],
      processRowCount: 0,
    } as TimelineItem;
    // A finished card starts folded; this is what the user sees after opening it.
    pinkieTimelineView("record-with-no-tool-rows").processChoice = true;
    const host = document.createElement("div");
    document.body.append(host);
    try {
      render(
        renderTimelineGroup(card, "agent:main:history-fixture", () => null),
        host,
      );
      await Promise.all(
        [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")].map(
          (element) => element.updateComplete,
        ),
      );
      expect(host.querySelectorAll(".pinkie-thinking")).toHaveLength(1);
      expect(host.querySelector(".pinkie-thinking__text")?.textContent).toBe(
        "history without tools",
      );
    } finally {
      host.remove();
    }
  });
});

it("lets the foreign process-card owner hydrate and paint the old slots exactly once", async () => {
  const scope = globalThis as Record<string, unknown>;
  const legacyKey = "__laolaoProcessCard";
  const previous = scope[legacyKey];
  const lookup = vi.fn();
  scope[legacyKey] = { schedule() {} };
  const host = document.createElement("div");
  document.body.append(host);
  try {
    const card = {
      kind: "group",
      key: "foreign-owned",
      isProcessCard: true,
      processLive: true,
      processThinkingSegments: [{ text: "legacy owner thought", ms: 0, anchor: 0 }],
      processRows: [],
      processRowCount: 0,
    } as TimelineItem;
    render(
      renderTimelineGroup(card, "agent:main:fixture", () => null, lookup),
      host,
    );
    await Promise.all(
      [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")].map(
        (element) => element.updateComplete,
      ),
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(host.querySelectorAll(".pinkie-thinking")).toHaveLength(0);
    const slot = host.querySelector("[data-pinkie-thinking-seg='0']") as ProcessThinkingBox & {
      pinkieHistorySegments: unknown[];
    };
    expect(slot.pinkieHistorySegments).toEqual(card.processThinkingSegments);
    expect(host.querySelector(".pinkie-status-pill")).toBeNull();
  } finally {
    if (previous === undefined) {
      delete scope[legacyKey];
    } else {
      scope[legacyKey] = previous;
    }
    host.remove();
  }
});

it("restores an active card on refresh but never starts a fake elapsed timer", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  try {
    const card = {
      kind: "group",
      key: "refresh-live",
      isProcessCard: true,
      processLive: true,
      processRows: [],
      processRowCount: 0,
    } as TimelineItem;
    render(
      renderTimelineGroup(card, "agent:main:fixture", () => null),
      host,
    );
    const pill = host.querySelector<ProcessStatusPill>("laolao-process-status")!;
    await pill.updateComplete;
    expect(pill.querySelector(".pinkie-status-pill")?.getAttribute("data-state")).toBe("thinking");
    expect(pill.querySelector(".pinkie-status__time")?.textContent).toBe("");
  } finally {
    host.remove();
  }
});

it("reads scoped historical cache only and does not persist rendered history across split panes", async () => {
  const key = "laolao:process-thinking:v1";
  const foreign = {
    text: "foreign A",
    ms: 1000,
    count: 1,
    at: 1,
    turn: { session: "agent:main:a", id: "legacy-owner" },
  };
  const scoped = {
    text: "scoped B",
    ms: 1000,
    count: 1,
    at: 1,
    turn: { session: "agent:main:b", id: "legacy-owner" },
  };
  const initial = JSON.stringify({
    "pinkie:process:legacy-owner": foreign,
    "pinkie:process:agent:main:b:legacy-owner": scoped,
    "pinkie:process:agent:main:b:other-owner": foreign,
  });
  const storage = { getItem: vi.fn(() => initial), setItem: vi.fn() };
  const left = createProcessCardController({
    getSessionKey: () => "agent:main:a",
    storage,
    saveDebounceMs: 0,
  });
  const right = createProcessCardController({
    getSessionKey: () => "agent:main:b",
    storage,
    saveDebounceMs: 0,
  });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    left.start();
    right.start();
    const lookup = vi.fn((cardKey: string) => right.getSnapshot(cardKey));
    const card = (session: string, id: string, text: string, legacyKey: string) =>
      ({
        kind: "group",
        key: `pinkie:process:${session}:run:${id}`,
        isProcessCard: true,
        processLive: false,
        processUnfinished: true,
        processThinking: text,
        processLegacyKey: legacyKey,
        processRows: [],
        processRowCount: 0,
      }) as TimelineItem;
    const cards = [
      card("agent:main:a", "left", "durable A", "pinkie:process:unknown"),
      card("agent:main:b", "right", "durable B", "pinkie:process:legacy-owner"),
      card("agent:main:b", "guard", "durable guarded B", "pinkie:process:other-owner"),
    ];
    render(
      [
        renderTimelineGroup(
          cards[0]!,
          "agent:main:a",
          () => null,
          (cardKey) => left.getSnapshot(cardKey),
        ),
        ...cards
          .slice(1)
          .map((item) => renderTimelineGroup(item, "agent:main:b", () => null, lookup)),
      ],
      host,
    );
    await Promise.all(
      [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")].map(
        (el) => el.updateComplete,
      ),
    );
    expect(
      [...host.querySelectorAll(".pinkie-thinking__text")].map((el) => el.textContent),
    ).toEqual(["durable A", "scoped B", "durable guarded B"]);
    expect(lookup).not.toHaveBeenCalledWith("pinkie:process:legacy-owner");
    expect(lookup).not.toHaveBeenCalledWith("pinkie:process:other-owner");
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(Object.keys(left.store).toSorted()).toEqual(Object.keys(JSON.parse(initial)).toSorted());
    expect(Object.keys(right.store).toSorted()).toEqual(
      Object.keys(JSON.parse(initial)).toSorted(),
    );
    expect(storage.getItem).toHaveBeenCalledWith(key);
  } finally {
    left.dispose();
    right.dispose();
    host.remove();
  }
});

it("exposes data-pinkie-tool-calls on collapsed process cards for plan-card anchoring", () => {
  const card = {
    kind: "group",
    key: "collapsed-plan-turn",
    role: "assistant",
    messages: [],
    isProcessCard: true,
    processLive: false,
    processRunId: "run-plan-42",
    processToolAnchors: { "call-anchor-1": 0 },
    processRows: [
      {
        kind: "group",
        key: "row-1",
        messages: [
          {
            key: "m1",
            message: {
              role: "assistant",
              content: [{ type: "tool_call", name: "plan_update", callId: "call-plan-42" }],
            },
          },
        ],
      },
    ],
    processRowCount: 1,
  } as TimelineItem;
  const host = document.createElement("div");
  document.body.append(host);
  try {
    render(
      renderTimelineGroup(card, "agent:main:main", () => null),
      host,
    );
    const group = host.querySelector<HTMLElement>(".chat-group--process")!;
    expect(host.querySelector(".pinkie-process__rows")).toBeNull();
    expect(group.dataset.pinkieRun).toBe("run-plan-42");
    expect(group.dataset.pinkieToolCalls?.split(" ")).toEqual(["call-anchor-1", "call-plan-42"]);
  } finally {
    host.remove();
  }
});

describe("a long running job", () => {
  const session = "agent:main:long-job";
  // Two shapes, as in the product: a row that inherits its neighbour's place
  // cannot reuse the DOM there and gets rebuilt.
  const plain = (row: TimelineItem) =>
    row.role === "tool" ? html`<p data-row=${row.key}></p>` : html`<i data-row=${row.key}></i>`;
  const step = (index: number) => 1000 + index * 10;

  function renderJob(host: HTMLElement, firstTool: number, steps: number): HTMLElement[] {
    const range = (from: number) =>
      Array.from({ length: steps - from }, (_, offset) => from + offset);
    const card = (
      buildChatTimelineItems({
        sessionKey: session,
        messages: [{ role: "user", content: "run the tests", timestamp: 1 }],
        streamSegments: range(0).map((index) => ({
          text: `step ${index} starts`,
          ts: step(index),
          toolCallId: `call-${index}`,
        })),
        toolMessages: range(firstTool).map((index) => ({
          role: "assistant",
          toolCallId: `call-${index}`,
          timestamp: step(index),
          content: [
            { type: "toolcall", name: "exec", arguments: { command: `test ${index}` } },
            { type: "toolresult", name: "exec", text: "ok" },
          ],
        })),
        stream: null,
        streamStartedAt: null,
        showToolCalls: true,
      }) as unknown as TimelineItem[]
    ).find((item) => item.isProcessCard)!;
    pinkieTimelineView(card.key).processChoice = true;
    render(renderTimelineGroup(card, session, plain), host);
    return [...host.querySelectorAll<HTMLElement>("[data-row]")];
  }

  it.each([
    { name: "the oldest live tool is dropped", from: [0, 30], to: [1, 31], leaves: 1 },
    { name: "the 80-row window moves on", from: [0, 45], to: [0, 46], leaves: 2 },
  ])("keeps every remaining row when $name", ({ from, to, leaves }) => {
    const host = document.createElement("div");
    const before = renderJob(host, from[0]!, from[1]!);
    const keys = before.map((row) => row.dataset.row);
    const after = renderJob(host, to[0]!, to[1]!);

    const kept = before.filter((row) => host.contains(row));
    expect(before.length - kept.length).toBe(leaves);
    expect(after.slice(0, kept.length)).toEqual(kept);
    expect(kept.map((row) => row.dataset.row)).toEqual(
      keys.filter((_, index) => kept.includes(before[index]!)),
    );
  });

  it("keeps the thoughts of folded rows while the window moves on", async () => {
    const card = (rowCount: number) =>
      ({
        kind: "group",
        key: `pinkie:process:${session}:run:folded`,
        role: "assistant",
        messages: [],
        timestamp: 1,
        isProcessCard: true,
        processLive: true,
        processThinkingSegments: [1, 2, 3].map((anchor) => ({
          text: `thought ${anchor}`,
          ms: 0,
          anchor,
        })),
        processRows: collapseTimelineRows(
          Array.from({ length: rowCount }, (_, index) => ({
            kind: "group",
            key: `row-${index}`,
            role: "assistant",
            messages: [],
            pinkieThinkingAnchor: index,
          })),
          80,
          "folded",
        ),
        processRowCount: rowCount,
      }) as TimelineItem;
    const host = document.createElement("div");
    document.body.append(host);
    try {
      const thoughts = async (rowCount: number) => {
        render(renderTimelineGroup(card(rowCount), session, plain), host);
        await Promise.all(
          [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")].map(
            (slot) => slot.updateComplete,
          ),
        );
        return [...host.querySelectorAll<HTMLElement>(".pinkie-thinking")];
      };
      const before = await thoughts(90);
      const after = await thoughts(92);
      expect(before).toHaveLength(3);
      expect(after).toEqual(before);
      // Same place as before: under "earlier steps", above the first visible row.
      const slot = after[0]!.closest("laolao-process-thinking")!;
      expect(slot.previousElementSibling?.className).toBe("chat-timeline-overflow");
      expect(slot.nextElementSibling?.getAttribute("data-row")).toBe("row-13");
      expect(slot.getAttribute("data-pinkie-thinking-seg")).toBe("13");
    } finally {
      host.remove();
    }
  });

  it("virtualizes long process row lists inside native stage without dropping spacer geometry", () => {
    const scope = globalThis as { Pinkie?: { cleStage?: unknown } };
    const previousPinkie = scope.Pinkie;
    scope.Pinkie = { ...previousPinkie, cleStage: {} };
    const cardKey = `pinkie:process:${session}:run:virtual-tools`;
    pinkieTimelineView(cardKey).processChoice = true;
    const rows = Array.from({ length: 48 }, (_, index) => ({
      kind: "group",
      key: `step-${index}`,
      role: "assistant",
      messages: [],
      pinkieThinkingAnchor: index,
    }));
    const card = {
      kind: "group",
      key: cardKey,
      role: "assistant",
      messages: [],
      timestamp: 1,
      isProcessCard: true,
      processLive: true,
      processRows: rows,
      processRowCount: rows.length,
    } as TimelineItem;
    const host = document.createElement("div");
    document.body.append(host);
    try {
      render(renderTimelineGroup(card, session, plain), host);
      const rendered = host.querySelectorAll("[data-row]");
      expect(rendered.length).toBeGreaterThan(0);
      expect(rendered.length).toBeLessThan(rows.length);
      expect(host.querySelector(".pinkie-process__virtual-spacer")).not.toBeNull();
    } finally {
      if (previousPinkie === undefined) {
        delete scope.Pinkie;
      } else {
        scope.Pinkie = previousPinkie;
      }
      host.remove();
    }
  });
});
