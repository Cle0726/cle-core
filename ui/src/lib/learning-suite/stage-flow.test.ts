import assert from "node:assert/strict";
import { test, expect, vi } from "vitest";
import { createLearningStage, type StageRemote } from "./stage-view.ts";

const session = "agent:learning:one";
const item = (id: string, extras: Record<string, unknown> = {}) => ({
  id,
  kind: "single_choice",
  question: "问题 " + id,
  options: [
    { id: "A", label: "选项甲" },
    { id: "B", label: "选项乙" },
  ],
  ...extras,
});
const remote = (...items: ReturnType<typeof item>[]) => ({
  enabled: true,
  revision: 1,
  current: { id: "activity-1", kind: "batch", items },
});
const settle = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
function harness(initial: StageRemote = remote(item("one"))) {
  const document = window.document.implementation.createHTMLDocument();
  Object.defineProperty(document, "hidden", { value: false, configurable: true });
  document.body.innerHTML =
    '<main><div class="agent-chat__composer-shell"><div class="agent-chat__composer-actions"></div></div></main>';
  const win = Object.assign(new EventTarget(), {
    location: new URL("http://localhost/chat?session=" + session),
  });
  let now = 100000;
  const current = vi.fn(async () => initial);
  const submit = vi.fn(async () => initial);
  const request = vi.fn(async (method: string, _params?: unknown) => {
    if (method === "pinkie.learning.current") {
      return current();
    }
    if (method === "pinkie.learning.submit") {
      return submit();
    }
    return { ok: true, dueCount: 204 };
  });
  const open = vi.fn(),
    go = vi.fn(),
    hasActivity = vi.fn(() => false);
  const stage = createLearningStage({
    document,
    window: win as unknown as Window,
    request: () => request,
    uid: () => crypto.randomUUID(),
    now: () => now,
    setTimeout: () => 1,
    clearTimeout: () => {},
    createDomObserver: () => null,
    studyDesk: () => ({ go }),
    deskReward: () => undefined,
    studyConversation: () => undefined,
    deskChat: () => undefined,
    library: () => ({ open }),
    inline: () => ({ hasActivity }),
    selectionActions: () => undefined,
  });
  const poll = () => {
    win.dispatchEvent(new Event("pinkie:session-selected"));
    return settle();
  };
  const params = (name: string) =>
    request.mock.calls.filter(([method]) => method === name).map(([, args]) => args);
  const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const choose = () => {
    const input = document.querySelector<HTMLInputElement>('input[data-learning-answer="1"]')!;
    input.checked = true;
    input.dispatchEvent(new Event("change"));
  };
  const send = () => {
    find(".laolao-learning-stage__actions .laolao-learning-button").click();
    return settle();
  };
  return {
    document,
    win,
    stage,
    request,
    current,
    submit,
    open,
    go,
    hasActivity,
    params,
    find,
    choose,
    send,
    poll,
    tick: (ms: number) => (now += ms),
  };
}
test("due notes stay in the notebook and completed or empty stages disappear", async () => {
  const empty = { enabled: true, revision: 2, current: null };
  const h = harness(empty);
  h.stage.start();
  await settle();
  expect(h.params("pinkie.learning.notes.list")).toHaveLength(1);
  for (let i = 0; i < 20; i++) {
    h.stage.render(empty);
  }
  expect(h.find(".laolao-learning-stage")).toBeNull();
  expect(h.request).toHaveBeenCalledTimes(2);
  for (const end of [empty, remote()]) {
    h.stage.render(remote(item("one")));
    expect(h.find(".laolao-learning-stage")).toBeTruthy();
    h.stage.render(end);
    expect(h.find(".laolao-learning-stage")).toBeNull();
  }
});
test("inline takeover removes fallback and receives the same state once", () => {
  const h = harness(),
    state = remote(item("one"));
  h.stage.render(state);
  expect(h.find(".laolao-learning-stage")).toBeTruthy();
  h.hasActivity.mockReturnValue(true);
  const seen: unknown[] = [];
  h.win.addEventListener("pinkie:learning-state", (e) => seen.push((e as CustomEvent).detail));
  h.stage.render(state);
  expect(h.hasActivity).toHaveBeenCalledWith(session, "activity-1");
  expect(h.find(".laolao-learning-stage")).toBeNull();
  expect(seen).toEqual([state]);
});
test("each item keeps its own draft, confidence and hint usage", async () => {
  const second = item("two"),
    h = harness(remote(item("one", { hint: "先找主语" }), second));
  h.stage.start();
  await settle();
  h.choose();
  const hint = h.document.querySelector<HTMLDetailsElement>(".laolao-learning-stage__hint")!;
  hint.open = true;
  hint.dispatchEvent(new Event("toggle"));
  const clickAt = (name: string, i: number) =>
    h.document.querySelectorAll<HTMLElement>(".laolao-learning-stage__" + name)[i].click();
  clickAt("confidence", 2);
  clickAt("item", 1);
  expect(h.find("input:checked")).toBeNull();
  clickAt("item", 0);
  expect(h.find("input:checked")).toBeTruthy();
  h.submit.mockResolvedValue({
    ...remote(
      item("one", {
        submission: { answer: "A", confidence: 90, hintUsed: true, correctness: true },
      }),
      second,
    ),
    revision: 2,
  });
  await h.send();
  expect(h.params("pinkie.learning.submit")).toEqual([
    expect.objectContaining({ itemId: "one", answer: "A", confidence: 90, hintUsed: true }),
  ]);
  expect(h.find(".laolao-learning-stage__submitted").textContent).toContain("A. 选项甲");
  expect(h.params("chat.send")[0]).toMatchObject({
    message: expect.stringContaining("item_id: one"),
    idempotencyKey: expect.any(String),
  });
});
test("retry reuses the submission id and leaves unset confidence null", async () => {
  const h = harness();
  h.submit.mockRejectedValue(new Error("network interrupted"));
  h.stage.start();
  await settle();
  h.choose();
  await h.send();
  await h.send();
  const submissions = h.params("pinkie.learning.submit");
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toMatchObject({ confidence: null, submissionId: expect.any(String) });
  expect(submissions[1]).toEqual(submissions[0]);
});
test("a late submission cannot replace another session or send an explanation", async () => {
  const h = harness(),
    pending = Promise.withResolvers<StageRemote>();
  h.submit.mockReturnValue(pending.promise);
  h.stage.start();
  await settle();
  h.choose();
  void h.send();
  expect(h.submit).toHaveBeenCalledOnce();
  h.win.location.href += "-two";
  const other = remote(item("other"));
  h.current.mockResolvedValue(other);
  await h.poll();
  pending.resolve(remote(item("one", { submission: { answer: "A" } })));
  await settle();
  expect(h.stage.current()).toBe(other);
  expect(h.params("chat.send")).toEqual([]);
});
test.each([
  ["learning", "agent:main:dashboard:study-test"],
  ["chat", session],
])("waits for mode and route agreement in %s", async (mode, key) => {
  const h = harness();
  h.document.documentElement.setAttribute("data-laolao-mode", mode);
  h.win.location.search = "?session=" + key;
  h.stage.start();
  await settle();
  expect(h.request).not.toHaveBeenCalled();
  h.document.documentElement.setAttribute("data-laolao-mode", "learning");
  h.win.location.search = "?session=" + session;
  await h.poll();
  expect(h.params("pinkie.learning.current")).toEqual([{ sessionKey: session }]);
});
test.each([
  ["learning", "course-a"],
  [null, session],
])("allows compatible session %s %s", async (mode, key) => {
  const h = harness();
  if (mode) {
    h.document.documentElement.setAttribute("data-laolao-mode", mode);
  }
  h.win.location.search = "?session=" + key;
  h.stage.start();
  await settle();
  expect(h.params("pinkie.learning.current")).toEqual([{ sessionKey: key }]);
});
test.each(["mode", "session"])(
  "rejects a stale response after %s changes and allows another poll",
  async (kind) => {
    const h = harness();
    h.stage.start();
    if (kind === "mode") {
      h.document.documentElement.setAttribute("data-laolao-mode", "chat");
    } else {
      h.win.location.href += "-other";
    }
    await settle();
    expect(h.request).toHaveBeenCalledTimes(1);
    expect(h.stage.current()).toBeNull();
    expect(h.find(".laolao-learning-stage")).toBeNull();
    h.tick(1300);
    h.document.documentElement.setAttribute("data-laolao-mode", "learning");
    await h.poll();
    expect(h.current).toHaveBeenCalledTimes(2);
    expect(h.stage.current()).toBeTruthy();
  },
);
test("at most one poll per 1200ms under event storms and none while hidden", async () => {
  const h = harness();
  h.stage.start();
  for (let i = 0; i < 300; i++) {
    h.tick(10);
    h.win.dispatchEvent(new Event("pinkie:session-selected"));
    if (i % 10 === 0) {
      await settle();
    }
  }
  expect(h.current).toHaveBeenCalledTimes(3);
  Object.defineProperty(h.document, "hidden", { value: true });
  h.tick(2000);
  await h.poll();
  expect(h.current).toHaveBeenCalledTimes(3);
});
test("an incomplete rubric stays pending, keeps the saved answer, and does not enable a new activity", () => {
  const h = harness();
  h.stage.render(
    remote(
      item("one", {
        phase: "evaluating",
        submission: { answer: "A" },
        result: { correct: null, criteria: [{ id: "reason", met: null }] },
      }),
    ),
  );
  assert.match(h.find(".laolao-learning-stage").textContent || "", /评分点还没核对完整/);
  assert.match(h.find(".laolao-learning-stage").textContent || "", /A\. 选项甲/);
  assert.ok(
    !h.document.querySelector(".laolao-learning-stage__actions"),
    "pending score must not enable another activity",
  );
});

