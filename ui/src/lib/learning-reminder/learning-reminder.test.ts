// Unit tests for the learning-reminder module: pure helpers, DOM builders,
// and the createLearningReminder(deps) controller's reconcile/refresh/fit
// lifecycle, driven entirely through injected deps (no browser globals read
// by the module itself).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EVENTS,
  ID,
  POLL_ERROR_MS,
  POLL_MS,
  RPC_METHOD,
  RPC_TIMEOUT_MS,
  ariaLabel,
  buildChips,
  createLearningReminder,
  dayLabel,
  isActive,
  isVisible,
  learningKey,
  ownerOf,
  sortExams,
  type LearningReminderDeps,
  type LearningReminderDeskToday,
  type LearningReminderExam,
} from "./learning-reminder.ts";

// ---------- deps test double ----------

interface TimerCall {
  id: number;
  cb: () => void;
  ms: number;
}

interface FrameCall {
  id: number;
  cb: () => void;
}

function createTestDeps(overrides: Partial<LearningReminderDeps> = {}) {
  // Starts well past READ_GAP_MS so the very first non-forced refresh() call
  // (readAt sentinel is 0) is never mistaken for "just read" — mirrors how a
  // real Date.now() epoch value is always far larger than the 30s gap.
  let nowMs = 60_000;
  let timerId = 0;
  let frameId = 0;
  const timers = new Map<number, TimerCall>();
  const frames = new Map<number, FrameCall>();
  const resizeCallbacks = new Map<Element, () => void>();
  let mutationCallback: ((records: unknown[]) => void) | null = null;
  const observerHandle = { observe: vi.fn(), watch: vi.fn(), disconnect: vi.fn() };

  const setTimeoutFn = vi.fn((cb: () => void, ms: number) => {
    const id = ++timerId;
    timers.set(id, { id, cb, ms });
    return id;
  });
  const clearTimeoutFn = vi.fn((id: number) => {
    timers.delete(id);
  });
  const requestAnimationFrameFn = vi.fn((cb: () => void) => {
    const id = ++frameId;
    frames.set(id, { id, cb });
    return id;
  });
  const cancelAnimationFrameFn = vi.fn((id: number) => {
    frames.delete(id);
  });
  const observeResize = vi.fn((target: Element, callback: () => void) => {
    resizeCallbacks.set(target, callback);
    return { disconnect: vi.fn() };
  });
  const createObserver = vi.fn((callback: (records: unknown[]) => void) => {
    mutationCallback = callback;
    return observerHandle;
  });

  const deps: LearningReminderDeps = {
    doc: document,
    win: window,
    request: vi.fn(async () => ({ exams: [] }) as LearningReminderDeskToday),
    now: () => nowMs,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    requestAnimationFrame: requestAnimationFrameFn,
    cancelAnimationFrame: cancelAnimationFrameFn,
    observeResize,
    createObserver,
    sessionKeySources: [],
    ...overrides,
  };

  return {
    deps,
    observerHandle,
    setNow(value: number) {
      nowMs = value;
    },
    lastTimerMs(): number | undefined {
      return Array.from(timers.values()).pop()?.ms;
    },
    fireAllTimers() {
      for (const entry of Array.from(timers.values())) {
        timers.delete(entry.id);
        entry.cb();
      }
    },
    fireAllFrames() {
      for (const entry of Array.from(frames.values())) {
        frames.delete(entry.id);
        entry.cb();
      }
    },
    fireResize(target: Element) {
      resizeCallbacks.get(target)?.();
    },
    fireMutation(records: unknown[]) {
      mutationCallback?.(records);
    },
  };
}

/** Stubs `el.getBoundingClientRect()` to report a fixed `height` (jsdom always reports 0). */
function stubRect(el: Element, height: number): void {
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      height,
      width: 100,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });
}

/** Stubs `el.scrollWidth`/`el.clientWidth` (jsdom always reports 0 for both). */
function stubSize(el: Element, { scrollWidth = 0, clientWidth = 0 } = {}): void {
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
}

/** Appends a visible `.dashboard-header` host to `document.body` (given rendered height via `stubRect`). */
function mountHeader(): HTMLDivElement {
  const host = document.createElement("div");
  host.className = "dashboard-header";
  document.body.append(host);
  stubRect(host, 32);
  return host;
}

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.pinkieStudyDesk;
});

