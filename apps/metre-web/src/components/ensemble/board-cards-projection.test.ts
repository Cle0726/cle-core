// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MetreBoardControls } from "./metre-board-controls.js";
import { MetreWaitingCard } from "./metre-waiting-card.js";
import { MetreProgramCard } from "./metre-program-card.js";
import {
  buildVoiceTitleMap,
  projectBoardControlVoices,
  projectMeasuresAndPatches,
  projectMemoryEntries,
  projectProgramSteps,
  projectProgramVoiceMetrics,
  projectTuningSummary,
  projectWaitingCardItems,
} from "./board-cards-projection.js";
import type { MetreBoardSnapshotView, MetreBoardVoiceView } from "../../controllers/board-controller.js";
import type { MemoryItem } from "../memory-editor/memory-editor-state.js";

const BASE_USAGE = { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 };

function makeVoice(overrides: Partial<MetreBoardVoiceView> = {}): MetreBoardVoiceView {
  return {
    threadId: "t1",
    parentThreadId: null,
    title: "声部一",
    model: null,
    external: false,
    provider: null,
    mark: "run",
    status: null,
    doing: false,
    startedAt: null,
    endedAt: null,
    requestAt: null,
    usage: BASE_USAGE,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<MetreBoardSnapshotView> = {}): MetreBoardSnapshotView {
  return {
    generatedAt: 0,
    voices: [],
    plan: [],
    pending: [],
    changes: [],
    measures: [],
    errors: [],
    usage: BASE_USAGE,
    rawCount: 0,
    lastSequence: 0,
    ...overrides,
  };
}

describe("buildVoiceTitleMap", () => {
  it("maps threadId to title, falling back to threadId when title is empty", () => {
    const snapshot = makeSnapshot({
      voices: [makeVoice({ threadId: "t1", title: "声部一" }), makeVoice({ threadId: "t2", title: "" })],
    });
    expect(buildVoiceTitleMap(snapshot)).toEqual(
      new Map([
        ["t1", "声部一"],
        ["t2", "t2"],
      ]),
    );
  });

  it("returns an empty map for null/undefined snapshot", () => {
    expect(buildVoiceTitleMap(null).size).toBe(0);
    expect(buildVoiceTitleMap(undefined).size).toBe(0);
  });
});

describe("projectProgramSteps", () => {
  it("shows the real plan states on the program card", async () => {
    const snapshot = makeSnapshot({
      plan: [
        { id: "s1", text: "准备", state: "completed" },
        { id: "s2", text: "写代码", state: "in_progress" },
        { id: "s3", text: "检查", state: "pending" },
      ],
    });
    const card = document.createElement("metre-program-card") as MetreProgramCard;
    card.steps = projectProgramSteps(snapshot);
    document.body.append(card);
    await card.updateComplete;
    expect([...card.shadowRoot!.querySelectorAll(".step-tag")].map((tag) => tag.textContent?.trim()))
      .toEqual(["已完成", "进行中", "待办"]);
    card.remove();
  });

  it("returns an empty array for a null snapshot", () => {
    expect(projectProgramSteps(null)).toEqual([]);
  });
});

describe("projectProgramVoiceMetrics", () => {
  it("maps every real voice metric field without fabricating any", () => {
    const snapshot = makeSnapshot({
      voices: [
        makeVoice({
          threadId: "t1",
          title: "声部一",
          mark: "run",
          startedAt: 10,
          endedAt: null,
          lastActiveAt: 20,
          doingText: "读取文件",
          failReason: null,
          usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, points: 1 },
        }),
      ],
    });
    expect(projectProgramVoiceMetrics(snapshot)).toEqual([
      {
        threadId: "t1",
        title: "声部一",
        mark: "run",
        startedAt: 10,
        endedAt: null,
        lastActiveAt: 20,
        doingText: "读取文件",
        failReason: null,
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, points: 1 },
      },
    ]);
  });
});

describe("projectWaitingCardItems", () => {
  it("shows wait times on mount and refresh using only the projected snapshot", async () => {
    const snapshot = makeSnapshot({
      generatedAt: 91_000,
      pending: [
        { id: "a", threadId: "t1", source: "approval", summary: "审批", createdAt: 1_000 },
        { id: "q", threadId: "t2", source: "user_question", summary: "提问", createdAt: 81_000 },
        { id: "u", threadId: "t3", source: "approval", summary: "未知", createdAt: null },
      ],
    });
    const card = new MetreWaitingCard();
    const labels = () => Array.from(card.shadowRoot!.querySelectorAll(".wait-elapsed"), (el) => el.textContent);
    card.items = projectWaitingCardItems(snapshot);
    document.body.append(card);
    try {
      await card.updateComplete;
      expect(labels()).toEqual(["等待1分", "等待10秒"]);
      card.items = projectWaitingCardItems({ ...snapshot, generatedAt: 151_000 });
      await card.updateComplete;
      expect(labels()).toEqual(["等待2分", "等待1分"]);
      card.now = 11_000;
      await card.updateComplete;
      expect(labels()).toEqual(["等待10秒"]);
    } finally {
      card.remove();
    }
  });

  it("attaches the voice title to each pending item", () => {
    const snapshot = makeSnapshot({
      voices: [makeVoice({ threadId: "t1", title: "声部一" })],
      pending: [
        { id: "p1", threadId: "t1", source: "approval", summary: "需要批准", createdAt: 5 },
      ],
    });
    expect(projectWaitingCardItems(snapshot)).toEqual([
      {
        id: "p1",
        threadId: "t1",
        source: "approval",
        summary: "需要批准",
        createdAt: 5,
        snapshotAt: 0,
        threadTitle: "声部一",
      },
    ]);
  });

  it("drops a pending item whose source the transport could not classify", () => {
    const snapshot = makeSnapshot({
      pending: [
        { id: "p1", threadId: "t1", source: "unknown", summary: "?", createdAt: null },
      ],
    });
    expect(projectWaitingCardItems(snapshot)).toEqual([]);
  });

  it("returns an empty array for a null snapshot", () => {
    expect(projectWaitingCardItems(null)).toEqual([]);
  });
});