test("results retain answer and individual scoring points, and only genuine source anchors open the reader", async () => {
  const h = harness();
  const current = item("one", {
    submission: { answer: "B", attemptId: "attempt-1" },
    result: {
      correct: false,
      feedback: "主语看反了",
      criteria: [{ id: "subject", label: "找准主语", met: false, feedback: "应看前半句" }],
    },
    sources: [
      { bookId: "book-1", location: 4, title: "语法", label: "第4页", quote: "原文" },
      { title: "没有真实位置" },
    ],
  });
  h.stage.render(remote(current));
  assert.match(h.find(".laolao-learning-stage").textContent || "", /B\. 选项乙/);
  assert.match(h.find(".laolao-learning-stage").textContent || "", /待补 找准主语/);
  const jumps = h.document.querySelectorAll<HTMLElement>(".pinkie-library__source-jump");
  assert.equal(jumps.length, 1);
  jumps[0].click();
  await settle();
  assert.equal(h.open.mock.calls[0][0], "book-1");
  assert.equal(h.open.mock.calls[0][1].location, 4);
});

test("conflicting or manually corrected grades fold the original commentary and show the grading basis", () => {
  const h = harness();
  h.stage.render(
    remote(
      item("one", {
        submission: { answer: "A" },
        result: { correct: true, gradingConflict: true, feedback: "错误的模型点评" },
      }),
    ),
  );
  const original = h.document.querySelector<HTMLDetailsElement>(
    ".laolao-learning-stage__original-explanation",
  );
  assert.ok(original && !original.open);
  assert.match(original.textContent || "", /错误的模型点评/);
  assert.match(h.find(".laolao-learning-stage").textContent || "", /答案已按标准答案核对/);
  h.stage.render(
    remote(
      item("one", {
        submission: { answer: "A" },
        result: {
          correct: true,
          gradeSource: "user_correction",
          correctionReason: "同义答案应接受",
          feedback: "原来判错了",
        },
      }),
    ),
  );
  assert.match(
    h.find(".laolao-learning-stage").textContent || "",
    /已按你的人工纠正记录：同义答案应接受/,
  );
  assert.ok(
    h.document.querySelector<HTMLDetailsElement>(".laolao-learning-stage__original-explanation"),
  );
});