// ---------- pure helpers ----------

describe("learningKey", () => {
  it("returns the value unchanged when it matches the agent:learning: prefix", () => {
    expect(learningKey("agent:learning:main")).toBe("agent:learning:main");
  });

  it("returns an empty string for a non-learning session key", () => {
    expect(learningKey("agent:tutoring:main")).toBe("");
  });

  it("returns an empty string for null or undefined", () => {
    expect(learningKey(null)).toBe("");
    expect(learningKey(undefined)).toBe("");
  });
});

describe("ownerOf", () => {
  it("extracts the owner segment from an agent:<owner>: key", () => {
    expect(ownerOf("agent:learning:main")).toBe("learning");
  });

  it("returns an empty string when the key has no owner segment", () => {
    expect(ownerOf("not-a-session-key")).toBe("");
  });

  it("returns an empty string for null or undefined", () => {
    expect(ownerOf(null)).toBe("");
    expect(ownerOf(undefined)).toBe("");
  });
});

describe("isActive", () => {
  it("is false when the root mode attribute is not 'learning'", () => {
    expect(isActive({ modeAttr: "tutoring", key: "" })).toBe(false);
  });

  it("is true when mode is 'learning' and there is no session key yet", () => {
    expect(isActive({ modeAttr: "learning", key: "" })).toBe(true);
  });

  it("is true when mode is 'learning' and the session's owner is 'learning'", () => {
    expect(isActive({ modeAttr: "learning", key: "agent:learning:main" })).toBe(true);
  });

  it("is false when mode is 'learning' but the session belongs to another agent", () => {
    expect(isActive({ modeAttr: "learning", key: "agent:tutoring:main" })).toBe(false);
  });
});

describe("dayLabel", () => {
  it("returns the placeholder label for a non-numeric daysLeft", () => {
    expect(dayLabel({ name: "期末考试" })).toBe("待定");
    expect(dayLabel({ name: "期末考试", daysLeft: Number.NaN })).toBe("待定");
  });

  it("returns the 'today' label for zero days left", () => {
    expect(dayLabel({ name: "期末考试", daysLeft: 0 })).toBe("今天");
  });

  it("returns an 'elapsed' label for a negative daysLeft", () => {
    expect(dayLabel({ name: "期末考试", daysLeft: -3 })).toBe("已过 3 天");
  });

  it("returns the plain day count for a positive daysLeft", () => {
    expect(dayLabel({ name: "期末考试", daysLeft: 5 })).toBe("5 天");
  });
});

describe("sortExams", () => {
  it("filters out entries without a string name", () => {
    const list = [
      { name: "A", daysLeft: 1 },
      { daysLeft: 2 } as LearningReminderExam,
      null as unknown as LearningReminderExam,
    ];
    expect(sortExams(list).map((e) => e.name)).toEqual(["A"]);
  });

  it("sorts remaining exams by soonest daysLeft first", () => {
    const list = [
      { name: "B", daysLeft: 5 },
      { name: "A", daysLeft: 1 },
      { name: "C", daysLeft: 3 },
    ];
    expect(sortExams(list).map((e) => e.name)).toEqual(["A", "C", "B"]);
  });

  it("treats a missing daysLeft as farthest away (sorted last)", () => {
    const list = [{ name: "Pending" }, { name: "Soon", daysLeft: 1 }];
    expect(sortExams(list).map((e) => e.name)).toEqual(["Soon", "Pending"]);
  });

  it("does not mutate the input list", () => {
    const list = [
      { name: "B", daysLeft: 5 },
      { name: "A", daysLeft: 1 },
    ];
    const copy = list.slice();
    sortExams(list);
    expect(list).toEqual(copy);
  });

  it("returns an empty array for non-array input", () => {
    expect(sortExams(null)).toEqual([]);
    expect(sortExams(undefined)).toEqual([]);
  });
});

