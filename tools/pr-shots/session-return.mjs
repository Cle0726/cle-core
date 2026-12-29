// 父会话翻到中间 → 进子会话 → 点「来自：」返回，再去技能页绕一圈回来。
// 逐帧记下返回时画面停在哪条消息上，打印到日志；位置或草稿没保住就让这一步失败。
import { captureShots } from "./lib.mjs";

const PARENT = "agent:project:dashboard:parent";
const CHILD = "agent:project:dashboard:child";
const DRAFT = "还没发出去的这句话";
const now = Date.now();

function history(name, turns) {
  return Array.from({ length: turns }, (_, i) => [
    {
      role: "user",
      id: `${name}-q${i}`,
      content: [{ type: "text", text: `${name}问题 ${i}` }],
      timestamp: now - (turns - i) * 60_000,
    },
    {
      role: "assistant",
      id: `${name}-a${i}`,
      content: [
        {
          type: "text",
          text: `${name}回答 ${i}\n\n${"这是一段用来撑出高度的说明。\n\n".repeat(1 + (i % 4))}`,
        },
      ],
      stopReason: "stop",
      timestamp: now - (turns - i) * 60_000 + 1000,
    },
  ]).flat();
}

const parentHistory = history("父会话", 30);
const childHistory = history("子会话", 8);
const reply = (messages, key) => ({
  messages,
  sessionId: `id-${key}`,
  thinkingLevel: null,
});
const byKey = (match, response) => ({ match, response });
const row = (key, label, extra = {}) => ({
  key,
  agentId: "project",
  kind: "direct",
  label,
  displayName: label,
  updatedAt: now,
  ...extra,
});
const historyCases = {
  cases: [
    byKey({ sessionKey: PARENT }, reply(parentHistory, "parent")),
    byKey({ sessionKey: CHILD }, reply(childHistory, "child")),
  ],
};

const scenario = {
  assistantName: "Pinkie",
  sessionKey: PARENT,
  historyMessages: parentHistory,
  methodResponses: {
    "chat.history": historyCases,
    "chat.startup": historyCases,
    "skills.status": { workspaceDir: "/mock", managedSkillsDir: "/mock", skills: [] },
    "pinkie.session.lineage": {
      children: { [CHILD]: { parentKey: PARENT, title: "子任务" } },
      states: {},
      away: {},
    },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.session.manage.cards": { cards: [] },
    "pinkie.session.cards": {
      cases: [
        byKey(
          { key: PARENT },
          {
            cards: [
              {
                id: "report",
                kind: "report",
                state: "started",
                title: "子任务汇报",
                text: "子任务做完了一轮。",
                childKey: CHILD,
              },
            ],
          },
        ),
        byKey({ key: CHILD }, { cards: [], parentKey: PARENT, parentTitle: "总任务" }),
      ],
    },
    "sessions.list": {
      count: 2,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [row(PARENT, "总任务"), row(CHILD, "子任务", { spawnedBy: PARENT })],
    },
  },
};

// Runs in the page: which message sits at the top of the thread, and what is around it.
function probe() {
  const thread = document.querySelector("openclaw-chat-pane .chat-thread");
  if (!thread) return null;
  const top = thread.getBoundingClientRect().top;
  const bubble = [...thread.querySelectorAll(".chat-group .chat-bubble[data-message-id]")].find(
    (node) => node.getBoundingClientRect().bottom > top,
  );
  const address = new URL(location.href);
  return {
    address: `${address.pathname}?${address.searchParams.get("session")?.split(":").at(-1) ?? ""}`,
    pane: document.querySelector("openclaw-chat-pane")?.state?.sessionKey?.split(":").at(-1),
    first: bubble?.textContent.trim().slice(0, 9) ?? "",
    offset: bubble ? Math.round(bubble.getBoundingClientRect().top - top) : 0,
    fromBottom: Math.round(thread.scrollHeight - thread.clientHeight - thread.scrollTop),
    parentLink: Boolean(document.querySelector(".pinkie-session-parent")),
    cards: document.querySelectorAll(".pinkie-session-card").length,
    newMessages: Boolean(document.querySelector(".chat-new-messages")),
    draft: document.querySelector(".agent-chat__input textarea")?.value ?? null,
  };
}

