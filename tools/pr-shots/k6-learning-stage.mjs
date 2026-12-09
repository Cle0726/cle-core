// Run with: node --import tsx tools/pr-shots/k6-learning-stage.mjs --out shots
// K6: laolao-learning-stage.js (+ .css) migrated into cle-core: the fallback quiz stage above
// the composer (stage-view.ts, installed by learning-stage-boot.ts from boot/475-learning-stage.ts) with styles
// from ui/src/styles/learning-stage.css.
//
// Blocked legacy injections (all in prepare(), before navigation):
//   laolao-learning-stage.js   -> 200, empty body  (coordinator rule 12-07 17:32: the file this
//   laolao-learning-stage.css  -> 200, empty body   PR migrates, so the shot is native only)
//   laolao-study-desk.js       -> 200, empty body  (the stage is the fallback for a learning chat
//   laolao-study-desk.css      -> 200, empty body   without the study desk: once the desk mounts
//     it sets html[data-pinkie-study-desk] and laolao-study-desk.css:226 hides
//     .laolao-learning-stage with display:none!important -- same with the legacy stage, and the
//     0x0 stage of runs 48036794425 / 48046089905. Not migrated here, only kept out of the shot.)
// The mock gateway answers pinkie.learning.current with a two-item set (item 1 explained,
// item 2 being answered), so the native poll draws the stage like it does in a learning chat.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-(?:learning-stage|study-desk)\.(?:js|css)(?:[?#]|$)/;
const blocked = new Set();
const now = Date.now();
const sessionKey = "agent:learning:main";
const activity = {
  sessionKey,
  enabled: true,
  revision: 7,
  current: {
    id: "shot-set",
    topic: "数据结构 · 栈与队列",
    items: [
      {
        id: "q1",
        kind: "single_choice",
        topic: "数据结构 · 栈与队列",
        question: "下面哪种结构是“后进先出”？",
        options: [
          { id: "A", label: "栈" },
          { id: "B", label: "队列" },
        ],
        submission: { answer: "A", correctness: true, attemptId: "t1" },
        result: {
          correct: true,
          attemptId: "t1",
          keyPoint: "栈只在一端进出：最后压入的最先弹出。",
        },
      },
      {
        id: "q2",
        kind: "single_choice",
        topic: "数据结构 · 栈与队列",
        question: "用两个栈实现一个队列，出队时哪一步必须先做？",
        hint: "想想元素在两个栈之间倒一次以后，顺序变成了什么。",
        options: [
          { id: "A", label: "输出栈为空时，把输入栈全部倒进输出栈" },
          { id: "B", label: "每次入队都把输出栈倒回输入栈" },
          { id: "C", label: "直接弹出输入栈栈顶" },
          { id: "D", label: "两个栈同时弹出再比较" },
        ],
      },
    ],
  },
};

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "栈和队列有点混，出两道题考考我。" }],
      timestamp: now - 6000,
    },
    {
      role: "user",
      content: [
        { type: "text", text: "[[CLEKK_LEARNING_ANSWER_V1]]\nactivity_id: shot-set\nitem_id: q1" },
      ],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "第 1 题答对了。第 2 题在输入框上方，慢慢想。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "pinkie.learning.current": activity,
    "pinkie.learning.notes.list": { notes: [], dueCount: 0 },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "learning",
          kind: "direct",
          label: "栈与队列",
          displayName: "栈与队列",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-learning-stage",
  route: "chat",
  scenario,
  async prepare({ page }) {
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page }) {
    // captureShots seeds project mode; this init script runs after it, so the reload boots
    // into the learning mode the stage belongs to.
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "learning");
      localStorage.setItem("laolao.workspaceMode.v1", "learning");
      const mark = () => document.documentElement?.setAttribute("data-laolao-mode", "learning");
      mark();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          mark();
        }
      });
    });
    await page.reload();
    await page.waitForFunction(
      () => typeof window.Pinkie?.learning?.stage?.render === "function",
      null,
      { timeout: 30_000 },
    );
    // Same as k6-learning-devices (#545) / k6-learning-inline (#568): measure and render only
    // after the entry splash is gone, as lib.mjs does before capture.
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const stage = page.locator(".laolao-learning-stage:not([hidden])").first();
    // Only the native pinkie.learning.current poll may draw the stage: no render() fallback,
    // a broken poll must fail the shot. renderStage stands down when an inline card owns the
    // activity (hasActivity), when there is no composer anchor, or when a page rule hides it
    // (see the study-desk note above); dump all of that on failure.
    await stage.waitFor({ state: "visible", timeout: 30_000 }).catch(async (error) => {
      const diag = await page.evaluate((id) => {
        const visible = (el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
        };
        const tag = (el) =>
          el
            ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}` +
              `.${String(el.className?.baseVal ?? el.className).split(" ")[0]}`
            : null;
        // run 48036794425: stage connected, not [hidden], yet 0×0 and outside any group.
        // Record its own box, its parent, and the first ancestor that is display:none /
        // zero-sized, to tell a hidden anchor (wrong composer) from a CSS collapse.
        const hiddenAncestor = (el) => {
          for (let a = el.parentElement; a; a = a.parentElement) {
            const cs = getComputedStyle(a);
            const r = a.getBoundingClientRect();
            if (cs.display === "none" || r.width === 0 || r.height === 0) {
              return `${tag(a)} display=${cs.display} ${Math.round(r.width)}x${Math.round(r.height)}`;
            }
          }
          return null;
        };
        const where = (el) => {
          const group = el.closest(".chat-group");
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return {
            visible: visible(el),
            group: group ? group.className : null,
            groupDisplay: group ? getComputedStyle(group).display : null,
            display: cs.display,
            size: `${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.left)},${Math.round(r.top)}`,
            minHeight: cs.minHeight,
            children: el.childElementCount,
            parent: tag(el.parentElement),
            hiddenAncestor: hiddenAncestor(el),
          };
        };
        const active = document.querySelector(".sidebar-recent-session--active[data-session-key]");
        const inline =
          window.Pinkie?.learning?.inline || Reflect.get(window, "__pinkieLearningInline");
        const pageKey = active?.getAttribute("data-session-key") || "";
        return {
          mode: document.documentElement.getAttribute("data-laolao-mode"),
          studyDesk: document.documentElement.getAttribute("data-pinkie-study-desk"),
          activeSession: pageKey,
          stages: [...document.querySelectorAll(".laolao-learning-stage")].map((el) =>
            Object.assign(where(el), { hidden: el.hidden }),
          ),
          // stage-view anchors on the *first* composer shell; list every one in DOM order.
          composers: [
            ...document.querySelectorAll(".agent-chat__composer-shell, .agent-chat__input"),
          ].map((el) => ({
            el: tag(el),
            visible: visible(el),
            parent: tag(el.parentElement),
            hiddenAncestor: hiddenAncestor(el),
          })),
          inlineSource: window.Pinkie?.learning?.inline ? "native" : inline ? "legacy" : null,
          inlineOwnsMain: inline?.hasActivity?.("agent:learning:main", id) ?? null,
          inlineOwnsPage: pageKey ? (inline?.hasActivity?.(pageKey, id) ?? null) : null,
          inlineStats: inline?.stats?.() ?? null,
          inlineCards: [...document.querySelectorAll(".pinkie-learning-inline")].map(where),
          current: (() => {
            const c = window.Pinkie?.learning?.stage?.current;
            const remote = typeof c === "function" ? c() : c;
            return remote?.current?.id ?? remote?.id ?? null;
          })(),
        };
      }, activity.current.id);
      throw new Error(`learning stage never became visible: ${JSON.stringify(diag)}`, {
        cause: error,
      });
    });
    await page.evaluate(() => {
      document.querySelector(".laolao-learning-stage")?.scrollIntoView({ block: "end" });
    });
    await page.waitForTimeout(400);
    const report = await page.evaluate(() => {
      const node = document.querySelector(".laolao-learning-stage");
      const composer = document.querySelector(".agent-chat__composer-shell");
      const question = node?.querySelector(".laolao-learning-stage__question");
      const q = question?.getBoundingClientRect();
      const top = q ? document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2) : null;
      // Coordinator 12-08 13:48: the composer buddy used to cover 提交答案 in the
      // 1440 shots. Measure visible rects of the button and the buddy across all
      // four viewports/themes; they must not intersect (1px slack for AA edges).
      const submit = [...document.querySelectorAll(".laolao-learning-stage button")].find((b) =>
        b.textContent?.includes("提交答案"),
      );
      const buddies = [...document.querySelectorAll(".pinkie-buddy")].filter((b) => {
        const cs = getComputedStyle(b);
        const r = b.getBoundingClientRect();
        return (
          cs.display !== "none" &&
          cs.visibility !== "hidden" &&
          Number(cs.opacity) > 0 &&
          r.width > 0 &&
          r.height > 0
        );
      });
      const intersects = (a, b) =>
        Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left) - 1) > 0 &&
        Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) - 1) > 0;
      const submitBox = submit?.getBoundingClientRect() ?? null;
      const submitTopmost = submitBox
        ? submit.contains(
            document.elementFromPoint(
              submitBox.left + submitBox.width / 2,
              submitBox.top + submitBox.height / 2,
            ),
          )
        : false;
      const controls = [...document.querySelectorAll(".chat-group.user")].filter((g) =>
        g.textContent?.includes("[[CLEKK_"),
      );
      return {
        legacy: Object.hasOwn(window, "__pinkieLearningNotes"),
        notesApi: typeof window.Pinkie?.learning?.notes?.quiz === "function",
        tabs: node?.querySelectorAll(".laolao-learning-stage__item").length ?? 0,
        options: node?.querySelectorAll(".laolao-learning-option").length ?? 0,
        question: question?.textContent ?? null,
        radius: node ? getComputedStyle(node).borderTopLeftRadius : null,
        aboveComposer: composer
          ? Math.round(composer.getBoundingClientRect().top - node.getBoundingClientRect().bottom)
          : null,
        questionTopmost: Boolean(top && node?.contains(top)),
        submitTopmost,
        buddyBoxes: buddies.map((b) => {
          const r = b.getBoundingClientRect();
          return {
            left: Math.round(r.left),
            right: Math.round(r.right),
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
          };
        }),
        submitBox: submitBox
          ? {
              left: Math.round(submitBox.left),
              right: Math.round(submitBox.right),
              top: Math.round(submitBox.top),
              bottom: Math.round(submitBox.bottom),
            }
          : null,
        submitCovered: Boolean(
          submitBox && buddies.some((b) => intersects(submitBox, b.getBoundingClientRect())),
        ),
        notebookButton: Boolean(document.querySelector(".laolao-learning-notebook-button")),
        controls: controls.length,
        controlsShown: controls.filter((g) => getComputedStyle(g).display !== "none").length,
      };
    });
    console.log(`k6-learning-stage: ${JSON.stringify(report)}`);
    if (report.legacy) {
      throw new Error("legacy __pinkieLearningNotes still installed");
    }
    if (!report.notesApi || report.tabs !== 2 || report.options !== 4 || !report.question) {
      throw new Error(`native learning stage did not draw as expected (${JSON.stringify(report)})`);
    }
    if (report.radius !== "24px" && report.radius !== "18px") {
      throw new Error(`learning-stage.css not applied (${report.radius})`);
    }
    if (report.aboveComposer !== null && report.aboveComposer < 0) {
      throw new Error(`stage overlaps the composer by ${-report.aboveComposer}px`);
    }
    if (!report.questionTopmost) {
      throw new Error("stage question is covered by another element");
    }
    if (!report.submitBox) {
      throw new Error("submit answer button not found");
    }
    if (report.submitCovered) {
      throw new Error(
        `composer Pinkie covers 提交答案 (button ${JSON.stringify(report.submitBox)}, buddy ${JSON.stringify(report.buddyBoxes)})`,
      );
    }
    if (!report.submitTopmost) {
      throw new Error(
        `提交答案 is not the topmost element at its centre (buddy ${JSON.stringify(report.buddyBoxes)})`,
      );
    }
    if (!report.notebookButton) {
      throw new Error("composer notebook button missing");
    }
    if (report.controlsShown > 0) {
      throw new Error(`${report.controlsShown} internal learning control turns are visible`);
    }
    if (report.controls === 0) {
      console.warn("k6-learning-stage: the control turn was not rendered in the transcript");
    }
    if (blocked.size === 0) {
      console.warn("k6-learning-stage: legacy stage injection was never requested");
    } else {
      console.log(`k6-learning-stage: blocked ${[...blocked].join(", ")}`);
    }
  },
});