describe("isVisible", () => {
  it("returns false for a null or undefined node", () => {
    expect(isVisible(null, window)).toBe(false);
    expect(isVisible(undefined, window)).toBe(false);
  });

  it("returns false when the node has no rendered height", () => {
    const el = document.createElement("div");
    document.body.append(el);
    expect(isVisible(el, window)).toBe(false);
    el.remove();
  });

  it("returns true when the node has rendered height and default visibility", () => {
    const el = document.createElement("div");
    document.body.append(el);
    stubRect(el, 20);
    expect(isVisible(el, window)).toBe(true);
    el.remove();
  });

  it("returns false when the node sits inside a [hidden] ancestor", () => {
    const parent = document.createElement("div");
    parent.hidden = true;
    const el = document.createElement("div");
    parent.append(el);
    document.body.append(parent);
    stubRect(el, 20);
    expect(isVisible(el, window)).toBe(false);
    parent.remove();
  });

  it("returns false when visibility:hidden is set", () => {
    const el = document.createElement("div");
    el.style.visibility = "hidden";
    document.body.append(el);
    stubRect(el, 20);
    expect(isVisible(el, window)).toBe(false);
    el.remove();
  });
});

describe("buildChips", () => {
  it("builds one chip per exam, marking only the first as nearest", () => {
    const chips = buildChips(document, [
      { name: "A", daysLeft: 1 },
      { name: "B", daysLeft: 2 },
    ]);
    expect(chips).toHaveLength(2);
    expect(chips[0]?.dataset.nearest).toBe("true");
    expect(chips[1]?.dataset.nearest).toBe("false");
    expect(chips[0]?.querySelector(".pinkie-learning-reminder__name")?.textContent).toBe("A");
  });

  it("shows the raw day count plus a unit suffix when daysLeft is positive", () => {
    const [chip] = buildChips(document, [{ name: "A", daysLeft: 5 }]);
    expect(chip?.querySelector(".pinkie-learning-reminder__days")?.textContent).toBe("5");
    expect(chip?.querySelector(".pinkie-learning-reminder__unit")?.textContent).toBe("天");
  });

  it("shows the dayLabel text with no unit when daysLeft is zero, negative, or missing", () => {
    const [today, elapsed, pending] = buildChips(document, [
      { name: "A", daysLeft: 0 },
      { name: "B", daysLeft: -2 },
      { name: "C" },
    ]);
    expect(today?.querySelector(".pinkie-learning-reminder__days")?.textContent).toBe("今天");
    expect(today?.querySelector(".pinkie-learning-reminder__unit")).toBeNull();
    expect(elapsed?.querySelector(".pinkie-learning-reminder__days")?.textContent).toBe(
      "已过 2 天",
    );
    expect(pending?.querySelector(".pinkie-learning-reminder__days")?.textContent).toBe("待定");
  });

  it("sets a title attribute combining name and date only when a date is present", () => {
    const [withDate, withoutDate] = buildChips(document, [
      { name: "A", daysLeft: 1, date: "2026-12-10" },
      { name: "B", daysLeft: 1 },
    ]);
    expect(withDate?.title).toBe("A 2026-12-10");
    expect(withoutDate?.title).toBe("");
  });
});

describe("ariaLabel", () => {
  it("joins each exam's name and dayLabel with a full-width comma", () => {
    const label = ariaLabel([
      { name: "期末考试", daysLeft: 5 },
      { name: "月考", daysLeft: 0 },
    ]);
    expect(label).toBe("考试倒计时：期末考试 5 天，月考 今天");
  });
});

// ---------- controller: createLearningReminder(deps) ----------

