import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installLearningStage } from "./learning-stage-boot.ts";

// Repo-relative paths resolve from this file, not the cwd (vitest may run from ui/ or the root).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.resolve(repoRoot, rel), "utf8");
const LEGACY_NOTES = "__pinkieLearningNotes";
const sent = (calls: unknown[][]): string => {
  const call = calls.findLast(([m]) => m === "chat.send");
  const params = call?.[1] as { message?: string } | undefined;
  return String(params?.message ?? "");
};
const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
};

function page(session = "agent:learning:main") {
  document.body.innerHTML = `
    <div class="agent-chat__messages">
      <div class="chat-group user">[[CLEKK_LEARNING_ANSWER_V1]] activity_id: a1</div>
      <div class="chat-group user">普通提问</div>
    </div>
    <div class="chat-column">
      <div class="agent-chat__composer-shell"><div class="agent-chat__composer-actions"></div></div>
    </div>`;
  history.replaceState(null, "", `/?session=${encodeURIComponent(session)}`);
}

const activity = {
  sessionKey: "agent:learning:main",
  enabled: true,
  revision: 3,
  current: {
    id: "a1",
    kind: "single_choice",
    topic: "数据结构",
    question: "下面哪种结构是后进先出？",
    options: [
      { id: "A", label: "栈" },
      { id: "B", label: "队列" },
    ],
  },
};

function target(extra: Record<string, unknown> = {}) {
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.learning.current") {
      return activity;
    }
    if (method === "pinkie.learning.notes.list") {
      return { dueCount: 2 };
    }
    return {};
  });
  const registry = { register: vi.fn(), unregister: vi.fn() };
  const t = {
    document,
    location,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    dispatchEvent: window.dispatchEvent.bind(window),
    setTimeout: (fn: () => void) => {
      fn();
      return 1;
    },
    clearTimeout: () => {},
    __laolaoSidebar: { gwRequest: request },
    Pinkie: { selectionActions: registry },
    ...extra,
  } as Record<string, unknown>;
  return { t, request, registry };
}

