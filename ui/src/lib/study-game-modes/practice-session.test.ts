// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  createPracticeSession,
  type PracticeAnswerRecord,
  type PracticeSessionData,
} from "./practice-session.ts";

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

describe("K6 study-game-modes practice-session", () => {
  it("renders in-progress resume strip and module cards and abandons cleanly", async () => {
    const local = makeMemoryStorage();
    local.setItem("pinkie-practice-pending:set-1", JSON.stringify({ setId: "set-1" }));
    const deskGo = vi.fn();
    const api = createPracticeSession({
      doc: document,
      win: window,
      localStorage: () => local,
      getDesk: () => ({ go: deskGo }),
    });

    const body = document.createElement("div");
    const go = vi.fn();
    const call = vi.fn().mockResolvedValue({ ok: true });
    const toast = vi.fn();

    api.home({
      body,
      go,
      g: { call, toast },
      ov: {
        inProgress: [
          {
            setId: "set-1",
            bucket: "mod-1",
            title: "Part I Listening",
            mode: "module",
            module: "part1",
            done: 3,
            total: 10,
            draftCount: 2,
            audioTime: 0,
          },
        ],
        modules: [
          { id: "part1", name: "Part I", note: "Listening", total: 10, done: 3 },
          { id: "part2", name: "Part II", note: "Empty", total: 0, done: 0 },
        ],
      },
    });

    expect(body.querySelector(".pkp-resume .pkp-open-pill")?.textContent).toBe(
      "继续 3/10 · 草稿 2",
    );
    body.querySelector<HTMLButtonElement>(".pkp-rcard__main")?.click();
    expect(go).toHaveBeenCalledWith(expect.any(HTMLButtonElement), {
      setId: "set-1",
      mode: "module",
      module: "part1",
    });

    body.querySelector<HTMLButtonElement>(".pkp-rcard__drop")?.click();
    await vi.waitFor(() => {
      expect(deskGo).toHaveBeenCalledWith("gamepractice");
    });
    expect(local.getItem("pinkie-practice-pending:set-1")).toBeNull();

    const modButtons = body.querySelectorAll<HTMLButtonElement>(".pkp-mod");
    expect(modButtons[0]?.disabled).toBe(false);
    expect(modButtons[1]?.disabled).toBe(true);
  });

  it("persists local drafts, migrates legacy sessionStorage drafts, flushes to RPC, and stops cleanly", async () => {
    const local = makeMemoryStorage();
    const sess = makeMemoryStorage();
    sess.setItem("pkp-draft:set-2:q1", "legacy answer");
    const call = vi.fn().mockResolvedValue({ ok: true });
    const api = createPracticeSession({
      doc: document,
      win: window,
      localStorage: () => local,
      sessionStorage: () => sess,
      now: () => 2_000,
      getGame: () => ({ call, toast: vi.fn() }),
    });

    const data: PracticeSessionData = {
      setId: "set-2",
      updatedAt: 1_000,
      items: [{ itemId: "q1", prompt: "Prompt 1" }],
    };
    const answered: Record<string, PracticeAnswerRecord> = {};
    const state = api.session(data, answered);

    const input = document.createElement("input");
    const fire = document.createElement("button");
    state.bind(input, data.items[0]!, fire);
    expect(input.value).toBe("legacy answer");
    expect(fire.getAttribute("aria-disabled")).toBe("false");

    input.value = "updated answer";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(sess.getItem("pkp-draft:set-2:q1")).toBeNull();
    expect(state.hasDraft()).toBe(true);
    expect(local.getItem("pinkie-practice-pending:set-2")).not.toBeNull();

    await state.flush();
    expect(call).toHaveBeenCalledWith(
      "practice.saveDraft",
      expect.objectContaining({
        setId: "set-2",
        drafts: { q1: "updated answer" },
        replace: true,
      }),
      15000,
    );
    expect(local.getItem("pinkie-practice-pending:set-2")).toBeNull();

    state.answeredItem(data.items[0]!, { given: "A", key: "A", why: "matched" });
    expect(state.drafts.q1).toBeUndefined();
    state.stop(true);
  });

  it("renders Task 4 term-match slots, cross-out toggles, and read-only answered history", () => {
    const local = makeMemoryStorage();
    const api = createPracticeSession({
      doc: document,
      win: window,
      localStorage: () => local,
      getExam: () => ({
        parseTermExamples: () => [{ letter: "A", text: "Example term" }],
      }),
    });

    const items = [
      {
        itemId: "t1",
        qkind: "term-match",
        material: "m1",
        no: "51",
        prompt: "Slot 1",
        options: { A: "Alpha" },
      },
      { itemId: "t2", qkind: "term-match", material: "m1", no: "51", prompt: "Slot 2" },
    ];
    const data: PracticeSessionData = {
      setId: "set-3",
      materials: { m1: "raw" },
      items,
    };
    const answered: Record<string, PracticeAnswerRecord> = {};
    const state = api.session(data, answered);

    const qCol = document.createElement("div");
    const list = document.createElement("div");
    const optA = document.createElement("button");
    optA.className = "pkq-opt";
    optA.dataset.key = "A";
    list.append(optA);
    qCol.append(list);
    const fire = document.createElement("button");
    const clear = vi.fn();

    api.terms({ it: items[0]!, data, list, qCol, state, answered, fire, clear });
    expect(qCol.querySelector(".pkq-term-examples")?.textContent).toContain("Example term");
    expect(fire.getAttribute("aria-label")).toBe("检查当前配对");

    // Toggle cross-out mode and click option A
    const markBtn = [...qCol.querySelectorAll<HTMLButtonElement>(".pkq-terms button")].find(
      (b) => b.textContent === "划去候选",
    );
    markBtn?.click();
    optA.click();
    expect(optA.classList.contains("is-crossed")).toBe(true);
    expect(state.crossed.m1).toEqual(["A"]);

    // History drawer lists answered items in reverse order
    answered.t1 = { given: "A", key: "A", why: "Exact match" };
    api.history(qCol, items, answered, 2);
    const details = qCol.querySelector(".pkq-previous");
    expect(details?.textContent).toContain("Alpha");
    expect(details?.textContent).toContain("Exact match");

    state.stop(true);
  });
});