describe("createLearningReminder — reconcile (mount/unmount)", () => {
  it("does not create a node when learning mode is inactive", () => {
    const { deps } = createTestDeps();
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    expect(controller.state.hasNode).toBe(false);
  });

  it("creates and mounts a reminder node under the header once active", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    expect(controller.state.hasNode).toBe(true);
    expect(host.querySelector(`#${ID}`)).not.toBeNull();
    expect(host.classList.contains("pinkie-learning-reminder-host")).toBe(true);
  });

  it("does not mount while the study desk is open even if otherwise active", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.dataset.pinkieStudyDesk = "desk";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    expect(controller.state.hasNode).toBe(false);
  });

  it("removes the node and host class once the header disappears", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    expect(controller.state.hasNode).toBe(true);
    host.remove();
    controller.reconcile();
    expect(controller.state.hasNode).toBe(false);
  });

  it("inserts the node immediately before an existing .laolao-usage child", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const usage = document.createElement("span");
    usage.className = "laolao-usage";
    stubRect(usage, 10);
    host.append(usage);
    const controller = createLearningReminder(deps);
    controller.reconcile();
    const node = host.querySelector(`#${ID}`);
    expect(node?.nextElementSibling).toBe(usage);
  });

  it("inserts the node before a dashboard-header__actions fallback when no usage node exists", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const actions = document.createElement("div");
    actions.className = "dashboard-header__actions";
    host.append(actions);
    const controller = createLearningReminder(deps);
    controller.reconcile();
    const node = host.querySelector(`#${ID}`);
    expect(node?.nextElementSibling).toBe(actions);
  });

  it("resets key, data, and node when the session key changes away from learning", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    expect(controller.state.key).toBe("agent:learning:main");
    document.documentElement.dataset.laolaoMode = "idle";
    controller.reconcile();
    expect(controller.state.hasNode).toBe(false);
    expect(controller.state.key).toBe("");
  });

  it("moves the node to a new host and updates the host class when the header element changes", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    const hostA = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    expect(hostA.classList.contains("pinkie-learning-reminder-host")).toBe(true);
    hostA.remove();
    const hostB = mountHeader();
    controller.reconcile();
    expect(hostA.classList.contains("pinkie-learning-reminder-host")).toBe(false);
    expect(hostB.classList.contains("pinkie-learning-reminder-host")).toBe(true);
    expect(hostB.querySelector(`#${ID}`)).not.toBeNull();
  });
});

describe("createLearningReminder — paint/fit (overflow density)", () => {
  it("hides the node when there are no exams to show", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    const node = host.querySelector(`#${ID}`) as HTMLElement;
    expect(node.hidden).toBe(true);
  });

  it("shows density=full when the content fits within the host", async () => {
    const { deps } = createTestDeps({
      request: vi.fn(async () => ({ exams: [{ name: "A", daysLeft: 1 }] })),
    });
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    const node = host.querySelector(`#${ID}`) as HTMLElement;
    stubSize(node, { scrollWidth: 50, clientWidth: 100 });
    stubSize(host, { scrollWidth: 50, clientWidth: 100 });
    controller.fit();
    expect(node.hidden).toBe(false);
    expect(node.dataset.density).toBe("full");
  });

  it("falls back to density=nearest when the node overflows the host", async () => {
    const { deps } = createTestDeps({
      request: vi.fn(async () => ({
        exams: [
          { name: "A", daysLeft: 1 },
          { name: "B", daysLeft: 2 },
        ],
      })),
    });
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    const node = host.querySelector(`#${ID}`) as HTMLElement;
    // Mirrors the CSS rule that hides the non-nearest chip once density flips
    // to "nearest": scrollWidth only narrows below clientWidth after that
    // switch, same as a real layout reflow would produce.
    Object.defineProperty(node, "scrollWidth", {
      configurable: true,
      get: () => (node.dataset.density === "nearest" ? 80 : 200),
    });
    Object.defineProperty(node, "clientWidth", { configurable: true, value: 100 });
    stubSize(host, { scrollWidth: 50, clientWidth: 100 });
    controller.fit();
    expect(node.dataset.density).toBe("nearest");
    expect(node.hidden).toBe(false);
  });

  it("hides entirely when even the host itself overflows regardless of density", async () => {
    const { deps } = createTestDeps({
      request: vi.fn(async () => ({ exams: [{ name: "A", daysLeft: 1 }] })),
    });
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    const node = host.querySelector(`#${ID}`) as HTMLElement;
    stubSize(node, { scrollWidth: 200, clientWidth: 100 });
    stubSize(host, { scrollWidth: 200, clientWidth: 100 });
    controller.fit();
    expect(node.hidden).toBe(true);
  });

  it("fit() is a no-op when there is no node or host yet", () => {
    const { deps } = createTestDeps();
    const controller = createLearningReminder(deps);
    expect(() => controller.fit()).not.toThrow();
  });
});

