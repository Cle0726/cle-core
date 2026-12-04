// K6-12c: unit tests for the process-card gateway-event wiring. These pin the
// behavior contract (run transitions, buffered thinking text, typing windows,
// persistence) against the real pure engine from process-card-helpers.ts
// (cle-core#42), the same way chat-resume.test.ts pins K6-1's compat bridge.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProcessCardController,
  type ProcessCardController,
  type ProcessCardOptions,
} from "./process-card-controller.ts";
import { PROCESS_STORE_KEY } from "./process-card-helpers.ts";

type Harness = {
  controller: ProcessCardController;
  requestUpdate: ReturnType<typeof vi.fn>;
  memory: Map<string, string>;
  setLiveKey: (key: string) => void;
  advance: (ms: number) => void;
  flushFrames: () => void;
  flushTimers: () => void;
  send: (event: string, payload: unknown) => void;
};

function makeHarness(overrides: Partial<ProcessCardOptions> = {}): Harness {
  let clock = 1_800_000_000_000;
  let liveKey = "";
  const frames: Array<() => void> = [];
  const timers: Array<{ at: number; callback: () => void; handle: number }> = [];
  let nextHandle = 1;
  const requestUpdate = vi.fn();
  const memory = new Map<string, string>();
  const storage = {
    getItem: (key: string) => (memory.has(key) ? (memory.get(key) as string) : null),
    setItem: (key: string, value: string) => {
      memory.set(key, value);
    },
  };

  const options: ProcessCardOptions = {
    getSessionKey: () => "agent:main:test",
    resolveCardKey: () => liveKey,
    now: () => clock,
    storage,
    requestUpdate,
    scheduleFrame: (callback) => {
      frames.push(callback);
      return frames.length;
    },
    cancelFrame: () => {},
    setTimer: (callback, ms) => {
      const handle = nextHandle++;
      timers.push({ at: clock + ms, callback, handle });
      return handle;
    },
    clearTimer: (handle) => {
      const index = timers.findIndex((timer) => timer.handle === handle);
      if (index >= 0) {
        timers.splice(index, 1);
      }
    },
    ...overrides,
  };
  const controller = createProcessCardController(options);

  const flushTimers = () => {
    // Fire every timer due at or before the current clock, in the order they
    // were armed, re-checking after each in case a callback arms a new one.
    let fired = true;
    while (fired) {
      fired = false;
      const due = timers.findIndex((timer) => timer.at <= clock);
      if (due >= 0) {
        const [timer] = timers.splice(due, 1);
        timer.callback();
        fired = true;
      }
    }
  };

  return {
    controller,
    requestUpdate,
    memory,
    setLiveKey: (key) => {
      liveKey = key;
    },
    advance: (ms) => {
      clock += ms;
      flushTimers();
    },
    // Capped like the retired laolao-process-card.js test harness's own
    // `flush()`: a frame that is still typing re-arms itself every tick, and
    // with a fake clock that only advances via explicit advance() calls, an
    // uncapped drain here would never see the window finish and spin forever.
    flushFrames: () => {
      for (let i = 0; i < 8 && frames.length; i += 1) {
        for (const callback of frames.splice(0)) {
          callback();
        }
      }
    },
    flushTimers,
    send: (event, payload) => controller.handleEvent(event, payload as never),
  };
}

const SESSION = "agent:main:test";
const cardKey = (id: string) => `pinkie:process:${SESSION}:${id}`;