it("does not erase newer unsynced edits after remount and preserves choice zero", async () => {
  const local = makeMemoryStorage();
  const pendingSave = Promise.withResolvers<{ ok: boolean }>();
  const call = vi.fn().mockReturnValueOnce(pendingSave.promise).mockResolvedValue({ ok: false });
  const api = createPracticeSession({
    localStorage: () => local,
    getGame: () => ({ call, toast: vi.fn() }),
  });
  const pending = () => JSON.parse(local.getItem("pinkie-practice-pending:one") ?? "null");
  const first = api.session({ setId: "one", items: [] }, {});
  first.write({ itemId: "A" }, 0);
  first.write({ itemId: "B" }, "old");
  const request = first.flush();
  first.stop();
  await Promise.resolve();
  const second = api.session({ setId: "one", items: [], updatedAt: 1 }, {});
  expect(second.drafts.A).toBe(0);
  second.write({ itemId: "B" }, "new input");
  pendingSave.resolve({ ok: true });
  await request;
  expect(pending().drafts).toEqual({ A: 0, B: "new input" });
  second.write({ itemId: "B" }, "");
  await second.flush();
  expect(pending().drafts).toEqual({ A: 0 });
  expect(call).toHaveBeenCalledTimes(2);
  expect(call).toHaveBeenLastCalledWith(
    "practice.saveDraft",
    expect.objectContaining({ replace: true }),
    15000,
  );
  second.stop(true);
  expect(pending()).toBeNull();
});

it("ignores late restores and delegates keys, pause and cleanup to the active view", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const first = Promise.withResolvers<unknown>();
  const call = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue({ setId: "live", items: [{}] });
  const api = createPracticeSession({ getGame: () => ({ call, toast: vi.fn() }) });
  const events: string[] = [];
  const mount = () => {
    events.push("mounted");
    return {
      keydown: (event: KeyboardEvent) => events.push(event.key),
      pause: () => events.push("paused"),
      unmount: () => events.push("destroyed"),
    };
  };
  const state: { practiceSet?: unknown } = {};
  const late = api.resume(host, state, mount, vi.fn());
  late.unmount?.();
  first.resolve({ setId: "late", items: [{}] });
  await first.promise;
  expect(events).toEqual([]);
  const live = api.resume(host, state, mount, vi.fn());
  await vi.waitFor(() => expect(state.practiceSet).toMatchObject({ setId: "live" }));
  live.keydown?.(new KeyboardEvent("keydown", { key: "Enter" }));
  live.pause?.();
  live.unmount?.();
  expect(events).toEqual(["mounted", "Enter", "paused", "destroyed"]);
  host.remove();
});
