// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  createStudyProgress,
  decodeStudyChoice,
  DRILL_STORE_KEY,
  GUARD_STORE_KEY,
  type DrillLocalState,
  type GuardLocalState,
} from "./game-progress.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => (map.has(key) ? (map.get(key) ?? null) : null),
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

describe("K6 study-game-modes game-progress", () => {
  it("decodes numeric, letter, and IME-fallback physical key choices", () => {
    expect(decodeStudyChoice({ key: "3", code: "Digit3" })).toBe(3);
    expect(decodeStudyChoice({ key: "B", code: "KeyB" })).toBe(2);
    expect(decodeStudyChoice({ key: "Process", code: "Digit4" })).toBe(4);
    expect(decodeStudyChoice({ key: "Process", code: "Numpad7" })).toBe(7);
    expect(decodeStudyChoice({ key: "Process", code: "KeyC" })).toBe(3);
    expect(decodeStudyChoice({ key: "0", code: "Digit0" })).toBe(0);
    expect(decodeStudyChoice({ key: "z", code: "KeyZ" })).toBe(0);
  });

  it("saves, resumes, prompts, and attemptId-guards clearing of guard mode progress", () => {
    const store = makeMemoryStorage();
    const api = createStudyProgress({
      doc: document,
      win: window,
      storage: () => store,
      now: () => 1_700_000_000_000,
    });

    const local: GuardLocalState = {
      guardRoute: {
        node: "n1",
        payload: {
          attemptId: "att-1",
          items: [{ itemId: "q1" }, { itemId: "q2" }, { itemId: "q3" }],
        },
      },
    };
    const handle = api.guard(local);
    expect(handle.start).toBe(0);
    expect(handle.save("q1", 1, 1)).toBe(true);
    expect(handle.prompt(1, 1)).toBe("这次不算完成。已答 1 / 3 题，下次可接着打。");

    // Resume from storage into fresh local state
    const resumedLocal: GuardLocalState = {};
    const resumed = api.guard(resumedLocal);
    expect(resumed.start).toBe(1);
    expect(resumed.done.has("q1")).toBe(true);

    // Different attemptId does not wipe stored attempt
    const other = api.guard({
      guardRoute: { payload: { attemptId: "att-other", items: [{ itemId: "x1" }] } },
    });
    other.clear();
    expect(store.getItem(GUARD_STORE_KEY)).not.toBeNull();

    // Matching attemptId clears storage
    resumed.clear();
    expect(store.getItem(GUARD_STORE_KEY)).toBeNull();
  });

  it("snapshots and restores drill progress per bucket, ignores demo/over, and cleans listeners", () => {
    const store = makeMemoryStorage();
    let nowMs = 1_700_000_000_000;
    const api = createStudyProgress({
      doc: document,
      win: window,
      storage: () => store,
      now: () => nowMs,
    });

    const local: DrillLocalState = {};
    const state = {
      phase: "sheet",
      index: 0,
      sessionId: "sess-1",
      queue: ["a", "b", "c"],
      correct: ["a"],
      first: ["a"],
      original: 3,
    };
    const handle = api.drill({ source: "vocab", scope: { unit: 1 } }, local, () => state);
    expect(handle.saved).toBeNull();
    expect(handle.label).toBe("进度还在这一页上。");

    handle.snapshot();
    expect(local.drillSaved?.index).toBe(1);
    expect(store.getItem(DRILL_STORE_KEY)).not.toBeNull();
    handle.stop();

    // Fresh drill instance restores saved bucket and formats label
    const restored = api.drill({ source: "vocab", scope: { unit: 1 } }, {}, () => ({
      phase: "over",
      index: 3,
      sessionId: "sess-1",
      queue: ["a", "b", "c"],
    }));
    expect(restored.saved?.sessionId).toBe("sess-1");
    expect(restored.label).toBe("已完成 1 / 3，进度已自动保存。");
    restored.clear();
    expect(JSON.parse(store.getItem(DRILL_STORE_KEY) || "{}")).toEqual({});
    restored.stop();

    // Demo routes do not persist
    const demoLocal: DrillLocalState = {};
    const demo = api.drill({ demo: true, source: "vocab" }, demoLocal, () => state);
    demo.snapshot(1);
    expect(demoLocal.drillSaved).toBeUndefined();
    demo.stop();

    // Expired buckets (>14 days) are pruned on read
    store.setItem(
      DRILL_STORE_KEY,
      JSON.stringify({
        "mixed:null": { sessionId: "old", queue: ["x"], index: 0, savedAt: nowMs },
      }),
    );
    nowMs += 15 * 86_400_000;
    const expired = api.drill({ source: "mixed" }, {}, () => state);
    expect(expired.saved).toBeNull();
    expired.stop();
  });

  it("delegates explain() to studyLecture.lectureNode when present or falls back to textContent", () => {
    const host = document.createElement("div");
    const fallbackNode = document.createElement("p");
    host.append(fallbackNode);

    const withoutLecture = createStudyProgress({ doc: document, win: window });
    withoutLecture.explain(fallbackNode, "plain explanation");
    expect(fallbackNode.textContent).toBe("plain explanation");

    const withLecture = createStudyProgress({
      doc: document,
      win: window,
      getStudyLecture: () => ({
        lectureNode: (text) => {
          const div = document.createElement("div");
          div.className = "pkp-lecture";
          div.textContent = `rich:${text}`;
          return div;
        },
      }),
    });
    withLecture.explain(fallbackNode, "deep dive");
    expect(host.querySelector(".pkp-lecture")?.textContent).toBe("rich:deep dive");
  });
});
