/* @vitest-environment jsdom */

// K6 learning-reminder boot: Pinkie.learning.reminder publishing, the injection's
// session-key / gateway sources, shared domWatch wiring and yielding to the legacy injection.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { installLearningReminder, type LearningReminderBridge } from "./learning-reminder-boot.ts";

const SESSION = "agent:learning:main";
const SIDEBAR_KEY = "__laolaoSidebar";
const LEGACY_KEY = "__pinkieLearningReminder";
const EXAMS = {
  exams: [
    { name: "专升本", daysLeft: 120, date: "2027-04-04" },
    { name: "英语 B 级", daysLeft: 30, date: "2027-01-04" },
  ],
};

const installed: LearningReminderBridge[] = [];

beforeEach(() => {
  // jsdom has no layout: give every element a visible box so the header counts as shown.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 800,
    bottom: 24,
    width: 800,
    height: 24,
    toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => {
  for (const bridge of installed.splice(0)) {
    bridge.dispose();
  }
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pinkie-study-desk");
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  vi.restoreAllMocks();
});

function makeTarget(extra: Record<string, unknown> = {}, session: string | null = SESSION) {
  const query = session ? `?session=${encodeURIComponent(session)}` : "";
  return {
    document,
    location: { href: `http://127.0.0.1/chat${query}` },
    Pinkie: { domWatch: DOM_WATCH_API },
    ...extra,
  } as Record<string, unknown>;
}

function install(target: Record<string, unknown>): LearningReminderBridge {
  const bridge = installLearningReminder(target);
  expect(bridge).not.toBeNull();
  installed.push(bridge!);
  return bridge!;
}

function addHeader(): HTMLElement {
  const header = document.createElement("div");
  header.className = "dashboard-header";
  const crumb = document.createElement("div");
  crumb.className = "dashboard-header__breadcrumb";
  crumb.textContent = "学习台";
  header.append(crumb);
  document.body.append(header);
  return header;
}

const line = () => document.getElementById("pinkie-learning-reminder");
// Long enough for any queued animation-frame reconcile to have run.
const settle = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 40);
  });