test("legacy multi-note cards explain why one overall grade does not schedule every knowledge point", () => {
  const h = harness();
  h.stage.render(
    remote(
      item("one", {
        submission: { answer: "A" },
        result: {
          correct: true,
          reviewStatus: "needs_individual_assessment",
          reviewMessage: "这张题关联多个知识点，请拆成独立小题后再安排复习。",
          reviewedNotes: [],
        },
      }),
    ),
  );
  assert.match(
    h.find(".laolao-learning-stage").textContent || "",
    /这张题关联多个知识点，请拆成独立小题后再安排复习。/,
  );
  assert.doesNotMatch(h.find(".laolao-learning-stage").textContent || "", /已安排复习：/);
});

test("variants carry the attempt id and actual note association", async () => {
  const h = harness(
    remote(
      item("one", {
        noteIds: ["note-1"],
        submission: { answer: "A", attemptId: "attempt-1" },
        result: { correct: false },
      }),
    ),
  );
  h.stage.start();
  await settle();
  h.find(".laolao-learning-stage__actions .laolao-learning-button--primary").click();
  await settle();
  expect(h.params("chat.send")[0]).toMatchObject({
    message: expect.stringMatching(/retry_of: attempt-1/),
  });
  expect(h.params("chat.send")[0]).toMatchObject({ message: expect.stringContaining("note-1") });
});
test("review opens the full notebook without a drawer and ignores stale retries", async () => {
  const h = harness();
  h.document.body.append(
    Object.assign(h.document.createElement("div"), { id: "pinkie-study-desk" }),
  );
  h.stage.notes.open({ view: "review" });
  expect(h.go).toHaveBeenCalledWith("notes", expect.objectContaining({ view: "review" }));
  expect(h.find(".laolao-learning-notes")).toBeNull();
  await h.stage.notes.retry({ sessionKey: session + "-other", attemptId: "other" });
  expect(h.request).not.toHaveBeenCalled();
});
test("manual corrections require a reason and keep the actual attempt and session", async () => {
  const h = harness();
  h.stage.notes.correction(h.document.body, "attempt-1", false);
  const button = h.find("button");
  button.click();
  await settle();
  expect(h.request).not.toHaveBeenCalled();
  const reason = "同义答案也表达了这个概念";
  h.document.querySelector("textarea")!.value = reason;
  button.click();
  await settle();
  expect(h.params("pinkie.learning.attempts.correct")).toEqual([
    expect.objectContaining({ id: "attempt-1", sessionKey: session, correct: true, reason }),
  ]);
});

test("stops status and due-count reads at beforeunload and resumes on cached pageshow", async () => {
  const h = harness({ enabled: true, revision: 2, current: null });
  h.stage.start();
  await settle();
  expect(h.current).toHaveBeenCalledTimes(1);
  expect(h.params("pinkie.learning.notes.list")).toHaveLength(1);
  h.win.dispatchEvent(new Event("beforeunload"));
  h.tick(1500);
  await h.poll();
  h.win.dispatchEvent(new Event("pinkie:library-note-saved"));
  await settle();
  expect(h.current).toHaveBeenCalledTimes(1);
  expect(h.params("pinkie.learning.notes.list")).toHaveLength(1);
  h.win.dispatchEvent(new Event("pagehide"));
  const show = new Event("pageshow");
  Object.defineProperty(show, "persisted", { value: true });
  h.win.dispatchEvent(show);
  await h.poll();
  expect(h.current).toHaveBeenCalledTimes(2);
  h.stage.stop();
});
