/* @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDeferred } from "../../../../src/test-utils/deferred.js";
import { startSessionCards, offerSessionCards } from "./session-card-runtime.ts";
import type { Card } from "./session-card-view.ts";

const key = "agent:main:test";
const proposal: Card = {
  id: "p",
  kind: "proposal",
  state: "pending",
  title: "整理",
  summary: "提要",
  anchor: { entryId: "real" },
};
const report: Card = {
  id: "r",
  kind: "report",
  state: "started",
  title: "回报",
  text: "## 标题\n- **完成**\n<img src=x>",
  childKey: "agent:project:child",
};
const manage: Card = {
  id: "m",
  kind: "manage",
  state: "pending",
  target: "agent:main:other",
  actionName: "归档",
  targetTitle: "旧项目",
};
let cards: Card[], stop: () => void;
const crew = { clear: vi.fn(), render: vi.fn() };
const fork = vi.fn();
const rpc = vi.fn(
  async (method: string, _params: Record<string, unknown>, _timeout?: number): Promise<unknown> => {
    switch (method) {
      case "pinkie.session.cards":
        return { cards: structuredClone(cards) };
      case "pinkie.session.manage.cards":
        return { cards: [] };
      case "sessions.list":
        return { sessions: [{ key: "worker", label: "本地" }, { key: "agent:main:subagent:1" }] };
      case "pinkie.session.lineage":
        return {
          states: { worker: { phase: "waiting" } },
          children: { worker: { parentKey: key }, "agent:main:subagent:1": { parentKey: key } },
          away: { [report.childKey!]: { mode: "project", parentKey: key } },
        };
      case "pinkie.session.manage.confirm":
        return { card: { ...manage, state: "done" } };
      case "pinkie.session.card.act":
        return { ...proposal, state: "started" };
      case "pinkie.session.card.get":
        return { card: { prompt: "完整内容" } };
      default:
        throw new Error(method);
    }
  },
);
const advance = async (ms = 35) => {
  await vi.advanceTimersByTimeAsync(ms);
};
const select = async (id: string) => {
  history.replaceState(null, "", "/chat?session=" + id);
  window.dispatchEvent(new Event("pinkie:session-selected"));
  await advance();
};
const buttons = () => [...document.querySelectorAll("button")];
function click(text: string) {
  const button = buttons().find((b) => b.textContent === text);
  expect(button).toBeDefined();
  button!.click();
}
const get = (selector: string) => document.querySelector<HTMLElement>(selector);
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  rpc.mockReset();
  cards = [proposal, report];
  document.body.innerHTML =
    '<openclaw-chat-pane><div class="chat-thread-inner"><div class="chat-group assistant"><div class="chat-bubble" data-message-id="msg:ui"></div><div class="chat-group-footer"></div></div><div class="chat-group"></div></div><div class="agent-chat__composer-shell"></div></openclaw-chat-pane>';
  Object.assign(get("openclaw-chat-pane")!, {
    state: { sessionKey: key, chatMessages: [{ id: "ui", __openclaw: { id: "real" } }] },
  });
  history.replaceState(null, "", "/chat");
  vi.stubGlobal("__laolaoSidebar", { gwRequest: rpc, openChildSessionDialog: fork });
  vi.stubGlobal("PinkieCrew", crew);
  stop = startSessionCards();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
});
it("anchors by real history id, preserves report markup as text, and resolves crew across modes", async () => {
  await advance();
  expect(
    get(".chat-group")?.nextElementSibling?.querySelector("section")?.dataset.sessionCard,
  ).toBe("p");
  expect(crew.render).toHaveBeenCalledWith(
    get(".agent-chat__composer-shell"),
    [
      { key: "worker", title: "本地", mode: "chat", status: "waiting" },
      { key: report.childKey, mode: "project", status: "done" },
    ],
    key,
  );
  click("展开全文");
  expect(get("h4")?.textContent).toBe("标题");
  expect(get("li strong")?.textContent).toBe("完成");
  expect(get("img")).toBeNull();
  const open = vi.fn();
  window.addEventListener("pinkie:open-session-in-mode", open, { once: true });
  get("a")!.click();
  expect(open.mock.calls[0][0].detail.sessionKey).toBe(report.childKey);
  click("从这里分出去");
  expect(fork).toHaveBeenCalledWith(key, "当前会话", {
    fromMessage: true,
    forkAt: "real",
    returnFocus: get(".pinkie-fork-action"),
  });
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  window.dispatchEvent(new Event("resize"));
  await advance();
  expect(get(".chat-bubble .pinkie-fork-action")).toBeTruthy();
  expect(get(".chat-group-footer .pinkie-fork-action")).toBeNull();
});
it("revokes stale action entry points and resolves the current sidebar owner at click time", async () => {
  await advance();
  const button = get(".pinkie-fork-action")!;
  expect(button).not.toBeNull();
  const replacement = vi.fn();
  vi.stubGlobal("__laolaoSidebar", { gwRequest: rpc, openChildSessionDialog: replacement });
  button.click();
  expect(fork).not.toHaveBeenCalled();
  expect(replacement).toHaveBeenCalledOnce();
  vi.stubGlobal("__laolaoSidebar", { gwRequest: rpc });
  window.dispatchEvent(new Event("resize"));
  await advance();
  expect(get(".pinkie-fork-action")).toBeNull();
});
it("coalesces updates, keeps unchanged buttons live and ignores duplicate clicks", async () => {
  await advance();
  const first = get(".pinkie-session-card__primary")!;
  for (let i = 0; i < 3; i++) {
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { event: "chat", payload: { sessionKey: key, state: "final" } },
      }),
    );
  }
  await advance(240);
  expect(rpc.mock.calls.filter(([m]) => m === "pinkie.session.cards")).toHaveLength(2);
  expect(get(".pinkie-session-card__primary")).toBe(first);
  first.click();
  first.click();
  await advance();
  expect(rpc.mock.calls.filter(([m]) => m === "pinkie.session.card.act")).toEqual([
    ["pinkie.session.card.act", { key, id: "p", action: "start" }, 45000],
  ]);
  expect(get(".pinkie-session-decisions")).toBeNull();
});
it("handles nested manage results, role previews, retry and direct decisions", async () => {
  cards = [manage, { ...proposal, id: "d", kind: "metre-role-draft", metreRoleId: "writer" }];
  await advance();
  expect(get(".pinkie-session-decisions")?.textContent).toContain("2 件");
  click("确认归档");
  await advance();
  expect(get('[data-session-card="m"]')?.textContent).toContain("已执行");
  rpc.mockRejectedValueOnce(new Error("暂不可用"));
  click("看完整草稿 ⌄");
  await advance();
  expect(get(".pinkie-session-card__error")?.textContent).toBe("暂不可用");
  click("看完整草稿 ⌄");
  await advance();
  expect(get("pre")?.textContent).toBe("完整内容");
  rpc.mockResolvedValueOnce({ ...cards[1], state: "adopted" });
  click("采用");
  await advance();
  expect(get('[data-session-card="d"]')?.textContent).toContain("已采用");
});
it("discards late prompt and action results even when returning to the same session", async () => {
  await advance();
  const prompt = createDeferred<unknown>(),
    act = createDeferred<unknown>();
  rpc.mockReturnValueOnce(prompt.promise);
  click("看完整简报 ⌄");
  rpc.mockReturnValueOnce(act.promise);
  click("开始");
  await select("agent:main:subagent:1");
  expect(get(".pinkie-session-cards")).toBeNull();
  expect(get("[data-pinkie-session-readonly]")).toBeTruthy();
  await select(key);
  prompt.resolve({ card: { prompt: "不应显示" } });
  act.resolve({ ...proposal, state: "started" });
  await advance();
  expect(document.body.textContent).not.toContain("不应显示");
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("pending");
});
it("expires a pending card without a gateway event and stops all work on disposal", async () => {
  cards = [{ ...proposal, expiresAt: Date.now() + 500 }];
  await advance();
  expect(get(".pinkie-session-decisions")).toBeTruthy();
  await advance(510);
  expect(get('[data-state="expired"]')).toBeTruthy();
  window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
  stop();
  stop();
  await advance(400);
  expect(rpc).toHaveBeenCalledTimes(4);
  expect(get("section")).toBeNull();
});
it("keeps multiple unanchored panels stationary across repeated paints", async () => {
  cards = [report, manage];
  await advance();
  const thread = get(".chat-thread-inner")!;
  const insert = vi.spyOn(thread, "insertBefore");
  const append = vi.spyOn(thread, "append");
  window.dispatchEvent(new Event("resize"));
  await advance(150);
  expect(insert).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
});
it("starts native cards without a Product script or handshake and does not start twice", async () => {
  stop();
  rpc.mockClear();
  const dispose = offerSessionCards();
  await advance(250);
  expect(get('[data-session-card="p"]')).toBeTruthy();
  const hit = get('[data-session-card="p"]');
  offerSessionCards();
  expect(Reflect.get(window, "__pinkieStartSessionCards")()).toBe(true);
  await advance(250);
  expect(get('[data-session-card="p"]')).toBe(hit);
  expect(document.querySelectorAll('[data-session-card="p"]')).toHaveLength(1);
  dispose?.();
});

it("defers to older packaged scripts and lets a handshake-aware script start exactly once", async () => {
  stop();
  rpc.mockClear();
  const script = document.createElement("script");
  script.src = "/laolao-session-cards.js";
  document.body.append(script);
  const dispose = offerSessionCards();
  await advance(250);
  expect(rpc).not.toHaveBeenCalled();
  expect(get('[data-session-card="p"]')).toBeNull();
  const start = Reflect.get(window, "__pinkieStartSessionCards");
  expect(start()).toBe(true);
  expect(start()).toBe(true);
  await advance(250);
  expect(document.querySelectorAll('[data-session-card="p"]')).toHaveLength(1);
  expect(rpc.mock.calls.filter(([method]) => method === "pinkie.session.cards")).toHaveLength(1);
  dispose?.();
});

it("does not suppress native startup for an inert parked legacy marker", async () => {
  stop();
  rpc.mockClear();
  const parked = document.createElement("script");
  parked.type = "application/x-pinkie-legacy";
  parked.src = "/laolao-session-cards.js";
  document.body.append(parked);
  const dispose = offerSessionCards();
  await advance(250);
  expect(get('[data-session-card="p"]')).toBeTruthy();
  expect(Reflect.get(window, "__pinkieStartSessionCards")()).toBe(true);
  await advance(250);
  expect(document.querySelectorAll('[data-session-card="p"]')).toHaveLength(1);
  expect(rpc.mock.calls.filter(([method]) => method === "pinkie.session.cards")).toHaveLength(1);
  dispose?.();
});

it("leaves an existing owner alone", () => {
  const owner = vi.fn();
  vi.stubGlobal("__pinkieStartSessionCards", owner);
  offerSessionCards();
  expect(Reflect.get(window, "__pinkieStartSessionCards")).toBe(owner);
  expect(owner).not.toHaveBeenCalled();
});

it("ignores an earlier refresh that resolves after a newer gateway snapshot", async () => {
  const slow = createDeferred<unknown>();
  rpc.mockReturnValueOnce(slow.promise);
  await advance();
  window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
  await advance(240);
  expect(get('[data-session-card="p"]')).toBeTruthy();
  slow.resolve({ cards: [manage] });
  await advance();
  expect(get('[data-session-card="m"]')).toBeNull();
  expect(get('[data-session-card="p"]')).toBeTruthy();
});

it("believes the pane while the address still names the session it left", async () => {
  await advance();
  history.replaceState(null, "", "/chat?session=" + key);
  const pane = get("openclaw-chat-pane") as HTMLElement & { state: { sessionKey: string } };
  pane.state.sessionKey = "agent:main:next";
  window.dispatchEvent(new Event("pinkie:session-selected"));
  await advance();
  expect(rpc).toHaveBeenCalledWith(
    "pinkie.session.cards",
    { key: "agent:main:next" },
    undefined,
  );
});

it("allows optional gateway methods to fail and preserves the parent link on remount", async () => {
  rpc.mockResolvedValueOnce({
    cards: [report],
    parentKey: "agent:project:source",
    parentTitle: "原任务",
  });
  for (let i = 0; i < 3; i++) {
    rpc.mockRejectedValueOnce(new Error("unsupported"));
  }
  await advance();
  expect(get(".pinkie-session-parent")?.textContent).toBe("来自项目模式：原任务");
  expect(get(".pinkie-fork-action")).toBeNull();
  const pane = get("openclaw-chat-pane")!;
  const next = pane.cloneNode(false) as HTMLElement;
  next.innerHTML =
    '<div class="chat-thread-inner"></div><div class="agent-chat__composer-shell"></div>';
  Object.assign(next, { state: { sessionKey: key } });
  pane.replaceWith(next);
  await advance();
  expect(next.querySelectorAll(".pinkie-session-parent")).toHaveLength(1);
  expect(next.querySelectorAll(".pinkie-session-card")).toHaveLength(1);
  expect(rpc).toHaveBeenCalledTimes(4);
});

it("keeps a failed decision retryable and ignores a stale response after confirmation", async () => {
  cards = [proposal];
  await advance();
  rpc.mockRejectedValueOnce(new Error("稍后再试"));
  click("开始");
  await advance();
  expect(get(".pinkie-session-card__error")?.textContent).toBe("稍后再试");
  const stale = createDeferred<unknown>();
  rpc.mockReturnValueOnce(stale.promise);
  window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
  await advance(220);
  click("开始");
  await advance();
  stale.resolve({ cards: [proposal] });
  await advance();
  expect(get('[data-state="started"]')).toBeTruthy();
  expect(get(".pinkie-session-card__error")).toBeNull();
});

async function snapshot(next: Card[]) {
  cards = next;
  window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
  await advance(220);
}

it("does not let a late decision roll back a newer terminal snapshot", async () => {
  await advance();
  const decision = createDeferred<unknown>();
  rpc.mockReturnValueOnce(decision.promise);
  click("开始");
  await snapshot([{ ...proposal, state: "dismissed" }]);
  decision.resolve({ ...proposal, state: "started" });
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("dismissed");
});

it("ignores a detached confirmation even when the same session and card are shown again", async () => {
  await advance();
  const old = get(".pinkie-session-card__primary")!;
  await snapshot([]);
  await snapshot([proposal]);
  old.click();
  await advance();
  expect(rpc.mock.calls.filter(([name]) => name === "pinkie.session.card.act")).toHaveLength(0);
  click("开始");
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("started");
});

it("clears full prompts and retry errors when a card disappears", async () => {
  await advance();
  click("看完整简报 ⌄");
  await advance();
  expect(document.body.textContent).toContain("完整内容");
  rpc.mockRejectedValueOnce(new Error("暂时失败"));
  click("开始");
  await advance();
  expect(document.body.textContent).toContain("暂时失败");
  await snapshot([]);
  await snapshot([proposal]);
  expect(document.body.textContent).not.toContain("完整内容");
  expect(document.body.textContent).not.toContain("暂时失败");
});

it("keeps newer prompt loading ownership while the previous request settles", async () => {
  await advance();
  const old = createDeferred<unknown>();
  const fresh = createDeferred<unknown>();
  rpc.mockReturnValueOnce(old.promise);
  click("看完整简报 ⌄");
  await snapshot([]);
  await snapshot([proposal]);
  rpc.mockReturnValueOnce(fresh.promise);
  click("看完整简报 ⌄");
  old.resolve({ card: { prompt: "上次内容" } });
  await advance();
  expect(document.body.textContent).not.toContain("上次内容");
  expect(document.body.textContent).toContain("正在读取简报");
  fresh.resolve({ card: { prompt: "这次内容" } });
  await advance();
  expect(document.body.textContent).toContain("这次内容");
});

it("preserves an in-flight decision through an unchanged snapshot", async () => {
  await advance();
  const pending = createDeferred<unknown>();
  rpc.mockReturnValueOnce(pending.promise);
  click("开始");
  await snapshot([proposal, report]);
  click("开始");
  expect(rpc.mock.calls.filter(([name]) => name === "pinkie.session.card.act")).toHaveLength(1);
  pending.resolve({ ...proposal, state: "started" });
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("started");
});

it("keeps a replacement decision busy if the old request rejects after removal", async () => {
  await advance();
  const old = createDeferred<unknown>();
  const fresh = createDeferred<unknown>();
  rpc.mockReturnValueOnce(old.promise);
  click("开始");
  await snapshot([]);
  await snapshot([proposal]);
  rpc.mockReturnValueOnce(fresh.promise);
  click("开始");
  old.reject(new Error("旧错误"));
  await advance();
  expect(document.body.textContent).not.toContain("旧错误");
  click("开始");
  expect(rpc.mock.calls.filter(([method]) => method === "pinkie.session.card.act")).toHaveLength(2);
  fresh.resolve({ ...proposal, state: "started" });
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("started");
});

it("discards an obsolete brief error when the decision finishes first", async () => {
  await advance();
  const prompt = createDeferred<unknown>();
  rpc.mockReturnValueOnce(prompt.promise);
  click("看完整简报 ⌄");
  click("开始");
  await advance();
  prompt.reject(new Error("过时的简报错误"));
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("started");
  expect(document.body.textContent).not.toContain("过时的简报错误");
});

it("keeps the current card actionable when a decision receipt is malformed or explicitly rejected", async () => {
  const invalidate = vi.fn();
  vi.stubGlobal("PinkieSessionList", { invalidate });
  await advance();
  const receipts = [
    { ok: true },
    { ...proposal, id: "another", state: "started" },
    { ...proposal, kind: "manage", state: "done" },
    { ...proposal, state: "unrecognized" },
    { ...proposal, state: "pending" },
    { ...proposal, state: "started", ok: false, error: "服务端拒绝" },
  ];
  for (const receipt of receipts) {
    rpc.mockResolvedValueOnce(receipt);
    click("开始");
    await advance();
    expect(get('[data-session-card="p"]')?.dataset.state).toBe("pending");
    expect(
      get('[data-session-card="p"] .pinkie-session-card__primary')?.hasAttribute("disabled"),
    ).toBe(false);
    expect(get('[data-session-card="p"] .pinkie-session-card__error')?.textContent).toBe(
      receipt.ok === false ? "服务端拒绝" : "没有收到有效的卡片确认，请刷新后再试。",
    );
    expect(invalidate).not.toHaveBeenCalled();
  }
  rpc.mockRejectedValueOnce(new Error(""));
  click("开始");
  await advance();
  expect(get(".pinkie-session-card__error")?.textContent).toBe("这次没有完成，请再试一次");
  click("开始");
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("started");
  expect(invalidate).toHaveBeenCalledTimes(1);
});

it("keeps malformed manage results pending but displays the server's real failed and rejected terminal states", async () => {
  const invalidate = vi.fn();
  vi.stubGlobal("PinkieSessionList", { invalidate });
  const role = {
    ...proposal,
    id: "role",
    kind: "metre-role-draft" as const,
    metreRoleId: "fixture",
  };
  await snapshot([manage, role]);
  rpc.mockResolvedValueOnce({ ok: true });
  click("确认归档");
  await advance();
  expect(get('[data-session-card="m"]')?.dataset.state).toBe("pending");
  expect(get('[data-session-card="m"] .pinkie-session-card__error')?.textContent).toBe(
    "没有收到有效的卡片确认，请刷新后再试。",
  );
  expect(invalidate).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ card: { ...manage, state: "failed", error: "操作未完成" } });
  click("确认归档");
  await advance();
  expect(get('[data-session-card="m"]')?.dataset.state).toBe("failed");
  expect(get('[data-session-card="m"]')?.textContent).toContain("操作未完成");
  expect(get('[data-session-card="m"] .pinkie-session-card__primary')).toBeNull();
  rpc.mockResolvedValueOnce({ ...role, state: "rejected" });
  click("不要");
  await advance();
  expect(get('[data-session-card="role"]')?.dataset.state).toBe("rejected");
  expect(get('[data-session-card="role"]')?.textContent).toContain("已丢弃");
  expect(invalidate).toHaveBeenCalledTimes(2);
});

it("reconciles an exact bare acknowledgement from the authoritative card list", async () => {
  const invalidate = vi.fn();
  vi.stubGlobal("PinkieSessionList", { invalidate });
  const role = { ...proposal, id: "role", kind: "metre-role-draft" as const };
  await snapshot([proposal, manage, role]);
  for (const [card, button, method, state] of [
    [proposal, "开始", "pinkie.session.cards", "started"],
    [manage, "确认归档", "pinkie.session.manage.cards", "done"],
    [role, "采用", "pinkie.session.cards", "adopted"],
  ] as const) {
    const verification = createDeferred<unknown>();
    const before = rpc.mock.calls.length;
    rpc.mockResolvedValueOnce({ ok: true });
    rpc.mockReturnValueOnce(verification.promise);
    click(button);
    await advance();
    expect(rpc.mock.calls.slice(before)).toHaveLength(2);
    expect(rpc.mock.calls.at(-1)?.slice(0, 2)).toEqual([method, { key }]);
    expect(get(`[data-session-card="${card.id}"]`)?.dataset.state).toBe("pending");
    expect(
      get(`[data-session-card="${card.id}"] .pinkie-session-card__primary`)?.hasAttribute(
        "disabled",
      ),
    ).toBe(true);
    click(button);
    expect(rpc.mock.calls.slice(before)).toHaveLength(2);
    verification.resolve({ cards: [{ ...card, state }] });
    await advance();
    expect(get(`[data-session-card="${card.id}"]`)?.dataset.state).toBe(state);
    expect(get(`[data-session-card="${card.id}"] .pinkie-session-card__error`)).toBeNull();
  }
  expect(invalidate).toHaveBeenCalledTimes(3);
});

it("never accepts a bare acknowledgement without a unique matching terminal card", async () => {
  const invalidate = vi.fn();
  vi.stubGlobal("PinkieSessionList", { invalidate });
  await advance();
  const terminal = { ...proposal, state: "started" };
  for (const result of [
    { cards: [] },
    { cards: [{ ...terminal, id: "different" }] },
    { cards: [{ ...terminal, kind: "manage" }] },
    { cards: [proposal] },
    { cards: [{ ...terminal, state: "unknown" }] },
    { cards: [terminal, terminal] },
    { ok: false, cards: [terminal] },
    { cards: "invalid" },
  ]) {
    rpc.mockResolvedValueOnce({ ok: true });
    rpc.mockResolvedValueOnce(result);
    click("开始");
    await advance();
    expect(get('[data-session-card="p"]')?.dataset.state).toBe("pending");
    expect(get('[data-session-card="p"] .pinkie-session-card__error')?.textContent).toBe(
      "没有收到有效的卡片确认，请刷新后再试。",
    );
    expect(
      get('[data-session-card="p"] .pinkie-session-card__primary')?.hasAttribute("disabled"),
    ).toBe(false);
    expect(invalidate).not.toHaveBeenCalled();
  }
  expect(rpc.mock.calls.filter(([method]) => method === "pinkie.session.cards")).toHaveLength(9);
});

it("keeps a verified bare acknowledgement ahead of an older pending snapshot", async () => {
  await advance();
  const stale = createDeferred<unknown>();
  rpc.mockReturnValueOnce(stale.promise);
  window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
  await advance(220);
  rpc.mockResolvedValueOnce({ ok: true });
  rpc.mockResolvedValueOnce({ cards: [{ ...proposal, state: "started" }] });
  click("开始");
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("started");
  stale.resolve({ cards: [proposal] });
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("started");
  expect(get('[data-session-card="p"] .pinkie-session-card__primary')).toBeNull();
  expect(rpc.mock.calls.filter(([method]) => method === "pinkie.session.card.act")).toHaveLength(1);
});

it("does not turn a malformed decision envelope into a bare acknowledgement", async () => {
  await advance();
  const reads = rpc.mock.calls.filter(([method]) => method === "pinkie.session.cards").length;
  for (const receipt of [
    { ok: true, id: "different" },
    { ok: true, state: "started" },
    { ok: true, card: null },
    { ok: "true" },
  ]) {
    rpc.mockResolvedValueOnce(receipt);
    click("开始");
    await advance();
    expect(get('[data-session-card="p"]')?.dataset.state).toBe("pending");
    expect(get('[data-session-card="p"] .pinkie-session-card__error')).not.toBeNull();
  }
  expect(rpc.mock.calls.filter(([method]) => method === "pinkie.session.cards")).toHaveLength(
    reads,
  );
});

it("discards a bare acknowledgement read after a session or card lifetime change", async () => {
  await advance();
  const verification = createDeferred<unknown>();
  rpc.mockResolvedValueOnce({ ok: true });
  rpc.mockReturnValueOnce(verification.promise);
  click("开始");
  await advance();
  await select("agent:main:other");
  await select(key);
  verification.resolve({ cards: [{ ...proposal, state: "started" }] });
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("pending");
  expect(get('[data-session-card="p"] .pinkie-session-card__error')).toBeNull();

  const again = createDeferred<unknown>();
  rpc.mockResolvedValueOnce({ ok: true });
  rpc.mockReturnValueOnce(again.promise);
  click("开始");
  await advance();
  await snapshot([]);
  await snapshot([proposal]);
  again.resolve({ cards: [{ ...proposal, state: "started" }] });
  await advance();
  expect(get('[data-session-card="p"]')?.dataset.state).toBe("pending");
  expect(get('[data-session-card="p"] .pinkie-session-card__error')).toBeNull();
});

it("owns inert only for read-only composer containers and restores only its own markers", async () => {
  const pane = get("openclaw-chat-pane")!;
  const shell = get(".agent-chat__composer-shell")!;
  const existing = document.createElement("div");
  existing.className = "agent-chat__input";
  existing.setAttribute("inert", "");
  shell.append(existing);
  await select("agent:main:subagent:fixture");
  expect(shell.hasAttribute("inert")).toBe(true);
  expect(existing.hasAttribute("inert")).toBe(true);
  const replacement = document.createElement("div");
  replacement.className = "chat-composer";
  pane.append(replacement);
  window.dispatchEvent(new Event("resize"));
  await advance();
  expect(replacement.hasAttribute("inert")).toBe(true);
  await select(key);
  expect(shell.hasAttribute("inert")).toBe(false);
  expect(replacement.hasAttribute("inert")).toBe(false);
  expect(existing.hasAttribute("inert")).toBe(true);
  await select("agent:main:subagent:fixture");
  const otherPane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    active?: boolean;
  };
  otherPane.active = true;
  otherPane.innerHTML = '<div class="agent-chat__input"></div>';
  document.body.append(otherPane);
  await select("agent:main:subagent:other");
  expect(shell.hasAttribute("inert")).toBe(false);
  expect(otherPane.querySelector(".agent-chat__input")?.hasAttribute("inert")).toBe(true);
  otherPane.remove();
  await select("agent:main:subagent:fixture");
  expect(otherPane.querySelector(".agent-chat__input")?.hasAttribute("inert")).toBe(false);
  expect(shell.hasAttribute("inert")).toBe(true);
  stop();
  expect(shell.hasAttribute("inert")).toBe(false);
  expect(replacement.hasAttribute("inert")).toBe(false);
  expect(existing.hasAttribute("inert")).toBe(true);
});