describe("installLearningReminder", () => {
  it("publishes Pinkie.learning.reminder and writes no other globals", () => {
    const learning = { other: 1 };
    const pinkie = { domWatch: DOM_WATCH_API, learning };
    const target = makeTarget({ Pinkie: pinkie });
    const before = Object.keys(target).toSorted();
    const bridge = install(target);
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie.learning).toBe(learning);
    expect((learning as Record<string, unknown>).reminder).toBe(bridge);
    expect(learning.other).toBe(1);
    expect(Object.keys(bridge).toSorted()).toEqual(["dispose", "getExams", "reconcile", "refresh"]);
    expect(Object.keys(target).toSorted()).toEqual(before);
    expect(LEGACY_KEY in target).toBe(false);
  });

  it("creates the Pinkie / Pinkie.learning namespaces when missing", () => {
    const target = makeTarget({ Pinkie: undefined });
    const bridge = install(target);
    expect((target.Pinkie as { learning: { reminder: unknown } }).learning.reminder).toBe(bridge);
    bridge.dispose();
    installed.length = 0;
    expect("reminder" in (target.Pinkie as { learning: object }).learning).toBe(false);
  });

  it("stays inert when the legacy injection or another owner is already there", () => {
    expect(installLearningReminder(makeTarget({ __pinkieLearningReminder: {} }))).toBeNull();
    const taken = { reminder: { mine: true } };
    expect(
      installLearningReminder(makeTarget({ Pinkie: { domWatch: DOM_WATCH_API, learning: taken } })),
    ).toBeNull();
    expect(taken.reminder).toEqual({ mine: true });
    expect(installLearningReminder(makeTarget({ Pinkie: 1 }))).toBeNull();
    expect(
      installLearningReminder(makeTarget({ Pinkie: { domWatch: DOM_WATCH_API, learning: "x" } })),
    ).toBeNull();
    expect(installLearningReminder({})).toBeNull();
  });

  it("mounts in the learning header once it appears, reading the desk gateway lazily", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    const desk = { request: vi.fn(async () => EXAMS) };
    const gwRequest = vi.fn(async () => ({ exams: [] }));
    install(makeTarget({ __pinkieStudyDesk: desk, __laolaoSidebar: { gwRequest } }));
    await settle();
    expect(line()).toBeNull();

    const header = addHeader();
    await vi.waitFor(() => expect(line()?.parentElement).toBe(header));
    await vi.waitFor(() => expect(line()?.textContent).toBe("英语 B 级30天专升本120天"));
    expect(header.classList.contains("pinkie-learning-reminder-host")).toBe(true);
    expect(desk.request).toHaveBeenCalledWith(
      "pinkie.learning.desk.today",
      { sessionKey: SESSION },
      12_000,
    );
    expect(gwRequest).not.toHaveBeenCalled();
    expect(line()?.getAttribute("aria-label")).toBe("考试倒计时：英语 B 级 30 天，专升本 120 天");
    expect(line()?.dataset.stale).toBe("false");
  });

  it("takes the first agent:learning:* key from the injection's sources", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    const pane = document.createElement("openclaw-chat-pane");
    Object.assign(pane, { sessionKey: "agent:main:main" });
    document.body.append(pane);
    const row = document.createElement("div");
    row.className = "sidebar-recent-session--active";
    row.dataset.sessionKey = "agent:learning:s2";
    document.body.append(row);
    const gwRequest = vi.fn(async () => EXAMS);
    install(makeTarget({ __laolaoSidebar: { gwRequest } }, "agent:main:main"));
    addHeader();
    await vi.waitFor(() =>
      expect(gwRequest).toHaveBeenCalledWith(
        "pinkie.learning.desk.today",
        { sessionKey: "agent:learning:s2" },
        12_000,
      ),
    );
  });

  it("falls back to agent:learning:main and marks the line stale without a gateway", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    const target = makeTarget({}, null);
    const bridge = install(target);
    addHeader();
    await vi.waitFor(() => expect(line()?.dataset.stale).toBe("true"));
    expect(line()?.hidden).toBe(true);

    const gwRequest = vi.fn(async () => EXAMS);
    target[SIDEBAR_KEY] = { gwRequest };
    await bridge.refresh();
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.learning.desk.today",
      { sessionKey: SESSION },
      12_000,
    );
    expect(line()?.dataset.stale).toBe("false");
    expect(bridge.getExams().map((exam) => exam.name)).toEqual(["英语 B 级", "专升本"]);
  });

  it("follows the mode attribute through the shared domWatch observer", async () => {
    const gwRequest = vi.fn(async () => EXAMS);
    install(makeTarget({ __laolaoSidebar: { gwRequest } }));
    addHeader();
    await settle();
    expect(line()).toBeNull();

    document.documentElement.dataset.laolaoMode = "learning";
    await vi.waitFor(() => expect(line()).not.toBeNull());
    document.documentElement.dataset.pinkieStudyDesk = "desk";
    await vi.waitFor(() => expect(line()).toBeNull());
  });

  it("goes through Pinkie.domWatch.createObserver, never a MutationObserver of its own", () => {
    const createObserver = vi.fn(DOM_WATCH_API.createObserver);
    install(makeTarget({ Pinkie: { domWatch: { createObserver } } }));
    expect(createObserver).toHaveBeenCalledTimes(1);
    const source = readFileSync(
      path.resolve(import.meta.dirname, "learning-reminder-boot.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/new MutationObserver|setInterval|window\.__\w+\s*=/);
  });

  it("yields when the legacy injection loads later", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    const target = makeTarget({ __laolaoSidebar: { gwRequest: vi.fn(async () => EXAMS) } });
    install(target);
    const header = addHeader();
    await vi.waitFor(() => expect(line()?.parentElement).toBe(header));

    // The injection's own reconcile order: class on the header, then its line.
    target[LEGACY_KEY] = { refresh: () => {} };
    header.classList.add("pinkie-learning-reminder-host");
    const legacy = document.createElement("div");
    legacy.id = "pinkie-learning-reminder";
    legacy.dataset.legacy = "1";
    header.append(legacy);
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#pinkie-learning-reminder")).toHaveLength(1),
    );
    expect(line()?.dataset.legacy).toBe("1");
    // Yielding drops only the native line: the legacy line still needs the
    // host class and its owner will not add it again.
    expect(header.classList.contains("pinkie-learning-reminder-host")).toBe(true);
  });

  it("drops its observer on pagehide, re-arms on pageshow and cleans up on dispose", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    const target = makeTarget({ __laolaoSidebar: { gwRequest: vi.fn(async () => EXAMS) } });
    const bridge = install(target);
    addHeader();
    await vi.waitFor(() => expect(line()).not.toBeNull());

    window.dispatchEvent(new Event("pagehide"));
    expect(line()).toBeNull();
    document.body.innerHTML = "";
    const header = addHeader();
    await settle();
    expect(line()).toBeNull();

    window.dispatchEvent(new Event("pageshow"));
    await vi.waitFor(() => expect(line()?.parentElement).toBe(header));

    bridge.dispose();
    installed.length = 0;
    expect(line()).toBeNull();
    expect(header.classList.contains("pinkie-learning-reminder-host")).toBe(false);
    expect("reminder" in (target.Pinkie as { learning: object }).learning).toBe(false);
    addHeader();
    window.dispatchEvent(new Event("pageshow"));
    await settle();
    expect(line()).toBeNull();
  });

  it("pauses the exam countdown in normal learning chat when requireDeskPreview is true and mounts once preview is enabled", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    const gwRequest = vi.fn(async () => EXAMS);
    const bridge = installLearningReminder(makeTarget({ __laolaoSidebar: { gwRequest } }), {
      requireDeskPreview: true,
    });
    expect(bridge).not.toBeNull();
    installed.push(bridge!);
    const header = addHeader();
    await settle();
    expect(line()).toBeNull();
    expect(gwRequest).not.toHaveBeenCalled();

    document.documentElement.setAttribute("data-pinkie-desk-preview", "");
    await vi.waitFor(() => expect(line()?.parentElement).toBe(header));
    await vi.waitFor(() => expect(line()?.textContent).toBe("英语 B 级30天专升本120天"));
    expect(gwRequest).toHaveBeenCalledTimes(1);

    document.documentElement.removeAttribute("data-pinkie-desk-preview");
    await vi.waitFor(() => expect(line()).toBeNull());
  });
});