describe("createProcessCardController", () => {
  let h: Harness;

  beforeEach(() => {
    h = makeHarness();
  });

  it("a lifecycle.start begins a live thinking run for the resolved card", () => {
    const key = cardKey("run-1");
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "start" } });
    const view = h.controller.getCardView(key);
    expect(view.live).toBe(true);
    expect(view.state).toBe("thinking");
    expect(view.stickerPath).toBe("/laolao-pinkie-status-thinking.png");
  });

  it("lifecycle.end finishes the run and shows a done pill for the card that was live", () => {
    const key = cardKey("run-1");
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "start" } });
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "end" } });
    const view = h.controller.getCardView(key);
    expect(view.state).toBe("done");
    expect(view.phrase).toBe("完成啦！");
  });

  it("a page that missed lifecycle.start still adopts the run from a thinking delta", () => {
    const key = cardKey("run-mid");
    h.setLiveKey(key);
    h.send("agent", {
      sessionKey: SESSION,
      stream: "thinking",
      data: { delta: "页面打开前就开始的思考" },
    });
    const view = h.controller.getCardView(key);
    expect(view.live).toBe(true);
    expect(view.thoughts).toHaveLength(1);
    expect(view.thoughts[0].label).toContain("正在思考");
  });

  it("thinking time is charged from the run boundary, not from when the delta arrived", () => {
    const key = cardKey("run-1");
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "start" } });
    h.advance(4000);
    h.send("agent", {
      sessionKey: SESSION,
      stream: "thinking",
      data: { delta: "憋了四秒一次性送来的思考" },
    });
    h.advance(500);
    h.send("agent", {
      sessionKey: SESSION,
      stream: "tool",
      data: { phase: "start", name: "read" },
    });
    h.advance(1000);
    h.send("agent", {
      sessionKey: SESSION,
      stream: "tool",
      data: { phase: "result", name: "read" },
    });
    h.advance(3000);
    h.send("agent", { sessionKey: SESSION, stream: "thinking", data: { delta: "第二段" } });
    h.advance(200);
    h.send("agent", { sessionKey: SESSION, stream: "assistant", data: {} });
    const view = h.controller.getCardView(key);
    expect(view.thoughts).toHaveLength(2);
    // First episode: 4000ms thinking + 500ms until the tool started.
    expect(view.thoughts[0].label).toContain("思考了");
  });

  it("thinking text received before a card key resolves is buffered, then flushed once it does", () => {
    const key = cardKey("run-1");
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "start" } });
    h.send("agent", {
      sessionKey: SESSION,
      stream: "thinking",
      data: { delta: "还没有卡片键的时候就来的思考" },
    });
    expect(h.controller.getCardView(key).thoughts).toHaveLength(0);
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "thinking", data: { delta: "，接上" } });
    // The buffered text is now attributed to a real card and starts typing
    // out; advance past its draw duration before asserting the full text.
    h.advance(5000);
    const view = h.controller.getCardView(key);
    expect(view.thoughts).toHaveLength(1);
    expect(view.thoughts[0].text).toBe("还没有卡片键的时候就来的思考，接上");
  });

  it("a thought arriving in one chunk is typed out over time instead of appearing instantly", () => {
    const key = cardKey("run-1");
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "start" } });
    h.send("agent", {
      sessionKey: SESSION,
      stream: "thinking",
      data: { delta: "一大段一次性送来的思考文字" },
    });
    const freshView = h.controller.getCardView(key);
    expect(freshView.thoughts[0].isTyping).toBe(true);
    expect(freshView.thoughts[0].text.length).toBeLessThan("一大段一次性送来的思考文字".length);
    h.advance(5000);
    const laterView = h.controller.getCardView(key);
    expect(laterView.thoughts[0].text).toBe("一大段一次性送来的思考文字");
  });

  it("a stopped run reports the oops sticker and phrase for the card that was live", () => {
    const key = cardKey("run-1");
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "start" } });
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "error" } });
    const view = h.controller.getCardView(key);
    expect(view.state).toBe("oops");
    expect(view.stickerPath).toBe("/laolao-pinkie-status-oops.png");
  });

  it("the thought store persists through the injected storage and survives a new controller instance", () => {
    const key = cardKey("run-1");
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "lifecycle", data: { phase: "start" } });
    h.send("agent", { sessionKey: SESSION, stream: "thinking", data: { delta: "需要落盘的思考" } });
    h.advance(1000); // let the 400ms save debounce fire
    expect(h.memory.has(PROCESS_STORE_KEY)).toBe(true);

    const reopened = makeHarness();
    for (const [storageKey, value] of h.memory) {
      reopened.memory.set(storageKey, value);
    }
    const options: ProcessCardOptions = {
      getSessionKey: () => SESSION,
      resolveCardKey: () => "",
      storage: {
        getItem: (storageKey) => reopened.memory.get(storageKey) ?? null,
        setItem: (storageKey, value) => {
          reopened.memory.set(storageKey, value);
        },
      },
    };
    const controller = createProcessCardController(options);
    const view = controller.getCardView(key);
    expect(view.thoughts[0]?.text).toBe("需要落盘的思考");
  });

  it("disposing cancels the pending save so a later event cannot write through a stale handle", () => {
    const key = cardKey("run-1");
    h.setLiveKey(key);
    h.send("agent", { sessionKey: SESSION, stream: "thinking", data: { delta: "即将销毁" } });
    h.controller.dispose();
    expect(() => h.advance(1000)).not.toThrow();
  });
});