describe("projectMeasuresAndPatches", () => {
  it("passes measures/changes through and builds a voice title map", () => {
    const snapshot = makeSnapshot({
      voices: [makeVoice({ threadId: "t1", title: "声部一" })],
      measures: [{ id: "m1", sequence: 1, threadId: "t1", kind: "checkpoint", label: "起点", at: 1 }],
      changes: [{ threadId: "t1", path: "a.ts", added: 2, removed: 1, at: 1 }],
    });
    const result = projectMeasuresAndPatches(snapshot);
    expect(result.measures).toEqual(snapshot.measures);
    expect(result.changes).toEqual(snapshot.changes);
    expect(result.voiceTitles.get("t1")).toBe("声部一");
  });

  it("degrades to empty measures/changes for a null snapshot", () => {
    const result = projectMeasuresAndPatches(null);
    expect(result.measures).toEqual([]);
    expect(result.changes).toEqual([]);
    expect(result.voiceTitles.size).toBe(0);
  });
});

describe("projectBoardControlVoices", () => {
  it('maps mark === "run" to running: true and other marks to running: false', () => {
    const snapshot = makeSnapshot({
      voices: [
        makeVoice({ threadId: "t1", title: "声部一", external: false, mark: "run" }),
        makeVoice({ threadId: "t2", title: "", external: true, mark: "wait" }),
      ],
    });
    expect(projectBoardControlVoices(snapshot)).toEqual([
      { threadId: "t1", title: "声部一", external: false, running: true },
      { threadId: "t2", title: "t2", external: true, running: false },
    ]);
  });
});

describe("projectTuningSummary", () => {
  it("surfaces the selected voice's real model, leaving tempo/permission null", () => {
    const snapshot = makeSnapshot({
      voices: [makeVoice({ threadId: "t1", model: "claude-opus-5-5" })],
    });
    expect(projectTuningSummary(snapshot, "t1", false)).toEqual({
      model: "claude-opus-5-5",
      tempoLabel: null,
      permissionLabel: null,
      paused: false,
    });
  });

  it("returns null when there is no selected voice and no paused state", () => {
    expect(projectTuningSummary(null, null)).toBeNull();
  });

  it("still returns a paused-only summary when no voice is selected", () => {
    expect(projectTuningSummary(null, null, true)).toEqual({
      model: null,
      tempoLabel: null,
      permissionLabel: null,
      paused: true,
    });
  });
});

describe("projectMemoryEntries", () => {
  it("maps MemoryItem fields onto the tuning card's memory entry shape", () => {
    const items: readonly MemoryItem[] = [
      { id: "m1", category: "project", categoryName: "项目偏好", text: "用中文回复", pinned: true, updatedAt: 42 },
    ];
    expect(projectMemoryEntries(items)).toEqual([
      { id: "m1", key: "项目偏好", summary: "用中文回复", updatedAt: 42 },
    ]);
  });

  it("returns an empty array for an empty list", () => {
    expect(projectMemoryEntries([])).toEqual([]);
  });
});

const mixedBoard = makeSnapshot({
  voices: [
    makeVoice({ threadId: "ended", endedAt: 0 }),
    makeVoice({ threadId: "live", external: true }),
    makeVoice({ threadId: "failed", mark: "fail", endedAt: 2 }),
    makeVoice({ threadId: "waiting", mark: "wait", endedAt: 3 }),
  ],
});

it("shows the stop button only for an unfinished run", async () => {
  const controls = new MetreBoardControls();
  controls.voices = projectBoardControlVoices(mixedBoard);
  document.body.append(controls);
  try {
    await controls.updateComplete;
    const stops = controls.shadowRoot!.querySelectorAll('[data-contract-btn="voice-stop"]');
    expect(Array.from(stops, (button) => button.parentElement?.dataset.threadId)).toEqual(["live"]);
  } finally {
    controls.remove();
  }
});

it("projects settled program rows without changing failure or waiting states", () => {
  expect(projectProgramVoiceMetrics(mixedBoard).map((voice) => voice.mark))
    .toEqual(["done", "run", "fail", "wait"]);
});
