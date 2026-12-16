import { describe as suite, expect, it } from "vitest";
import { describe, summary, voiceState } from "./backstage.js";
import type { Cell, DescribeInput, VoiceEntry } from "./backstage.js";

const page = (busy: boolean, writing = false) => ({ busy, writing });

suite("describe", () => {
  it("gw cell: unknown connection", () => {
    const r = describe({
      conn: null,
      status: null,
      page: page(false),
      queue: 0,
      engines: null,
      voices: [],
      since: 0,
      now: 0,
    });
    const gw = r.cells.find((c) => c.id === "gw")!;
    expect(gw.tone).toBe("off");
    expect(gw.full).toBe("网关 还不知道");
    expect(gw.short).toBe("网关 —");
    expect(gw.title).toBe(gw.full);
  });

  it("gw cell: online", () => {
    const r = describe(baseInput({ conn: { online: true } }));
    const gw = r.cells.find((c) => c.id === "gw")!;
    expect(gw.tone).toBe("ok");
    expect(gw.full).toBe("网关 连着");
  });

  it("gw cell: offline, mid-reconnect attempt", () => {
    const r = describe(baseInput({ conn: { online: false, attempt: 3 } }));
    const gw = r.cells.find((c) => c.id === "gw")!;
    expect(gw.tone).toBe("wait");
    expect(gw.full).toBe("网关 重连中 · 第 3 次");
    expect(gw.short).toBe("网关 重连 3");
  });

  it("gw cell: offline, no reconnect attempt yet", () => {
    const r = describe(baseInput({ conn: { online: false, attempt: 0 } }));
    const gw = r.cells.find((c) => c.id === "gw")!;
    expect(gw.tone).toBe("fail");
    expect(gw.full).toBe("网关 断了");
  });

  it("run cell: backend status unknown yet", () => {
    const r = describe(baseInput({ status: null, page: page(false) }));
    const run = r.cells.find((c) => c.id === "run")!;
    expect(run.tone).toBe("off");
    expect(run.full).toBe("本轮 后台还没回话 · 页面停着");
    expect(run.short).toBe("本轮 —");
  });

  it("run cell: backend and page agree, both idle", () => {
    const r = describe(baseInput({ status: { active: false }, page: page(false) }));
    const run = r.cells.find((c) => c.id === "run")!;
    expect(run.tone).toBe("ok");
    expect(run.full).toBe("本轮 后台空闲 · 页面停着");
    expect(run.short).toBe("本轮 空闲");
  });

  it("run cell: backend running, page writing", () => {
    const r = describe(baseInput({ status: { active: true }, page: page(true, true) }));
    const run = r.cells.find((c) => c.id === "run")!;
    expect(run.tone).toBe("run");
    expect(run.full).toBe("本轮 后台在跑 · 页面在出字");
    expect(run.short).toBe("本轮 出字");
  });

  it("run cell: backend idle but page still shows busy (not writing) -- run tone from page.busy", () => {
    const r = describe(baseInput({ status: { active: false }, page: page(true, false) }));
    const run = r.cells.find((c) => c.id === "run")!;
    expect(run.tone).toBe("run");
    expect(run.short).toBe("本轮 等回复");
  });

  it("run cell: disagreement under the unsync threshold is not flagged", () => {
    const r = describe(
      baseInput({
        status: { active: true },
        page: page(false),
        since: 1000,
        now: 1000 + 2999,
      }),
    );
    const run = r.cells.find((c) => c.id === "run")!;
    expect(r.unsynced).toBe(false);
    expect(run.sync).toBeUndefined();
  });

  it("run cell: disagreement at/after the unsync threshold is flagged, with a sync action", () => {
    const r = describe(
      baseInput({
        status: { active: true },
        page: page(false),
        since: 1000,
        now: 1000 + 3000,
      }),
    );
    const run = r.cells.find((c) => c.id === "run")!;
    expect(r.unsynced).toBe(true);
    expect(run.tone).toBe("fail");
    expect(run.sync).toBe(true);
    expect(run.full).toBe("不同步 · 后台在跑 · 页面停着");
  });

  it("run cell: disagreement is not flagged while the gateway is known offline", () => {
    const r = describe(
      baseInput({
        conn: { online: false, attempt: 0 },
        status: { active: true },
        page: page(false),
        since: 1000,
        now: 1000 + 5000,
      }),
    );
    expect(r.unsynced).toBe(false);
  });

  it("run cell: aligned window takes priority over the plain in-sync text", () => {
    const r = describe(baseInput({ status: { active: false }, page: page(false), aligned: true }));
    const run = r.cells.find((c) => c.id === "run")!;
    expect(run.tone).toBe("ok");
    expect(run.full).toBe("本轮 已和后台对齐");
    expect(run.short).toBe("本轮 已对齐");
  });

  it.each([
    ["the backend has not answered", { status: null }],
    ["backend activity is unknown", { status: {} }],
    ["the connection is unknown", { conn: null }],
    ["the connection is offline", { conn: { online: false } }],
    ["the backend starts again", { status: { active: true }, since: 1000 }],
    ["the page becomes busy again", { page: page(true), since: 1000 }],
  ] as const)("run cell: a recent alignment is no longer valid when %s", (_, changes) => {
    const input = baseInput({ ...changes, now: 1300 });
    const result = describe({ ...input, aligned: true });
    const run = result.cells.find((c) => c.id === "run")!;
    expect(run.full).not.toContain("对齐");
    expect(run).toEqual(describe(input).cells.find((c) => c.id === "run"));
    expect(result.unsynced).toBe(false);
  });

  it("run cell: still confirms alignment when the page catches up to an active run", () => {
    const result = describe(
      baseInput({ status: { active: true }, page: page(true), aligned: true }),
    );
    expect(result.cells.find((c) => c.id === "run")).toMatchObject({
      tone: "ok",
      full: "本轮 已和后台对齐",
      short: "本轮 已对齐",
    });
  });

  it("run cell: an unsynced state overrides an aligned flag", () => {
    const r = describe(
      baseInput({
        status: { active: true },
        page: page(false),
        since: 1000,
        now: 1000 + 3000,
        aligned: true,
      }),
    );
    expect(r.unsynced).toBe(true);
    const run = r.cells.find((c) => c.id === "run")!;
    expect(run.tone).toBe("fail");
  });

  it("queue cell: empty vs non-empty", () => {
    const empty = describe(baseInput({ queue: 0 })).cells.find((c) => c.id === "queue")!;
    expect(empty.tone).toBe("off");
    expect(empty.full).toBe("排队 0");
    const busy = describe(baseInput({ queue: 4 })).cells.find((c) => c.id === "queue")!;
    expect(busy.tone).toBe("wait");
    expect(busy.full).toBe("排队 4");
  });

  it("engines cell: unknown, disabled, enabled-but-not-running, enabled-and-running", () => {
    const unknown = describe(baseInput({ engines: null })).cells.find((c) => c.id === "eng")!;
    expect(unknown).toMatchObject({ tone: "off", full: "引擎 还不知道" });

    const disabled = describe(baseInput({ engines: { enabled: false } })).cells.find(
      (c) => c.id === "eng",
    )!;
    expect(disabled).toMatchObject({ tone: "off", full: "引擎 关" });

    const notRunning = describe(
      baseInput({ engines: { enabled: true, running: false } }),
    ).cells.find((c) => c.id === "eng")!;
    expect(notRunning).toMatchObject({ tone: "wait", full: "引擎 开 · 服务没在跑" });

    const running = describe(baseInput({ engines: { enabled: true, running: true } })).cells.find(
      (c) => c.id === "eng",
    )!;
    expect(running).toMatchObject({ tone: "ok", full: "引擎 开" });
  });

  it("engines cell: voices present take priority over the `engines` availability flag, and set pop", () => {
    const voices: VoiceEntry[] = [{ tone: "run" }, { tone: "run" }];
    const r = describe(baseInput({ engines: { enabled: false }, voices }));
    const eng = r.cells.find((c) => c.id === "eng")!;
    expect(eng.tone).toBe("run");
    expect(eng.pop).toBe(true);
    expect(eng.full).toBe("引擎 2 · 2 在跑");
    expect(eng.short).toBe("引擎 2 · 2 在跑");
  });

  it("engines cell: voice tone priority is fail > wait > run, both fail and wait kept when both present", () => {
    const voices: VoiceEntry[] = [
      { tone: "fail" },
      { tone: "wait" },
      { tone: "run" },
      { tone: "done" },
    ];
    const eng = describe(baseInput({ voices })).cells.find((c) => c.id === "eng")!;
    expect(eng.tone).toBe("fail");
    expect(eng.full).toBe("引擎 4 · 1 失败 · 1 等你");
    // short keeps both bits when fail and wait are both present
    expect(eng.short).toBe("引擎 4 · 1 失败 · 1 等你");
  });

  it("engines cell: short keeps only the single most severe bit when fail/wait aren't both present", () => {
    const voices: VoiceEntry[] = [{ tone: "wait" }, { tone: "run" }];
    const eng = describe(baseInput({ voices })).cells.find((c) => c.id === "eng")!;
    expect(eng.tone).toBe("wait");
    expect(eng.full).toBe("引擎 2 · 1 等你 · 1 在跑");
    expect(eng.short).toBe("引擎 2 · 1 等你");
  });

  it("engines cell: all voices done reads as fully handed back", () => {
    const voices: VoiceEntry[] = [{ tone: "done" }, { tone: "done" }];
    const eng = describe(baseInput({ voices })).cells.find((c) => c.id === "eng")!;
    expect(eng.tone).toBe("ok");
    expect(eng.full).toBe("引擎 2 · 全部交回");
  });
});

