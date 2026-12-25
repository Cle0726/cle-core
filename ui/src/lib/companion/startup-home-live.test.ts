import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createStartupHomeController,
  type StartupHomeController,
} from "./startup-home-controller.ts";
import { STARTUP_HOME_LINES, type StartupHomeMode } from "./startup-home-data.ts";

const LIVE_KEY = "laolao:startup-home-live";
const OBSOLETE_FESTIVAL_KEY = "laolao:startup-home-festival";
const date = new Date(2026, 11, 24, 19, 0);
const controllers: StartupHomeController[] = [];
const fallback = STARTUP_HOME_LINES.project.evening[0];

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const line = () => document.querySelector(".laolao-startup-home__greeting")?.textContent;
const tick = async (ms = 32) => await vi.advanceTimersByTimeAsync(ms);

function fixture(stored?: string, mode: StartupHomeMode = "project") {
  document.body.innerHTML = '<main class="chat-main"></main>';
  document.documentElement.setAttribute("data-laolao-mode", mode);
  // Current Product no longer uses stored, canned festival greetings.
  const values = new Map<string, string>([
    [
      OBSOLETE_FESTIVAL_KEY,
      JSON.stringify({ day: "2026-12-24", name: "不应显示的节日", greeted: false }),
    ],
    ...(stored === undefined ? [] : [[LIVE_KEY, stored]]),
  ]);
  const recent = deferred();
  const written = deferred();
  let selectedDate = date;
  const gwRequest = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === "sessions.list") {
      if (params?.agentId === "project") {
        return recent.promise;
      }
      return { sessions: [] };
    }
    if (method === "pinkie.home.lines") {
      return written.promise;
    }
    if (method === "pinkie.metre.today") {
      return { festivals: [{ kind: "big", name: "不应显示的节日" }] };
    }
    throw new Error(`Unexpected request ${method}`);
  });
  const controller = createStartupHomeController({
    sessionStorage: null,
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    },
    getHref: () => "http://localhost/chat?session=agent:project:main",
    getNavigationType: () => "navigate",
    clock: () => selectedDate,
    random: () => 0,
    gwRequest,
  });
  controllers.push(controller);
  controller.start();
  const resolveRecent = async () => {
    recent.resolve({
      sessions: [
        {
          key: "agent:project:old",
          label: "昨日",
          updatedAt: new Date(2026, 11, 23, 20).getTime(),
        },
        { key: "agent:project:latest", label: "写周报", updatedAt: date.getTime() },
        {
          key: "agent:project:archived",
          label: "Archived",
          updatedAt: date.getTime(),
          archived: true,
        },
        { key: "agent:project:subagent:ignored", label: "Subagent", updatedAt: date.getTime() },
        { key: "agent:chat:wrong", label: "Other", updatedAt: date.getTime() },
      ],
    });
    await tick();
  };
  return {
    controller,
    values,
    gwRequest,
    written,
    resolveRecent,
    changeDate(next: Date) {
      selectedDate = next;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.destroy());
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  vi.useRealTimers();
});