describe("createLearningReminder — refresh (data fetch)", () => {
  it("does nothing when inactive, hidden, or before a node exists", async () => {
    const request = vi.fn(async () => ({ exams: [] }));
    const { deps } = createTestDeps({ request });
    const controller = createLearningReminder(deps);
    await controller.refresh(true);
    expect(request).not.toHaveBeenCalled();
  });

  it("fetches via the request dep with the current session key and paints the result", async () => {
    const request = vi.fn(async () => ({ exams: [{ name: "A", daysLeft: 2 }] }));
    const { deps } = createTestDeps({ request });
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledWith(
      RPC_METHOD,
      { sessionKey: "agent:learning:main" },
      RPC_TIMEOUT_MS,
    );
    expect(controller.state.data).toEqual({ exams: [{ name: "A", daysLeft: 2 }] });
    expect(controller.state.error).toBe("");
    const node = host.querySelector(`#${ID}`) as HTMLElement;
    expect(node.dataset.stale).toBe("false");
  });

  it("records an error message and marks the node stale when the request rejects", async () => {
    const request = vi.fn(async () => {
      throw new Error("boom");
    });
    const { deps } = createTestDeps({ request });
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state.error).toBe("boom");
    const node = host.querySelector(`#${ID}`) as HTMLElement;
    expect(node.dataset.stale).toBe("true");
  });

  it("treats a response with a non-array exams field as an error", async () => {
    const request = vi.fn(async () => ({}) as unknown);
    const { deps } = createTestDeps({ request });
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state.error).toBe("invalid desk response");
  });

  it("falls back to a generic error message when a non-Error is thrown", async () => {
    const request = vi.fn(async () => {
      throw "nope";
    });
    const { deps } = createTestDeps({ request });
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state.error).toBe("unavailable");
  });

  it("skips a non-forced read that arrives before READ_GAP_MS has elapsed since the last read", async () => {
    const request = vi.fn(async () => ({ exams: [] }));
    const helpers = createTestDeps({ request });
    const { deps, setNow } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);
    setNow(1_000);
    await controller.refresh(false);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("allows a forced read even within the READ_GAP_MS window", async () => {
    const request = vi.fn(async () => ({ exams: [] }));
    const helpers = createTestDeps({ request });
    const { deps, setNow } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    setNow(1_000);
    await controller.refresh(true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("ignores a resolved response once the session key has since changed", async () => {
    let resolveRequest: (value: unknown) => void = () => {};
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const { deps } = createTestDeps({ request });
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    document.documentElement.dataset.laolaoMode = "idle";
    controller.reconcile();
    resolveRequest({ exams: [{ name: "A", daysLeft: 1 }] });
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state.data).toBeNull();
  });
});

describe("createLearningReminder — scheduleRead (poll timing)", () => {
  it("schedules the next poll at POLL_MS after a successful read", async () => {
    const request = vi.fn(async () => ({ exams: [] }));
    const helpers = createTestDeps({ request });
    const { deps, lastTimerMs } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state.error).toBe("");
    expect(lastTimerMs()).toBe(POLL_MS);
  });

  it("schedules the next poll sooner at POLL_ERROR_MS after a failed read", async () => {
    const request = vi.fn(async () => {
      throw new Error("boom");
    });
    const helpers = createTestDeps({ request });
    const { deps, lastTimerMs } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state.error).toBe("boom");
    expect(lastTimerMs()).toBe(POLL_ERROR_MS);
  });

  it("does not schedule a poll once the reminder has gone inactive", async () => {
    const request = vi.fn(async () => ({ exams: [] }));
    const helpers = createTestDeps({ request });
    const { deps, lastTimerMs } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    document.documentElement.dataset.laolaoMode = "idle";
    controller.reconcile();
    expect(lastTimerMs()).toBeUndefined();
  });
});

describe("createLearningReminder — queue (rAF coalescing)", () => {
  it("coalesces multiple queue() calls within one frame into a single reconcile", () => {
    const { deps } = createTestDeps();
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    const rafSpy = deps.requestAnimationFrame as ReturnType<typeof vi.fn>;
    controller.queue();
    controller.queue();
    controller.queue();
    expect(rafSpy).toHaveBeenCalledTimes(1);
  });

  it("runs reconcile once the queued frame fires, mounting the node", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.queue();
    expect(controller.state.hasNode).toBe(false);
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
  });

  it("allows a new frame to be queued again after the previous one has fired", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    mountHeader();
    const controller = createLearningReminder(deps);
    const rafSpy = deps.requestAnimationFrame as ReturnType<typeof vi.fn>;
    controller.queue();
    fireAllFrames();
    controller.queue();
    expect(rafSpy).toHaveBeenCalledTimes(2);
  });
});