/** Samples what each painted frame shows, keeping only the ones that differ. */
function record(page, milliseconds) {
  return page.evaluate(
    ({ source, milliseconds }) =>
      new Promise((resolve) => {
        const read = new Function(`return (${source})()`);
        const frames = [];
        const longTasks = [];
        const start = performance.now();
        const observer = new PerformanceObserver((list) => {
          for (const task of list.getEntries()) {
            longTasks.push({
              at: Math.round(task.startTime - start),
              ms: Math.round(task.duration),
            });
          }
        });
        observer.observe({ type: "longtask" });
        let last = "";
        // A frame callback runs before the other callbacks of its frame, some of which still
        // change the page; a task queued from it reads what was actually painted.
        const sample = () => {
          const state = read();
          const text = JSON.stringify(state);
          if (text !== last) {
            frames.push({ at: Math.round(performance.now() - start), ...state });
            last = text;
          }
          if (performance.now() - start < milliseconds) {
            requestAnimationFrame(() => setTimeout(sample, 0));
          } else {
            observer.disconnect();
            resolve({ frames, longTasks });
          }
        };
        sample();
      }),
    { source: probe.toString(), milliseconds },
  );
}

/** Where the main thread's time goes during one switch: totals, then the busiest functions. */
async function cost(page, label, act) {
  const cdp = await page.context().newCDPSession(page);
  const metrics = async () =>
    Object.fromEntries(
      (await cdp.send("Performance.getMetrics")).metrics.map((item) => [item.name, item.value]),
    );
  await cdp.send("Performance.enable");
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  const before = await metrics();
  await cdp.send("Profiler.start");
  await act();
  await page.waitForTimeout(2000);
  const { profile } = await cdp.send("Profiler.stop");
  const after = await metrics();
  const ms = (name) => Math.round((after[name] - before[name]) * 1000);
  console.log(
    `session-return cost ${label} task=${ms("TaskDuration")} script=${ms("ScriptDuration")} ` +
      `layout=${ms("LayoutDuration")}/${after.LayoutCount - before.LayoutCount} ` +
      `style=${ms("RecalcStyleDuration")}/${after.RecalcStyleCount - before.RecalcStyleCount}`,
  );

  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parents = new Map();
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) parents.set(child, node.id);
  }
  const self = new Map();
  const total = new Map();
  const add = (map, node, time) => {
    const { functionName, scriptId, lineNumber, columnNumber, url } = node.callFrame;
    if (["(root)", "(idle)"].includes(functionName)) return;
    const key = `${functionName} ${scriptId}:${lineNumber}:${columnNumber}`;
    const entry = map.get(key) ?? {
      time: 0,
      functionName,
      scriptId,
      lineNumber,
      columnNumber,
      url,
    };
    entry.time += time;
    map.set(key, entry);
  };
  profile.samples.forEach((id, index) => {
    const time = profile.timeDeltas[index] / 1000;
    let node = nodes.get(id);
    add(self, node, time);
    const seen = new Set();
    for (; node; node = nodes.get(parents.get(node.id))) {
      const { functionName, scriptId, lineNumber, columnNumber } = node.callFrame;
      const key = `${functionName} ${scriptId}:${lineNumber}:${columnNumber}`;
      if (!seen.has(key)) add(total, node, time);
      seen.add(key);
    }
  });

  await cdp.send("Debugger.enable");
  const sources = new Map();
  const snippet = async ({ url, scriptId, lineNumber, columnNumber }) => {
    if (!url) return "";
    if (!sources.has(scriptId)) {
      const { scriptSource } = await cdp.send("Debugger.getScriptSource", { scriptId });
      sources.set(scriptId, scriptSource.split("\n"));
    }
    const line = sources.get(scriptId)[lineNumber] ?? "";
    return line.slice(columnNumber, columnNumber + 150);
  };
  for (const [kind, map, count] of [
    ["self", self, 25],
    ["total", total, 45],
  ]) {
    const top = [...map.values()].sort((a, b) => b.time - a.time).slice(0, count);
    for (const entry of top) {
      const file = entry.url.split("/").pop();
      console.log(
        `session-return cost ${label} ${kind} ${Math.round(entry.time)}ms ${entry.functionName || "(anon)"} ` +
          `${file}:${entry.lineNumber}:${entry.columnNumber} ${JSON.stringify(await snippet(entry))}`,
      );
    }
  }
  await cdp.detach();
}