describe("native startup home written phrases", () => {
  it("waits in place after a previously written line, sends ordered recent titles only, and deduplicates the reply", async () => {
    const h = fixture("旧句");
    expect(line()).toBe("\u00a0");
    expect(h.gwRequest.mock.calls.map((x) => x[0])).toEqual(["sessions.list"]);
    await h.resolveRecent();
    expect(h.gwRequest).toHaveBeenCalledWith(
      "pinkie.home.lines",
      {
        mode: "project",
        date: "2026-12-24",
        hour: 19,
        recent: [
          { title: "写周报", when: "今天" },
          { title: "昨日", when: "昨天" },
        ],
      },
      30_000,
    );
    expect(line()).toBe("\u00a0");
    h.written.resolve({ lines: [null, 17, "", "旧句", "周报那页还开着"] });
    await tick();
    expect(line()).toBe("周报那页还开着");
    expect(h.values.get(LIVE_KEY)).toBe("周报那页还开着");
    h.controller.refreshRecent();
    await tick();
    h.controller.mount();
    expect(h.gwRequest.mock.calls.filter((x) => x[0] === "pinkie.home.lines")).toHaveLength(1);
    expect(h.gwRequest).not.toHaveBeenCalledWith("pinkie.metre.today", expect.anything());
  });

  it("renders an ordinary line immediately for a fresh profile and uses late text only at the next opening", async () => {
    const h = fixture();
    expect(line()).toBe(fallback);
    const heading = document.querySelector("h2");
    await h.resolveRecent();
    h.written.resolve({ lines: ["<b>原样文本</b>"] });
    await tick();
    h.controller.mount();
    expect(line()).toBe(fallback);
    expect(document.querySelector("h2")).toBe(heading);
    expect(h.values.get(LIVE_KEY)).toBe("<b>原样文本</b>");
    h.controller.leave();
    h.controller.enter();
    expect(line()).toBe("<b>原样文本</b>");
    expect(document.querySelector(".laolao-startup-home h2 b")).toBeNull();
  });

  it("releases the reserved line after six seconds and never swaps an expired response into the open home", async () => {
    const h = fixture("旧句");
    await h.resolveRecent();
    await tick(5967);
    expect(line()).toBe("\u00a0");
    await tick(32);
    expect(line()).toBe(fallback);
    h.written.resolve({ lines: ["太迟的一句"] });
    await tick();
    h.controller.mount();
    expect(line()).toBe(fallback);
    expect(h.values.get(LIVE_KEY)).toBe("太迟的一句");
    h.controller.leave();
    h.controller.enter();
    expect(line()).toBe("太迟的一句");
  });

  it("clears remembered success on empty replies, but can show the only repeated line and handles rejected requests", async () => {
    const none = fixture("旧句");
    await none.resolveRecent();
    none.written.resolve({ lines: [] });
    await tick();
    expect(line()).toBe(fallback);
    expect(none.values.has(LIVE_KEY)).toBe(false);
    none.controller.destroy();

    const same = fixture("旧句");
    await same.resolveRecent();
    same.written.resolve({ lines: ["旧句"] });
    await tick();
    expect(line()).toBe("旧句");
    same.controller.destroy();

    const failed = fixture("旧句");
    await failed.resolveRecent();
    failed.written.reject(new Error("offline"));
    await tick();
    expect(line()).toBe(fallback);
    expect(failed.values.get(LIVE_KEY)).toBe("旧句");
  });

  it("does not wait or ask for Metre, while new day/mode/bucket keys are independent", async () => {
    const h = fixture("旧句", "metre");
    expect(line()).toBe(STARTUP_HOME_LINES.chat.evening[0]);
    await tick();
    expect(h.gwRequest.mock.calls.map((x) => x[0])).toEqual(["sessions.list"]);
    document.documentElement.setAttribute("data-laolao-mode", "project");
    h.controller.mount();
    await h.resolveRecent();
    expect(h.gwRequest.mock.calls.filter((x) => x[0] === "pinkie.home.lines")).toHaveLength(1);
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    h.controller.mount();
    await tick();
    expect(h.gwRequest.mock.calls.filter((x) => x[0] === "pinkie.home.lines")).toHaveLength(2);
    h.changeDate(new Date(2026, 11, 24, 23));
    h.controller.mount();
    expect(h.gwRequest.mock.calls.findLast((x) => x[0] === "pinkie.home.lines")?.[1]).toMatchObject(
      { mode: "chat", hour: 23 },
    );
    h.changeDate(new Date(2026, 11, 25, 23));
    h.controller.mount();
    expect(h.gwRequest.mock.calls.findLast((x) => x[0] === "pinkie.home.lines")?.[1]).toMatchObject(
      { mode: "chat", hour: 23, date: "2026-12-25" },
    );
  });

  it("does not leave live timers or allow disposed replies to write storage", async () => {
    const h = fixture("旧句");
    await h.resolveRecent();
    h.controller.destroy();
    expect(vi.getTimerCount()).toBe(0);
    h.written.resolve({ lines: ["销毁后的句子"] });
    await tick(7000);
    expect(line()).toBeUndefined();
    expect(h.values.get(LIVE_KEY)).toBe("旧句");
  });
});