describe("installLearningStage", () => {
  const bridges: Array<{ dispose: () => void } | null> = [];
  afterEach(() => {
    for (const b of bridges.splice(0)) {
      b?.dispose();
    }
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
    // page() moves the URL to ?session=…; with isolate: false the next file shares this window.
    history.replaceState(null, "", "/");
  });

  it("registers note on the toolbar that owns the selection", () => {
    page();
    const legacy = { register: vi.fn() };
    const inactive = { register: vi.fn(), isLegacyActive: () => true };
    const { t } = target({
      Pinkie: { selectionActions: inactive },
      __pinkieSelectionActions: legacy,
    });
    bridges.push(installLearningStage(t as never));
    expect(legacy.register).toHaveBeenCalledWith("note", expect.objectContaining({ order: 1 }));
    expect(inactive.register).not.toHaveBeenCalled();
  });

  it("publishes Pinkie.learning.stage / .notes without writing the legacy global", () => {
    page();
    const { t } = target();
    const bridge = installLearningStage(t as never);
    bridges.push(bridge);
    const learning = (t.Pinkie as { learning: Record<string, unknown> }).learning;
    expect(learning.stage).toBe(bridge);
    expect(Object.keys(learning.notes as object).toSorted()).toEqual(
      ["close", "correction", "open", "quiz", "retry"].toSorted(),
    );
    expect(Object.hasOwn(t, LEGACY_NOTES)).toBe(false);
    expect(Object.getOwnPropertyDescriptor(learning, "notes")?.writable).toBe(true);
  });

  it.each([
    ["learning", "agent:main:dashboard:study-test"],
    ["chat", "agent:learning:dashboard:study-test"],
  ])("waits for both mode and route before polling (%s / %s)", async (mode, key) => {
    page(key);
    document.documentElement.dataset.laolaoMode = mode;
    const { t, request } = target();
    bridges.push(installLearningStage(t as never));
    await settle();
    expect(request).not.toHaveBeenCalled();

    const sessionKey = "agent:learning:dashboard:study-test";
    page(sessionKey);
    document.documentElement.dataset.laolaoMode = "learning";
    window.dispatchEvent(new Event("pinkie:session-selected"));
    await settle();
    expect(request).toHaveBeenCalledWith("pinkie.learning.current", { sessionKey }, 8000);
  });

  it("preserves the legacy poll attempt for unprefixed keys in explicit learning mode", async () => {
    page("course-a");
    document.documentElement.dataset.laolaoMode = "learning";
    const { t, request } = target();
    bridges.push(installLearningStage(t as never));
    await settle();
    expect(request).toHaveBeenCalledWith(
      "pinkie.learning.current",
      { sessionKey: "course-a" },
      8000,
    );
  });

  it("discards a learning response when the mode changed before the URL", async () => {
    page();
    document.documentElement.dataset.laolaoMode = "learning";
    const { t, request } = target();
    const bridge = installLearningStage(t as never);
    bridges.push(bridge);
    expect(request).toHaveBeenCalledWith(
      "pinkie.learning.current",
      { sessionKey: "agent:learning:main" },
      8000,
    );
    document.documentElement.dataset.laolaoMode = "chat";
    await settle();
    expect(bridge?.current()).toBeNull();
    expect(document.querySelector(".laolao-learning-stage")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("draws the fallback stage above the composer and hides control turns", async () => {
    page();
    const { t, request, registry } = target();
    bridges.push(installLearningStage(t as never));
    await settle();
    expect(request).toHaveBeenCalledWith(
      "pinkie.learning.current",
      { sessionKey: "agent:learning:main" },
      8000,
    );
    const stage = document.querySelector<HTMLElement>(".laolao-learning-stage")!;
    expect(stage.hidden).toBe(false);
    expect(stage.nextElementSibling?.classList.contains("agent-chat__composer-shell")).toBe(true);
    expect(stage.querySelector(".laolao-learning-stage__question")?.textContent).toBe(
      "下面哪种结构是后进先出？",
    );
    expect(stage.querySelectorAll(".laolao-learning-option")).toHaveLength(2);
    const groups = document.querySelectorAll(".chat-group.user");
    expect(groups[0].classList.contains("laolao-learning-control-message")).toBe(true);
    expect(groups[1].classList.contains("laolao-learning-control-message")).toBe(false);
    expect(document.querySelector(".laolao-learning-notebook-button")?.textContent).toBe("笔记");
    expect(registry.register).toHaveBeenCalledWith("note", expect.objectContaining({ order: 1 }));
  });

  it("submits through the gateway and asks for the explanation", async () => {
    page();
    const { t, request } = target();
    request.mockImplementation(async (method: string) => {
      if (method === "pinkie.learning.current") {
        return activity;
      }
      if (method === "pinkie.learning.submit") {
        return {
          ...activity,
          revision: 4,
          current: {
            ...activity.current,
            submission: { answer: "A", correctness: true, attemptId: "t1" },
          },
        };
      }
      return {};
    });
    bridges.push(installLearningStage(t as never));
    await settle();
    const stage = document.querySelector(".laolao-learning-stage")!;
    stage.querySelector<HTMLInputElement>('input[value="A"]')!.checked = true;
    [...stage.querySelectorAll("button")].find((b) => b.textContent === "提交答案")!.click();
    await settle();
    expect(request).toHaveBeenCalledWith(
      "pinkie.learning.submit",
      expect.objectContaining({ activityId: "a1", answer: "A" }),
      16_000,
    );
    expect(sent(request.mock.calls)).toContain("[[CLEKK_LEARNING_ANSWER_V1]]");
    expect(stage.querySelector(".laolao-learning-result")?.textContent).toBe(
      "答案正确，正在准备讲解…",
    );
  });

  it("leaves the activity to an inline card that owns it", async () => {
    page();
    const hasActivity = vi.fn(() => true);
    const { t } = target();
    (t.Pinkie as Record<string, unknown>).learning = { inline: { hasActivity } };
    bridges.push(installLearningStage(t as never));
    await settle();
    expect(hasActivity).toHaveBeenCalledWith("agent:learning:main", "a1");
    expect(document.querySelector(".laolao-learning-stage")).toBeNull();
  });

  it("quizzes a notebook section with the batch protocol", async () => {
    page();
    const { t, request } = target();
    const bridge = installLearningStage(t as never);
    bridges.push(bridge);
    await settle();
    const notes = (t.Pinkie as { learning: { notes: { quiz: (n: unknown) => Promise<unknown> } } })
      .learning.notes;
    await notes.quiz([{ id: "n1", term: "栈" }, { id: "n2", term: "队列" }, { id: "n1" }]);
    expect(request).toHaveBeenCalledWith(
      "pinkie.learning.notes.quiz.prepare",
      { sessionKey: "agent:learning:main", ids: ["n1", "n2"] },
      16_000,
    );
    expect(sent(request.mock.calls)).toMatch(
      /^\[\[CLEKK_LEARNING_BATCH_V1\]\]\nnote_ids: \["n1","n2"\]/,
    );
    await expect(notes.quiz([])).rejects.toThrow("没有可出题的笔记");
  });

  it("is inert while the legacy injection owns __pinkieLearningNotes, or the namespace is frozen", () => {
    page();
    expect(installLearningStage(target({ [LEGACY_NOTES]: {} }).t as never)).toBeNull();
    expect(installLearningStage(target({ Pinkie: Object.freeze({}) }).t as never)).toBeNull();
    expect(
      installLearningStage(target({ Pinkie: { learning: Object.freeze({}) } }).t as never),
    ).toBeNull();
    expect(installLearningStage({ document: undefined } as never)).toBeNull();
  });

  it("steps aside if the legacy global appears before load, but not for its own alias", () => {
    page();
    const loading = { readyState: "loading" };
    const doc = new Proxy(document, {
      get: (d, k) => (k === "readyState" ? loading.readyState : Reflect.get(d, k, d)),
    });
    const { t, registry } = target({ document: doc });
    const bridge = installLearningStage(t as never)!;
    const learning = (t.Pinkie as { learning: Record<string, unknown> }).learning;
    t[LEGACY_NOTES] = learning.notes;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(registry.register).toHaveBeenCalledTimes(1);
    bridge.dispose();
    expect(learning.stage).toBeUndefined();

    const second = target({ document: doc });
    installLearningStage(second.t as never);
    second.t[LEGACY_NOTES] = { open() {} };
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(second.registry.register).not.toHaveBeenCalled();
    expect(
      (second.t.Pinkie as { learning: Record<string, unknown> }).learning.notes,
    ).toBeUndefined();
  });

  it("uses revision-based restoration and shared events without idle polling", () => {
    const view = read("ui/src/lib/learning-suite/stage-view.ts");
    expect(view).toContain("state.sessionKey !== sessionKey || state.revision");
    expect(view).toContain("stage.replaceChildren()");
    expect(view).toContain("doc.hidden");
    expect(view).not.toMatch(/learning_notes|setInterval\(/);
    expect(read("ui/src/lib/learning-suite/stage.ts")).toContain("CLEKK_LEARNING_BATCH_V1");
  });

  it("follows the K6 CSS rules and keeps only classes something still renders", () => {
    const css = read("ui/src/styles/learning-stage.css");
    expect(css).not.toMatch(/!important/);
    expect(css).not.toMatch(/light-dark\(|:host-context|data-pinkie-night/);
    expect(css).toMatch(/html\[data-theme-mode="dark"\]/);
    expect(css).not.toMatch(
      /laolao-learning-(notes__|note__|packs|radar|review|manuscript|tools__)/,
    );
    const motion = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(motion).toBeGreaterThan(0);
    expect(css.slice(0, motion)).not.toMatch(/\b(animation|transition)\s*:/);
    expect((css.match(/\{/g) ?? []).length).toBe((css.match(/\}/g) ?? []).length);
    expect(read("ui/src/styles/boot/280-learning-stage.css")).toContain(
      '@import "../learning-stage.css";',
    );
    expect(read("ui/src/styles.css")).not.toContain("learning-stage.css");
  });

  it("is installed from boot/475 and adds no window.__ globals", () => {
    const boot = read("ui/src/boot/475-learning-stage.ts");
    expect(boot).toContain('from "../lib/learning-suite/learning-stage-boot.ts"');
    expect(boot).toMatch(/^\s+installLearningStage\(\);$/m);
    expect(read("ui/src/main.ts")).not.toContain("installLearningStage");
    for (const file of ["learning-stage-boot.ts", "stage-view.ts"]) {
      const code = read(`ui/src/lib/learning-suite/${file}`);
      expect(code).not.toMatch(/window\.__|new MutationObserver|!important/);
    }
  });
});
