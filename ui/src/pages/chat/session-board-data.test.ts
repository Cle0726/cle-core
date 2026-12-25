// C.le. session board data layer tests (K6-9).
//
// Ported from the Pinkie data-layer suites (session-board.test.mjs,
// session-board-list-reject.test.mjs and the data-layer half of
// session-board-join.test.mjs): pure functions + fake clock, no DOM rendering.
import { describe, expect, it } from "vitest";
import { installPinkieEnginesSync, PINKIE_ENGINES_SYNC } from "./pinkie-engines.ts";
import {
  buildView,
  createSessionBoard,
  describeRow,
  DONE_MS,
  formatElapsed,
  LIST_LIMIT,
  MAX_CHILDREN,
  MAX_DONE,
  MAX_VISIBLE,
  modeLabel,
  modeOf,
  stripMarkdown,
  titleOf,
  toolLabel,
  type SessionBoardLiveBag,
  type SessionBoardView,
  type SessionRow,
} from "./session-board-data.ts";

function clock(start = 1_000_000) {
  let now = start;
  const timers: Array<{ id: number; at: number; fn: () => void }> = [];
  let seq = 1;
  return {
    now: () => now,
    setTimeout(fn: () => void, ms: number): number {
      const id = seq++;
      timers.push({ id, at: now + (Number(ms) || 0), fn });
      return id;
    },
    clearTimeout(id: unknown): void {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) {
        timers.splice(i, 1);
      }
    },
    tick(ms: number): void {
      now += ms;
      for (;;) {
        const due = timers
          .filter((t) => t.at <= now)
          .toSorted((a, b) => a.at - b.at || a.id - b.id);
        if (!due.length) {
          break;
        }
        for (const t of due) {
          const i = timers.indexOf(t);
          if (i >= 0) {
            timers.splice(i, 1);
          }
          t.fn();
        }
      }
    },
  };
}

function row(key: string, extra: Partial<SessionRow> = {}): SessionRow {
  return {
    key,
    label: extra.label || key,
    hasActiveRun: false,
    status: "",
    updatedAt: extra.updatedAt ?? 1_000_000,
    ...extra,
  };
}

function emptyBag(now: number): SessionBoardLiveBag {
  return {
    doing: new Map(),
    waiting: new Map(),
    errors: new Map(),
    started: new Map(),
    tools: new Map(),
    stale: false,
    openedAt: now,
    expandedParents: new Set(),
  };
}