function expectSamePlace(label, before, after) {
  if (after.first !== before.first || Math.abs(after.offset - before.offset) > 6) {
    throw new Error(`${label}: was ${JSON.stringify(before)}, now ${JSON.stringify(after)}`);
  }
  if (after.draft !== DRAFT) throw new Error(`${label}: draft is ${JSON.stringify(after.draft)}`);
}

await captureShots({
  name: "session-return",
  route: "chat",
  scenario,
  widths: [1440, 820],
  themes: ["light"],
  async setup({ page, width }) {
    const print = (label, value) =>
      console.log(`session-return ${width} ${label} ${JSON.stringify(value)}`);
    await page.getByText("父会话回答 29").first().waitFor({ timeout: 60_000 });
    await page.locator(".pinkie-session-card").first().waitFor({ state: "attached" });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.waitForTimeout(1500);

    const box = await page.locator("openclaw-chat-pane .chat-thread").first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -420);
      await page.waitForTimeout(150);
    }
    await page.locator(".agent-chat__input textarea").first().fill(DRAFT);
    await page.waitForTimeout(800);
    const before = await page.evaluate(probe);
    print("parent before", before);
    if (before.fromBottom < 100) throw new Error("the thread did not scroll up");

    const open = record(page, 2500);
    await page.evaluate((key) => window.__laolaoSidebar.navigateSession(key), CHILD);
    const entered = await open;
    print("enter child", entered);
    await page.getByText("子会话回答 7").first().waitFor();
    await page.locator(".pinkie-session-parent").waitFor();

    const back = record(page, 2500);
    await page.locator(".pinkie-session-parent").click();
    const returned = await back;
    print("back", returned);
    const backFrames = returned.frames;
    const after = backFrames.at(-1);
    expectSamePlace("back through the parent link", before, after);
    // A frame showing the parent's rows must not still wear the child's way back.
    const stale = backFrames.filter(
      (frame) => frame.parentLink && frame.first.startsWith("父会话"),
    );
    if (stale.length) throw new Error(`child link over the parent: ${JSON.stringify(stale)}`);

    // Second visit: the child's parent link and the parent's card are on hand at once.
    const second = record(page, 2000);
    await page.evaluate((key) => window.__laolaoSidebar.navigateSession(key), CHILD);
    print("second visit", await second);
    await page.locator(".pinkie-session-parent").waitFor();

    const route = (name, search) =>
      page.evaluate(
        ([name, search]) =>
          document.querySelector("openclaw-app-shell").navigate(name, search ? { search } : {}),
        [name, search],
      );
    await page.evaluate((key) => window.__laolaoSidebar.navigateSession(key), PARENT);
    await page.waitForTimeout(1500);
    await route("skills");
    await page.locator("openclaw-skills-page").waitFor();
    const again = record(page, 3000);
    await route("chat", `?session=${encodeURIComponent(PARENT)}`);
    const fromSkills = await again;
    print("back from skills", fromSkills);
    expectSamePlace("back from the skills page", before, fromSkills.frames.at(-1));

    if (width !== 1440) return;
    // What one return costs the main thread, with a remembered place and at the bottom.
    const toChild = async () => {
      await page.evaluate((key) => window.__laolaoSidebar.navigateSession(key), CHILD);
      await page.locator(".pinkie-session-parent").waitFor();
      await page.waitForTimeout(1500);
    };
    const backByLink = () => page.locator(".pinkie-session-parent").click();
    await toChild();
    await cost(page, "back-to-place", backByLink);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(500);
    await toChild();
    await cost(page, "back-to-bottom", backByLink);
  },
});