function baseInput(overrides: Partial<DescribeInput> = {}): DescribeInput {
  return {
    conn: { online: true },
    status: { active: false },
    page: page(false),
    queue: 0,
    engines: null,
    voices: [],
    since: 0,
    now: 0,
    ...overrides,
  };
}

function cellSet(overrides: Partial<Record<Cell["id"], Partial<Cell>>> = {}): Cell[] {
  const defaults: Record<Cell["id"], Cell> = {
    gw: { id: "gw", tone: "ok", full: "网关 连着", short: "网关 连着", title: "网关 连着" },
    run: {
      id: "run",
      tone: "ok",
      full: "本轮 后台空闲 · 页面停着",
      short: "本轮 空闲",
      title: "本轮 后台空闲 · 页面停着",
    },
    queue: { id: "queue", tone: "off", full: "排队 0", short: "排队 0", title: "排队 0" },
    eng: { id: "eng", tone: "off", full: "引擎 还不知道", short: "引擎 —", title: "引擎 还不知道" },
  };
  return (Object.keys(defaults) as Cell["id"][]).map((id) =>
    Object.assign({}, defaults[id], overrides[id]),
  );
}

suite("summary", () => {
  it("gateway offline wins over everything else", () => {
    const cells = cellSet({
      gw: { tone: "fail", short: "网关 断了" },
      queue: { tone: "wait", short: "排队 2" },
    });
    const s = summary({
      conn: { online: false },
      cells,
      unsynced: false,
      voices: [{ tone: "run" }],
    });
    expect(s).toEqual({ tone: "fail", text: "网关 断了" });
  });

  it("an unsynced run beats voice/queue state", () => {
    const cells = cellSet({ queue: { tone: "wait" } });
    const s = summary({
      conn: { online: true },
      cells,
      unsynced: true,
      voices: [{ tone: "fail" }],
    });
    expect(s).toEqual({ tone: "fail", text: "不同步 · 同步" });
  });

  it("a failed voice beats a waiting voice, the queue, and a running voice", () => {
    const cells = cellSet({ queue: { tone: "wait" } });
    const voices: VoiceEntry[] = [{ tone: "fail" }, { tone: "wait" }, { tone: "run" }];
    const s = summary({ conn: { online: true }, cells, unsynced: false, voices });
    expect(s).toEqual({ tone: "fail", text: "引擎 1 失败" });
  });

  it("a waiting voice beats the queue and a running voice", () => {
    const cells = cellSet({ queue: { tone: "wait" } });
    const voices: VoiceEntry[] = [{ tone: "wait" }, { tone: "run" }];
    const s = summary({ conn: { online: true }, cells, unsynced: false, voices });
    expect(s).toEqual({ tone: "wait", text: "引擎 1 等你" });
  });

  it("a non-empty queue beats a running voice", () => {
    const cells = cellSet({ queue: { tone: "wait", short: "排队 3" } });
    const voices: VoiceEntry[] = [{ tone: "run" }];
    const s = summary({ conn: { online: true }, cells, unsynced: false, voices });
    expect(s).toEqual({ tone: "wait", text: "排队 3" });
  });

  it("a running voice is reported when nothing more urgent is present", () => {
    const cells = cellSet();
    const voices: VoiceEntry[] = [{ tone: "run" }, { tone: "run" }];
    const s = summary({ conn: { online: true }, cells, unsynced: false, voices });
    expect(s).toEqual({ tone: "run", text: "引擎 2 在跑" });
  });

  it("falls back to an empty idle summary, toned by whether the gateway is known online", () => {
    const cells = cellSet();
    expect(summary({ conn: { online: true }, cells, unsynced: false, voices: [] })).toEqual({
      tone: "ok",
      text: "",
    });
    expect(summary({ conn: null, cells, unsynced: false, voices: [] })).toEqual({
      tone: "off",
      text: "",
    });
  });

  it("throws if given a cell set missing the gw/queue cells it depends on", () => {
    expect(() => summary({ conn: null, cells: [], unsynced: false, voices: [] })).toThrow();
  });
});

suite("voiceState", () => {
  it("an explicit fail state wins regardless of status", () => {
    expect(voiceState({ state: "fail", status: "running" })).toBe("fail");
  });

  it("a fail/error/abort status is classified as fail", () => {
    expect(voiceState({ status: "failed" })).toBe("fail");
    expect(voiceState({ status: "error: boom" })).toBe("fail");
    expect(voiceState({ status: "aborted" })).toBe("fail");
  });

  it("an explicit run state, or a running status, is classified as run", () => {
    expect(voiceState({ state: "run" })).toBe("run");
    expect(voiceState({ status: "running" })).toBe("run");
  });

  it("an explicit done state, or a done/complete/ok/idle/ended status, is classified as done", () => {
    expect(voiceState({ state: "done" })).toBe("done");
    for (const status of ["done", "complete", "ok", "idle", "ended"]) {
      expect(voiceState({ status })).toBe("done");
    }
  });

  it("anything unrecognized defaults to waiting on you", () => {
    expect(voiceState({})).toBe("wait");
    expect(voiceState({ state: "queued", status: "" })).toBe("wait");
  });
});