type GwCall = { method: string; params?: Record<string, unknown>; timeoutMs?: number };
type MockGw = ((
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>) & {
  sessions: SessionRow[];
  execApprovals: unknown[];
  pluginApprovals: unknown[];
  usage: unknown;
  calls: GwCall[];
  listCalls: () => GwCall[];
};

function mockGw(sessions: SessionRow[] = []): MockGw {
  const calls: GwCall[] = [];
  const fn = (async (method: string, params?: Record<string, unknown>, timeoutMs?: number) => {
    calls.push({ method, params, timeoutMs });
    if (method === "sessions.list") {
      return { sessions: fn.sessions };
    }
    if (method === "exec.approval.list") {
      return fn.execApprovals;
    }
    if (method === "plugin.approval.list") {
      return fn.pluginApprovals;
    }
    if (method === "sessions.usage") {
      return fn.usage;
    }
    return {};
  }) as MockGw;
  fn.sessions = sessions;
  fn.execApprovals = [];
  fn.pluginApprovals = [];
  fn.usage = { cost: 1 };
  fn.calls = calls;
  fn.listCalls = () => calls.filter((c) => c.method === "sessions.list");
  return fn;
}

function setup(sessions: SessionRow[] = []) {
  const clk = clock();
  const gw = mockGw(sessions);
  const target = new EventTarget();
  const board = createSessionBoard({
    now: clk.now,
    setTimeout: clk.setTimeout.bind(clk),
    clearTimeout: clk.clearTimeout.bind(clk),
    gwRequest: gw,
    target: target as unknown as EventTarget,
  });
  const fire = (type: string, detail?: unknown) =>
    target.dispatchEvent(new CustomEvent(type, { detail }));
  const gateway = (event: string, payload: unknown) =>
    fire("pinkie:gateway-event", { event, payload });
  return { clk, gw, board, fire, gateway };
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
};

const keys = (view: SessionBoardView) => view.rows.map((r) => r.key);

describe("constants", () => {
  it("exposes the data-layer limits", () => {
    expect(MAX_VISIBLE).toBe(12);
    expect(MAX_DONE).toBe(5);
    expect(DONE_MS).toBe(10 * 60_000);
    expect(MAX_CHILDREN).toBe(10);
    expect(LIST_LIMIT).toBe(200);
  });
});

describe("describeRow", () => {
  it("follows the five doing rules; waiting beats a tool name", () => {
    const base = row("agent:main:a", {
      lastMessagePreview: "上次说到这里而且后面还有很多字要被截断截断截断截断截断",
    });
    const longCmd = "rm -rf /tmp/demo-and-then-some-very-long-command-tail";
    expect(describeRow(base, { waiting: true, command: longCmd })).toBe(
      "等你确认：" + longCmd.slice(0, 40),
    );
    expect(describeRow(base, { waiting: true })).toBe("等你确认");
    expect(describeRow(base, { waiting: true, command: "ls", toolName: "exec" })).toBe(
      "等你确认：ls",
    );
    expect(describeRow(base, { toolName: "read" })).toBe("在用读取");
    expect(describeRow(base, { toolName: "unknown_custom_tool" })).toBe("在用unknown_custom_tool");
    expect(describeRow(base, { chat: true })).toBe("正在回复");
    expect(describeRow(base, { running: true })).toBe("在跑");
    const preview = describeRow(base, {});
    expect(preview).toBe("上次说到这里而且后面还有很多字要被截断截断截断截断截断".slice(0, 40));
    expect(preview.length).toBeLessThanOrEqual(40);
  });

  it("hides system previews and maps model failures", () => {
    expect(describeRow({ lastMessagePreview: "[system] boot" })).toBe("");
    expect(describeRow({ lastMessagePreview: "Agent failed before reply" })).toBe(
      "模型回复失败，请稍后重试",
    );
    expect(
      describeRow({
        lastMessagePreview: "The agent run failed before producing a reply",
      }),
    ).toBe("模型回复失败，请稍后重试");
  });

  it("strips Markdown from recent previews before clipping (QA-4)", () => {
    expect(
      describeRow({
        lastMessagePreview: "1. **历史可完整还原**: 系统存的是一串发生过的事件",
      }),
    ).toBe("1. 历史可完整还原: 系统存的是一串发生过的事件");
    expect(
      describeRow({
        lastMessagePreview: "| 引擎 | 核心特性 | macOS 表现 | | --- | --- | -",
      }),
    ).toBe("引擎 · 核心特性 · macOS 表现");
    expect(describeRow({}, { preview: "1. **半截未闭合粗体" })).toBe("1. 半截未闭合粗体");
    expect(describeRow({ lastMessagePreview: "**" + "甲".repeat(42) + "**" })).toBe(
      "甲".repeat(40),
    );
  });

  it("exports the legacy plain-text formatter for table, code, link and inline markup", () => {
    expect(
      stripMarkdown(
        "| 引擎 | 核心特性 | macOS 表现 |\n| --- | --- | --- |\n| WebKit | Safari | 省电 |",
      ),
    ).toBe("引擎 · 核心特性 · macOS 表现 WebKit · Safari · 省电");
    expect(
      stripMarkdown(
        "### 小结\n查看 [文档](https://example.com) 并运行 `npm test`，保留 my_var_name 和 *重点* 与 ~~旧值~~",
      ),
    ).toBe("小结 查看 文档 并运行 npm test，保留 my_var_name 和 重点 与 旧值");
    expect(stripMarkdown("```js\nconst total = 1;\n```")).toBe("const total = 1;");
    expect(stripMarkdown("1. **半截未闭合粗体")).toBe("1. 半截未闭合粗体");
    expect(stripMarkdown("![图](image.png) > [说明](doc.md)")).toBe("图 > 说明");
    expect(stripMarkdown("")).toBe("");
    expect(stripMarkdown(null)).toBe("");
    expect(stripMarkdown("<img onerror=x>")).toBe("<img onerror=x>");
  });

  it("publishes the formatter through the existing frozen enginesSync namespace", () => {
    const target: Record<string, unknown> = {};
    expect(installPinkieEnginesSync(target)).toBe(true);
    const { enginesSync } = target.Pinkie as { enginesSync: typeof PINKIE_ENGINES_SYNC };
    expect(Object.isFrozen(enginesSync)).toBe(true);
    expect(enginesSync.sessionBoard.stripMarkdown).toBe(stripMarkdown);
    expect(enginesSync.sessionBoard.describeRow({ lastMessagePreview: "**标题**" })).toBe("标题");
  });

  it("keeps approval commands verbatim instead of interpreting them as Markdown", () => {
    expect(describeRow({}, { waiting: true, command: "rm -rf /tmp/*" })).toBe(
      "等你确认：rm -rf /tmp/*",
    );
    expect(describeRow({}, { waiting: true, command: "echo **x** | grep _x_" })).toBe(
      "等你确认：echo **x** | grep _x_",
    );
  });

  it("uses an injected tool-kind refiner before the built-in word table", () => {
    const toolKind = {
      refine: (_kind: string, name: string) => (name === "weird_tool" ? "fancy" : ""),
      ING: { fancy: "正在精心处理" },
    };
    expect(toolLabel("weird_tool", toolKind)).toBe("精心处理");
    expect(toolLabel("read", toolKind)).toBe("读取");
    expect(toolLabel("", toolKind)).toBe("");
  });
});

describe("buildView ranking", () => {
  it("orders ask → run/queued (earliest first) → error → freshly done; drops done older than 10 min", () => {
    const clk = clock();
    const now = clk.now();
    const liveBag = emptyBag(now);
    liveBag.waiting.set("agent:main:wait", { id: "1", command: "ls" });
    liveBag.errors.set("agent:main:err", { at: now });
    liveBag.started.set("agent:main:run-old", { at: now - 8000, estimated: false });
    liveBag.started.set("agent:main:run-new", { at: now - 2000, estimated: false });
    liveBag.started.set("agent:main:queue", { at: now - 5000, estimated: false });
    const sessions = [
      row("agent:main:done-old", { label: "旧完成", updatedAt: now - 11 * 60_000 }),
      row("agent:main:done-new", { label: "刚做完", updatedAt: now - 60_000 }),
      row("agent:main:err", { label: "出错", lastRunError: "boom" }),
      row("agent:main:run-new", { label: "后跑", hasActiveRun: true }),
      row("agent:main:run-old", { label: "先跑", hasActiveRun: true }),
      row("agent:main:queue", { label: "排队", status: "queued" }),
      row("agent:main:wait", { label: "等你", hasActiveRun: true }),
    ];
    const view = buildView(sessions, liveBag, now);
    expect(view.rows.map((r) => r.key)).toEqual([
      "agent:main:wait",
      "agent:main:run-old",
      "agent:main:queue",
      "agent:main:run-new",
      "agent:main:err",
    ]);
    expect(view.rows.map((r) => r.state)).toEqual(["ask", "run", "queued", "run", "error"]);
    expect(view.recent.map((r) => r.key)).toEqual(["agent:main:done-new"]);
    expect(view.recent[0].state).toBe("done");
    expect(view.more).toBe(0);
    expect(view.offline).toBe(false);
    expect(view.running).toBe(4);
  });
});

describe("buildView limits and children", () => {
  it("truncates to 12 rows, folds the rest, groups subagents and caps them at 10", () => {
    const now = 1_000_000;
    const liveBag = emptyBag(now);
    const sessions: SessionRow[] = [];
    for (let i = 0; i < 13; i += 1) {
      const key = `agent:main:r${i}`;
      liveBag.started.set(key, { at: now - 13000 + i * 100, estimated: false });
      sessions.push(row(key, { label: `跑${i}`, hasActiveRun: true }));
    }
    const parent = "agent:project:parent";
    sessions.push(row(parent, { label: "父", hasActiveRun: true, spawnedBy: "" }));
    liveBag.started.set(parent, { at: now - 20000, estimated: false });
    for (let i = 0; i < 11; i += 1) {
      sessions.push(
        row(`agent:project:parent:subagent:${i}`, {
          label: `分身${i}`,
          hasActiveRun: true,
          spawnedBy: parent,
        }),
      );
    }
    const collapsed = buildView(sessions, liveBag, now);
    expect(collapsed.rows.length).toBe(MAX_VISIBLE);
    // 13 running main sessions + 1 parent = 14 top-level rows; 12 fit, 2 fold.
    expect(collapsed.more).toBe(14 - MAX_VISIBLE);
    expect(collapsed.running).toBe(14);

    const onlyFamily = buildView(
      [
        row(parent, { label: "父", hasActiveRun: true }),
        ...Array.from({ length: 11 }, (_, i) =>
          row(`agent:project:parent:subagent:${i}`, { hasActiveRun: true, spawnedBy: parent }),
        ),
      ],
      emptyBag(now),
      now,
    );
    expect(onlyFamily.rows.length).toBe(1);
    expect(onlyFamily.rows[0].childCount).toBe(11);
    expect(onlyFamily.rows[0].children.length).toBe(10);
    expect(onlyFamily.rows[0].childMore).toBe(1);
    expect(onlyFamily.rows[0].childHint).toMatch(/另有 11 个分身在跑/);
  });

  it("allRows returns the full active list without folding", () => {
    const now = 1_000_000;
    const liveBag = emptyBag(now);
    const sessions = Array.from({ length: 15 }, (_, i) =>
      row(`agent:main:r${i}`, { hasActiveRun: true }),
    );
    const collapsed = buildView(sessions, liveBag, now);
    expect(collapsed.rows.length).toBe(12);
    expect(collapsed.more).toBe(3);
    const expanded = buildView(sessions, liveBag, now, { allRows: true });
    expect(expanded.rows.length).toBe(15);
    expect(expanded.more).toBe(0);
  });

  it("honours expandedParents for the expanded flag", () => {
    const now = 1_000_000;
    const liveBag = emptyBag(now);
    const view = buildView([row("agent:main:a", { hasActiveRun: true })], liveBag, now, {
      expandedParents: new Set(["agent:main:a"]),
    });
    expect(view.rows[0].expanded).toBe(true);
  });

  it("keeps at most five recent done rows", () => {
    const now = 1_000_000;
    const liveBag = emptyBag(now);
    const sessions = Array.from({ length: 7 }, (_, i) =>
      row(`agent:main:d${i}`, { updatedAt: now - i * 1000 }),
    );
    const view = buildView(sessions, liveBag, now);
    expect(view.recent.length).toBe(MAX_DONE);
  });
});

describe("session board lifecycle", () => {
  it.each([true, false])(
    "keeps the latest successful list when refresh succeeds=%s",
    async (ok) => {
      const clk = clock();
      let finish!: (value: unknown) => void;
      const pending = new Promise((resolve) => {
        finish = resolve;
      });
      const gw = mockGw([row("agent:main:new", { hasActiveRun: true })]);
      let calls = 0;
      const board = createSessionBoard({
        ...clk,
        gwRequest: async (method) => {
          if (method === "sessions.list") {
            if (++calls === 1) {
              return pending;
            }
            if (!ok) {
              throw new Error("refresh failed");
            }
          }
          return gw(method);
        },
      });
      const initial = board.start();
      board.requestList();
      clk.tick(1000);
      await settle();
      expect(calls).toBe(2);
      finish({ sessions: [row("agent:main:old", { hasActiveRun: true })] });
      await initial;
      expect(board.view().rows[0]?.key).toBe(ok ? "agent:main:new" : "agent:main:old");
      board.dispose();
    },
  );

  it.each(["reconnect", "reopen"])("ignores a previous list after %s", async (mode) => {
    const clk = clock();
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const gw = mockGw([row("agent:main:new", { hasActiveRun: true })]);
    let first = true;
    const board = createSessionBoard({
      ...clk,
      gwRequest: async (method) => {
        if (first && method === "sessions.list") {
          first = false;
          return pending;
        }
        return gw(method);
      },
    });
    const initial = board.start();
    if (mode === "reconnect") {
      board.handleLost();
      await board.handleReady();
    } else {
      board.stop();
      await board.start();
    }
    finish({ sessions: [row("agent:main:old", { hasActiveRun: true })] });
    await initial;
    expect(board.view().rows[0]?.key).toBe("agent:main:new");
    board.dispose();
  });

  it.each(["exec", "plugin"])(
    "does not revive a stale %s approval on reconnect",
    async (source) => {
      const key = "agent:main:a";
      let finish!: (value: unknown) => void;
      const pending = new Promise((resolve) => {
        finish = resolve;
      });
      const gw = mockGw([row(key, { hasActiveRun: true })]);
      const board = createSessionBoard({
        ...clock(),
        gwRequest: async (method) => (method === source + ".approval.list" ? pending : gw(method)),
      });
      const initial = board.start();
      await settle();
      board.handleLost();
      await board.handleReady();
      finish([{ id: "old", sessionKey: key, request: { command: "old" } }]);
      await initial;
      expect(board.view().rows[0]?.state).toBe("run");
      board.dispose();
    },
  );

  it("drops approvals resolved while the board was closed and reads the current ones", async () => {
    const key = "agent:main:a";
    const { board, gw } = setup([row(key, { hasActiveRun: true })]);
    gw.execApprovals = [{ id: "old", sessionKey: key, command: "old" }];
    await board.start();
    expect(board.view().rows[0].state).toBe("ask");
    board.stop();
    gw.execApprovals = [];
    await board.start();
    expect(board.view().rows[0].state).toBe("run");
    board.stop();
    gw.pluginApprovals = [{ id: "current", sessionKey: key, command: "current" }];
    await board.start();
    expect(board.view().rows[0].doing).toBe("等你确认：current");
    board.dispose();
  });

  it.each(["exec", "plugin"])(
    "keeps live changes ahead of a delayed %s approval list",
    async (source) => {
      const sessionKeys = ["resolved", "replaced", "unrelated", "by-key"].map(
        (name) => "agent:main:" + name,
      );
      const gw = mockGw(sessionKeys.map((key) => row(key, { hasActiveRun: true })));
      let finish!: (value: unknown[]) => void;
      const pending = new Promise<unknown[]>((resolve) => {
        finish = resolve;
      });
      const board = createSessionBoard({
        ...clock(),
        gwRequest: async (method) => (method === source + ".approval.list" ? pending : gw(method)),
      });
      const opening = board.start();
      await settle();
      const event = source + ".approval.";
      board.handleGateway({ event: event + "resolved", payload: { id: "old-0" } });
      board.handleGateway({
        event: event + "requested",
        payload: { id: "new", sessionKey: sessionKeys[1], command: "new" },
      });
      board.handleGateway({ event: event + "resolved", payload: { sessionKey: sessionKeys[3] } });
      finish(
        sessionKeys.map((sessionKey, index) => ({
          id: "old-" + index,
          sessionKey,
          command: "listed",
        })),
      );
      await opening;
      const doing = (key: string) => board.view().rows.find((item) => item.key === key)?.doing;
      expect(doing(sessionKeys[0])).toBe("在跑");
      expect(doing(sessionKeys[1])).toBe("等你确认：new");
      expect(doing(sessionKeys[2])).toBe("等你确认：listed");
      expect(doing(sessionKeys[3])).toBe("在跑");
      board.dispose();
    },
  );

  it("reads list and approvals on start; approval requested marks ask, resolved clears it; reconnect wipes doing and waiting", async () => {
    const sessions = [row("agent:main:a", { label: "甲", hasActiveRun: true })];
    const { board, gw, gateway, fire } = setup(sessions);
    gw.execApprovals = [
      { id: "pre-1", sessionKey: "agent:main:a", request: { command: "rm stale" } },
    ];
    await board.start();
    expect(gw.listCalls().length).toBe(1);
    expect(gw.listCalls()[0].params).toEqual({ limit: 200, includeLastMessage: true });
    expect(gw.calls.some((c) => c.method === "exec.approval.list")).toBe(true);
    expect(gw.calls.some((c) => c.method === "plugin.approval.list")).toBe(true);
    expect(board.view().rows[0].doing).toBe("等你确认：rm stale");
    expect(board.view().rows[0].state).toBe("ask");
    gateway("exec.approval.resolved", { id: "pre-1", sessionKey: "agent:main:a" });
    expect(board.view().rows[0].doing).toBe("在跑");
    expect(board.view().rows[0].state).toBe("run");
    gateway("exec.approval.requested", {
      id: "n2",
      sessionKey: "agent:main:a",
      request: { command: "ls docs" },
    });
    expect(board.view().rows[0].doing).toBe("等你确认：ls docs");
    gateway("agent", { stream: "tool", sessionKey: "agent:main:a", data: { name: "read" } });
    expect(board.view().rows[0].doing).toBe("等你确认：ls docs");
    expect(board.view().rows[0].tools).toEqual(["读取"]);
    gateway("plugin.approval.resolved", { id: "n2", sessionKey: "agent:main:a" });
    expect(board.view().rows[0].doing).toBe("在用读取");
    const listsBefore = gw.listCalls().length;
    fire("pinkie:sidebar-gateway-lost");
    expect(board.view().offline).toBe(true);
    expect(board.view().rows[0].state).toBe("run");
    expect(board.view().rows[0].doing).toBe("断线前在跑");
    // Counter-example: treating offline as "done" would turn these assertions red.
    gw.sessions = [
      row("agent:main:a", { label: "甲", hasActiveRun: true, lastMessagePreview: "还在" }),
    ];
    await board.handleReady();
    expect(gw.listCalls().length).toBeGreaterThan(listsBefore);
    expect(board.view().offline).toBe(false);
    expect(board.view().rows[0].doing).toBe("在跑");
    board.dispose();
  });

  it("throttles list reads to once per second and ignores tool events for list reads", async () => {
    const { board, gw, gateway, fire, clk } = setup([row("agent:main:a", { hasActiveRun: true })]);
    await board.start();
    const afterOpen = gw.listCalls().length;
    for (let i = 0; i < 10; i += 1) {
      gateway("sessions.changed", { sessionKey: "agent:main:a", reason: "send" });
    }
    expect(gw.listCalls().length).toBe(afterOpen);
    clk.tick(1000);
    await settle();
    expect(gw.listCalls().length).toBe(afterOpen + 1);
    const mid = gw.listCalls().length;
    gateway("agent", { stream: "tool", sessionKey: "agent:main:a", data: { toolName: "read" } });
    clk.tick(1000);
    await settle();
    expect(gw.listCalls().length).toBe(mid);
    fire("laolao:sessions-changed");
    clk.tick(1000);
    await settle();
    expect(gw.listCalls().length).toBe(mid + 1);
    board.dispose();
  });

  it("does not flush a queued list while disconnected or twice on reconnect", async () => {
    const { board, gw, clk } = setup([row("agent:main:a", { hasActiveRun: true })]);
    try {
      await board.start();
      board.requestList();
      board.handleLost();
      const before = gw.listCalls().length;
      clk.tick(1000);
      await settle();
      expect(gw.listCalls()).toHaveLength(before);
      board.requestList();
      clk.tick(1000);
      await settle();
      expect(gw.listCalls()).toHaveLength(before);
      await board.handleReady();
      expect(gw.listCalls()).toHaveLength(before + 1);
      clk.tick(1000);
      await settle();
      expect(gw.listCalls()).toHaveLength(before + 1);
    } finally {
      board.dispose();
    }
  });

  it("arms a 20s watchdog only while running; a closed board sends no requests", async () => {
    const running = [row("agent:main:a", { hasActiveRun: true })];
    const first = setup(running);
    await first.board.start();
    const afterOpen = first.gw.listCalls().length;
    first.clk.tick(19_000);
    await settle();
    expect(first.gw.listCalls().length).toBe(afterOpen);
    first.clk.tick(1_000);
    await settle();
    expect(first.gw.listCalls().length).toBe(afterOpen + 1);
    first.board.dispose();

    const idle = setup([row("agent:main:b", { label: "闲", updatedAt: 1_000_000 })]);
    await idle.board.start();
    const idleAfter = idle.gw.listCalls().length;
    idle.clk.tick(30_000);
    await settle();
    expect(idle.gw.listCalls().length).toBe(idleAfter);
    idle.board.dispose();

    const closed = setup(running);
    closed.fire("laolao:sessions-changed");
    closed.gateway("sessions.changed", { sessionKey: "agent:main:a", reason: "send" });
    closed.clk.tick(30_000);
    await settle();
    expect(closed.gw.calls.length).toBe(0);
    closed.board.dispose();
  });

  it("merges sessions.changed snapshots immediately; pre-open runs show estimated elapsed", async () => {
    const startedAt = 900_000;
    const { board, gw, gateway } = setup([
      row("agent:main:a", { label: "甲", hasActiveRun: true, startedAt, updatedAt: 990_000 }),
    ]);
    await board.start();
    const first = board.view().rows[0];
    expect(first.since).toBe(startedAt);
    expect(first.sinceEstimated).toBe(true);
    expect(first.elapsed).toMatch(/^至少 /);
    gateway("sessions.changed", {
      sessionKey: "agent:main:b",
      reason: "send",
      key: "agent:main:b",
      hasActiveRun: true,
      status: "running",
      startedAt: 1_000_000,
      label: "乙",
    });
    expect(keys(board.view())).toContain("agent:main:b");
    gateway("agent", {
      stream: "lifecycle",
      sessionKey: "agent:main:a",
      data: { phase: "start", startedAt: 1_000_000 },
    });
    const after = board.view().rows.find((r) => r.key === "agent:main:a");
    expect(after).toBeTruthy();
    expect(after?.since).toBe(1_000_000);
    expect(after?.sinceEstimated).toBe(false);
    expect(after?.estimated).toBe(false);
    expect(after?.elapsed).toBeTruthy();
    expect(after?.elapsed.startsWith("至少 ")).toBe(false);
    expect(formatElapsed(130_000, false)).toBe("2 分 10 秒");
    expect(formatElapsed(130_000, true)).toBe("至少 2 分钟");
    expect(gw.calls.length).toBeGreaterThan(0);
    board.dispose();
  });

  it("labels titles and modes; opens rows natively; reads usage only on demand", async () => {
    expect(titleOf({})).toBe("新会话");
    expect(titleOf({ derivedTitle: "派生" })).toBe("派生");
    expect(titleOf({ displayName: "显示", derivedTitle: "派生" })).toBe("显示");
    expect(titleOf({ label: "标签", displayName: "显示" })).toBe("标签");
    expect(modeOf("agent:main:x")).toBe("chat");
    expect(modeLabel("agent:project:x")).toBe("项目");
    expect(modeLabel("agent:thinking:x")).toBe("想法");
    expect(modeLabel("agent:learning:x")).toBe("学习");
    expect(modeLabel("agent:unrestricted:x")).toBe("无限制");
    expect(modeLabel("agent:metre:x")).toBe("Metre");
    expect(modeLabel("agent:main:x")).toBe("唠嗑");

    const opened: string[] = [];
    const clk = clock();
    const gw = mockGw([row("agent:main:a", { hasActiveRun: true })]);
    const board = createSessionBoard({
      now: clk.now,
      setTimeout: clk.setTimeout.bind(clk),
      clearTimeout: clk.clearTimeout.bind(clk),
      gwRequest: gw,
      target: new EventTarget() as unknown as EventTarget,
      nativeBridge: { openSession: (key: string) => opened.push(key) },
    });
    await board.start();
    board.open("agent:main:a");
    expect(opened).toEqual(["agent:main:a"]);
    expect(gw.calls.filter((c) => c.method === "sessions.usage").length).toBe(0);
    const billed = await board.usage("agent:main:a");
    expect(gw.calls.filter((c) => c.method === "sessions.usage").length).toBe(1);
    expect(gw.calls.find((c) => c.method === "sessions.usage")?.params).toEqual({
      key: "agent:main:a",
    });
    expect(billed).toEqual({ cost: 1 });
    board.dispose();
  });

  it("subscribe fires on changes and stops after unsubscribe; view shape is stable", async () => {
    const { board, gateway, gw } = setup([row("agent:main:a", { hasActiveRun: true })]);
    expect(Object.keys(board.view()).toSorted()).toEqual(
      ["more", "offline", "recent", "rows", "running"].toSorted(),
    );
    const views: SessionBoardView[] = [];
    const unsub = board.subscribe((next) => views.push(next));
    await board.start();
    expect(views.length).toBeGreaterThanOrEqual(1);
    expect(views.at(-1)?.rows[0].state).toBe("run");
    const mid = views.length;
    gateway("exec.approval.requested", {
      id: "x",
      sessionKey: "agent:main:a",
      request: { command: "ls" },
    });
    expect(views.length).toBeGreaterThan(mid);
    expect(views.at(-1)?.rows[0].state).toBe("ask");
    unsub();
    const after = views.length;
    gateway("exec.approval.resolved", { id: "x", sessionKey: "agent:main:a" });
    expect(views.length).toBe(after);
    expect(gw.calls.filter((c) => c.method === "sessions.usage").length).toBe(0);
    board.dispose();
  });

  it("start/stop toggles isOpen and the board reopens cleanly", async () => {
    const { board } = setup([row("agent:main:a", { hasActiveRun: true })]);
    expect(board.isOpen()).toBe(false);
    await board.start();
    expect(board.isOpen()).toBe(true);
    board.stop();
    expect(board.isOpen()).toBe(false);
    await board.start();
    expect(board.isOpen()).toBe(true);
    board.dispose();
  });

  it("toggleChildren flips the expanded flag and notifies subscribers", async () => {
    const { board } = setup([
      row("agent:main:a", { hasActiveRun: true }),
      row("agent:main:a:subagent:1", { hasActiveRun: true, spawnedBy: "agent:main:a" }),
    ]);
    await board.start();
    expect(board.view().rows[0].expanded).toBe(false);
    const toggled = board.toggleChildren("agent:main:a");
    expect(toggled.rows[0].expanded).toBe(true);
    const back = board.toggleChildren("agent:main:a");
    expect(back.rows[0].expanded).toBe(false);
    board.dispose();
  });

  it("keeps the old list and never leaks an unhandled rejection when sessions.list fails", async () => {
    const leaked: unknown[] = [];
    const onLeak = (reason: unknown) => leaked.push(reason);
    process.on("unhandledRejection", onLeak);

    const clk = clock();
    const target = new EventTarget();
    let fail = false;
    let listCalls = 0;
    const gw = async (method: string): Promise<unknown> => {
      if (method === "sessions.list") {
        listCalls += 1;
        if (fail) {
          throw new Error("网关断了");
        }
        return {
          sessions: [
            {
              key: "agent:main:a",
              label: "甲",
              hasActiveRun: true,
              status: "",
              updatedAt: 1_000_000,
            },
          ],
        };
      }
      return [];
    };
    const board = createSessionBoard({
      now: clk.now,
      setTimeout: clk.setTimeout.bind(clk),
      clearTimeout: clk.clearTimeout.bind(clk),
      gwRequest: gw,
      target: target as unknown as EventTarget,
    });
    try {
      await board.start();
      expect(board.view().rows[0]?.key).toBe("agent:main:a");

      fail = true;
      const before = listCalls;
      // 1) throttle expired: sessions.changed reads immediately.
      clk.tick(1500);
      target.dispatchEvent(new CustomEvent("laolao:sessions-changed"));
      await settle();
      // 2) inside the throttle window: queued, then the timer reads.
      target.dispatchEvent(new CustomEvent("laolao:sessions-changed"));
      clk.tick(1000);
      await settle();
      // 3) watchdog: running session, 20s without events.
      clk.tick(20_000);
      await settle();
      // 4) gateway reconnect.
      target.dispatchEvent(new CustomEvent("pinkie:sidebar-gateway-ready"));
      await settle();

      expect(listCalls - before).toBeGreaterThanOrEqual(4);
      expect(leaked.map((e) => (e as Error)?.message || String(e))).toEqual([]);
      expect(board.view().rows[0]?.key).toBe("agent:main:a");
    } finally {
      process.off("unhandledRejection", onLeak);
      board.dispose();
    }
  });

  it("refreshBadge counts non-subagent running sessions and throttles reads", async () => {
    const gw = mockGw([
      row("agent:main:a", { hasActiveRun: true }),
      row("agent:main:b", { status: "queued" }),
      row("agent:main:c", { status: "running" }),
      row("agent:main:a:subagent:1", { hasActiveRun: true, spawnedBy: "agent:main:a" }),
      row("agent:main:idle", { status: "done" }),
    ]);
    const clk = clock();
    const board = createSessionBoard({
      now: clk.now,
      setTimeout: clk.setTimeout.bind(clk),
      clearTimeout: clk.clearTimeout.bind(clk),
      gwRequest: gw,
      target: null,
    });
    expect(await board.refreshBadge()).toBe(3);
    expect(gw.listCalls().length).toBe(1);
    // Inside the 5s badge window the source layer returns the cached badge count (default 0).
    expect(await board.refreshBadge()).toBe(0);
    expect(gw.listCalls().length).toBe(1);
    clk.tick(5000);
    expect(await board.refreshBadge()).toBe(3);
    expect(gw.listCalls().length).toBe(2);
    board.dispose();
  });
});