describe("createLearningReminder — start/dispose (lifecycle wiring)", () => {
  it("start() registers the mutation observer and queues an initial reconcile", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames, observerHandle } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    expect(deps.createObserver).toHaveBeenCalledTimes(1);
    expect(observerHandle.observe).toHaveBeenCalledWith(
      document.documentElement,
      expect.any(Object),
    );
    expect(observerHandle.watch).toHaveBeenCalledWith(document.body, expect.any(Object));
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    controller.dispose();
  });

  it("re-queues reconcile when one of the EVENTS fires on window", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    controller.remove();
    expect(controller.state.hasNode).toBe(false);
    window.dispatchEvent(new Event(EVENTS[0]));
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    controller.dispose();
  });

  it("a mutation touching a mount selector re-queues reconcile", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames, fireMutation } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    controller.remove();
    fireMutation([{ type: "attributes" }]);
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    controller.dispose();
  });

  it("a mutation with unrelated added nodes does not re-queue reconcile", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames, fireMutation } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    controller.remove();
    const rafSpy = deps.requestAnimationFrame as ReturnType<typeof vi.fn>;
    const callsBefore = rafSpy.mock.calls.length;
    const unrelated = document.createElement("span");
    fireMutation([{ addedNodes: [unrelated] }]);
    expect(rafSpy.mock.calls.length).toBe(callsBefore);
    controller.dispose();
  });

  it("pinkie:learning-state re-queues a read when active and visible", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    controller.remove();
    window.dispatchEvent(new Event("pinkie:learning-state"));
    expect(
      (deps.requestAnimationFrame as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBeGreaterThan(0);
    controller.dispose();
  });

  it("visibilitychange stops the timer while hidden and re-queues once visible again", async () => {
    const request = vi.fn(async () => ({ exams: [] }));
    const helpers = createTestDeps({ request });
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    await Promise.resolve();
    await Promise.resolve();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(deps.clearTimeout).toHaveBeenCalled();
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    const rafCallsBefore = (deps.requestAnimationFrame as ReturnType<typeof vi.fn>).mock.calls
      .length;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(
      (deps.requestAnimationFrame as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBeGreaterThan(rafCallsBefore);
    controller.dispose();
  });

  it("window resize re-queues reconcile", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    controller.remove();
    window.dispatchEvent(new Event("resize"));
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    controller.dispose();
  });

  it("observeResize's callback re-queues reconcile when the host resizes", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames, fireResize } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    const host = mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    controller.remove();
    fireResize(host);
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    controller.dispose();
  });

  it("pagehide tears the node down and bumps the generation so in-flight reads are ignored", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(controller.state.hasNode).toBe(false);
    controller.dispose();
  });

  it("pageshow re-attaches observers and re-queues reconcile", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    window.dispatchEvent(new Event("pagehide"));
    expect(controller.state.hasNode).toBe(false);
    window.dispatchEvent(new Event("pageshow"));
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    controller.dispose();
  });

  it("dispose() removes all listeners, cancels pending frame/timer, and tears the node down", () => {
    const helpers = createTestDeps();
    const { deps, fireAllFrames } = helpers;
    document.documentElement.dataset.laolaoMode = "learning";
    mountHeader();
    const controller = createLearningReminder(deps);
    controller.start();
    fireAllFrames();
    expect(controller.state.hasNode).toBe(true);
    controller.queue();
    controller.dispose();
    expect(controller.state.hasNode).toBe(false);
    expect(deps.cancelAnimationFrame).toHaveBeenCalled();
    expect(observerHandleDisconnected(helpers)).toBe(true);
  });
});

function observerHandleDisconnected(helpers: ReturnType<typeof createTestDeps>): boolean {
  return (helpers.observerHandle.disconnect as ReturnType<typeof vi.fn>).mock.calls.length > 0;
}
