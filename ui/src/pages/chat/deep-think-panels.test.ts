/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDeepThink, type DeepThinkTarget, type DeepThinkBoot } from "./deep-think-boot.ts";

const A = "agent:main:a",
  B = "agent:main:b",
  LATEST = "__pinkieWorkLatest";
const work = (sessionKey: string, label = "最新任务") => ({
  sessionKey,
  reasoning: {
    phase: "reviewing",
    requestId: "review",
    level: "max",
    jobs: [{ id: "one", state: "done", label, hasOutput: true }],
  },
  tier: { children: [{ id: "other", roleLabel: "核对", state: "running" }] },
  background: [{ id: "bg", command: "示例任务", state: "running" }],
});
const status = {
  active: true,
  tier: "full",
  phase: "dispatching",
  required: 3,
  completed: 1,
  pending: 1,
  reserved: 1,
  failedChildren: 1,
  workflow: {
    kindLabel: "文稿",
    label: "审核",
    stages: [
      { used: true, label: "通读" },
      { used: false, label: "审校" },
    ],
  },
  roles: [{ role: "editor", label: "编辑", completed: 0, required: 2, pending: 1 }],
};
const flush = () =>
  new Promise<void>((r) => {
    setTimeout(r, 0);
  });
const q = (s: string) => document.querySelector<HTMLElement>(s);
const click = (s: string) => {
  const node = q(s);
  expect(node).not.toBeNull();
  node!.click();
};
function deferred() {
  return Promise.withResolvers<unknown>();
}
let boot: DeepThinkBoot | null;
function harness(handler: (method: string, params: Record<string, unknown>) => Promise<unknown>) {
  const events = new EventTarget(),
    request = vi.fn(handler),
    route = { search: `?session=${A}` };
  let poll = () => {};
  const target: DeepThinkTarget = {
    document,
    location: route,
    localStorage,
    dispatchEvent: events.dispatchEvent.bind(events),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    Pinkie: {
      domWatch: {
        poll: (cb: () => void) => {
          poll = cb;
          return { stop: vi.fn() };
        },
      },
    },
    __laolaoSidebar: { gwRequest: request },
  };
  boot = startDeepThink(target);
  return {
    events,
    target,
    request,
    route,
    poll: () => poll(),
    switchTo(key: string) {
      route.search = `?session=${key}`;
      events.dispatchEvent(new Event("pinkie:session-selected"));
    },
  };
}
beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML =
    '<div class="agent-chat__composer-actions"><button class="chat-send-btn" aria-label="发送"></button></div>';
});
afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pinkie-work");
  localStorage.clear();
});
describe("native W-K6-DT session-owned status and work", () => {
  it("renders the tier, progress and role details; completion fires once even after reopening the same session", async () => {
    let now: Record<string, unknown> = status;
    const h = harness(async (method, { sessionKey }) =>
      method === "pinkie.deepThink.status" ? now : { sessionKey },
    );
    const complete = vi.fn();
    h.events.addEventListener("pinkie:tier-complete", complete);
    h.poll();
    await flush();
    expect(boot?.api.getTier()).toBe("full");
    expect(q("#laolao-deep-think-status")?.dataset.sessionKey).toBe(A);
    expect(q(".laolao-deep-think-status__phase")?.textContent).toBe("正在分配");
    expect(q(".laolao-deep-think-status__count")?.textContent).toBe("审核 · 1/3 · 2 项进行中");
    expect(q(".laolao-deep-think-status__track span")?.dataset.progress).toBe("0.333");
    click(".laolao-deep-think-status__summary");
    expect(q(".laolao-deep-think-status__summary")?.getAttribute("aria-expanded")).toBe("true");
    expect(q(".laolao-deep-think-status__details")?.textContent).toContain("通读 / 审校");
    expect(q('[data-role="editor"]')?.textContent).toContain("0/2 · 1 进行中");
    expect(q(".laolao-deep-think-status__retry")?.textContent).toContain("1 项");
    click(".chat-send-btn");
    await flush();
    expect(h.request.mock.calls.some(([m]) => m === "pinkie.deepThink.arm")).toBe(false);
    now = { complete: true, endedAt: Date.now(), phase: "done" };
    h.switchTo(A);
    await flush();
    h.switchTo(A);
    await flush();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0][0].detail).toEqual({ sessionKey: A, endedAt: now.endedAt });
  });
  it("prepends a late workflow kind but appends other new rows without replacing existing roles", async () => {
    const role = { role: "x", completed: 0, required: 1 };
    let now: Record<string, unknown> = {
      ...status,
      roles: [role],
      workflow: null,
      failedChildren: 0,
    };
    const h = harness(async (method, { sessionKey }) =>
      method === "pinkie.deepThink.status" ? now : { sessionKey },
    );
    const rowKeys = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>(".laolao-deep-think-status__role"),
        (row) => row.dataset.role,
      );
    h.poll();
    await flush();
    click(".laolao-deep-think-status__summary");
    expect(rowKeys()).toEqual(["x"]);
    const x = q('[data-role="x"]');
    expect(x).not.toBeNull();

    const workflow = {
      kindLabel: "PPT",
      label: "PPT",
      stages: [{ label: "排版", used: true }],
    };
    now = { ...now, workflow, roles: [{ ...role, completed: 1 }] };
    h.switchTo(A);
    await flush();
    expect(rowKeys()).toEqual(["workflow-kind", "x", "workflow-stages"]);
    expect(q('[data-role="x"]')).toBe(x);
    expect(x?.textContent).toContain("1/1");
    expect(q('[data-role="workflow-stages"]')?.textContent).toContain("排版 / 无");

    now = { ...now, workflow: null, roles: [{ role: "y" }, role] };
    h.switchTo(A);
    await flush();
    expect(rowKeys()).toEqual(["x", "y"]);
    expect(q('[data-role="x"]')).toBe(x);
    expect(q('[data-role="workflow-kind"]')).toBeNull();
    expect(q('[data-role="workflow-stages"]')).toBeNull();

    h.switchTo(B);
    await flush();
    expect(rowKeys()).toEqual(["y", "x"]);
    expect(q('[data-role="x"]')).not.toBe(x);
  });

  it("publishes the current projection, renders jobs/children/commands, opens detail and cancels only its review", async () => {
    const payload = work(A),
      data = "<b>只作文字</b>";
    const h = harness(async (method) =>
      method === "pinkie.work.status"
        ? payload
        : method === "pinkie.work.detail"
          ? { sessionKey: A, found: true, output: data }
          : {},
    );
    h.poll();
    await flush();
    expect(h.target[LATEST]).toBe(payload);
    expect(q(".pinkie-work__title")?.textContent).toBe("Max · 正在批评与核对");
    expect(q(".pinkie-work__count")?.textContent).toBe("1/3");
    click(".pinkie-work__pill");
    expect(q(".pinkie-work__card")?.hidden).toBe(false);
    expect(document.querySelectorAll(".pinkie-work__row")).toHaveLength(3);
    click('[data-key="job:one"] button');
    await flush();
    expect(h.request.mock.calls).toContainEqual([
      "pinkie.work.detail",
      { sessionKey: A, kind: "job", id: "one" },
      20000,
    ]);
    expect(q(".pinkie-work__detail")?.textContent).toBe(data);
    expect(q(".pinkie-work__detail b")).toBeNull();
    const cancel = vi.fn();
    document.addEventListener("pinkie:reasoning-cancel", cancel, { once: true });
    click(".pinkie-work__stop");
    expect(cancel.mock.calls[0][0].detail).toEqual({ sessionKey: A, requestId: "review" });
    expect(h.request.mock.calls).toContainEqual([
      "pinkie.reasoning.cancel",
      { sessionKey: A, requestId: "review" },
      20000,
    ]);
    boot?.dispose();
    expect(h.target[LATEST]).toBeNull();
    expect(q("#pinkie-work-panel")).toBeNull();
  });
  it("releases stalled read watchdogs and retries without accepting their late replies", async () => {
    vi.useFakeTimers();
    try {
      const oldStatus = deferred();
      const oldWork = deferred();
      let statusRequests = 0;
      let workRequests = 0;
      const h = harness(async (method) => {
        if (method === "pinkie.deepThink.status") {
          return ++statusRequests === 1 ? oldStatus.promise : {};
        }
        if (method === "pinkie.work.status") {
          return ++workRequests === 1 ? oldWork.promise : work(A, "新状态");
        }
        throw new Error("unexpected non-read RPC");
      });
      h.poll();
      expect([statusRequests, workRequests]).toEqual([1, 1]);
      await vi.advanceTimersByTimeAsync(8000);
      await vi.advanceTimersByTimeAsync(900);
      h.poll();
      await vi.advanceTimersByTimeAsync(0);
      expect(statusRequests).toBe(2);
      await vi.advanceTimersByTimeAsync(4100);
      h.poll();
      await vi.advanceTimersByTimeAsync(0);
      expect(workRequests).toBe(2);
      expect(h.target[LATEST]).toEqual(work(A, "新状态"));
      oldStatus.resolve(status);
      oldWork.resolve(work(A, "过期状态"));
      await vi.advanceTimersByTimeAsync(0);
      expect(h.target[LATEST]).toEqual(work(A, "新状态"));
      expect(boot?.api.getTier()).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears outstanding read timeouts on dispose and ignores delayed replies", async () => {
    vi.useFakeTimers();
    try {
      const pending = deferred();
      const h = harness(() => pending.promise);
      const before = vi.getTimerCount();
      h.poll();
      expect(vi.getTimerCount()).toBe(before + 2);
      boot?.dispose();
      expect(vi.getTimerCount()).toBe(before);
      pending.resolve(work(A));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(q("#pinkie-work-panel")).toBeNull();
      expect(q("#laolao-deep-think-status")).toBeNull();
      expect(h.target[LATEST]).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("fences late statuses across A→B→A and removes stale panels on mode changes", async () => {
    const old = deferred(),
      oldTier = deferred();
    let visits = 0;
    const h = harness(async (m, { sessionKey }) => {
      if (m === "pinkie.deepThink.status") {
        return visits === 0 ? oldTier.promise : {};
      }
      visits++;
      return visits === 1 ? old.promise : work(String(sessionKey));
    });
    h.poll();
    h.poll();
    expect(h.request).toHaveBeenCalledTimes(2);
    h.switchTo(B);
    await flush();
    expect(q("#pinkie-work-panel")?.dataset.sessionKey).toBe(B);
    h.switchTo(A);
    await flush();
    old.resolve(work(A, "旧"));
    oldTier.resolve(status);
    await flush();
    expect(h.target[LATEST]).toEqual(work(A));
    expect(boot?.api.getTier()).toBe("");
    document.documentElement.dataset.laolaoMode = "project";
    h.poll();
    expect(q("#pinkie-work-panel")).toBeNull();
    expect(h.target[LATEST]).toBeNull();
  });
  it("never leaks detail on ABA or a foreign-session response", async () => {
    const old = deferred();
    let same = true;
    const h = harness(async (m, { sessionKey }) =>
      m === "pinkie.work.status"
        ? work(String(sessionKey))
        : m === "pinkie.work.detail"
          ? same
            ? old.promise
            : { sessionKey: B, found: true, output: "他人结果" }
          : {},
    );
    h.poll();
    await flush();
    click(".pinkie-work__pill");
    click('[data-key="job:one"]');
    h.switchTo(B);
    await flush();
    h.switchTo(A);
    await flush();
    same = false;
    click(".pinkie-work__pill");
    click('[data-key="job:one"]');
    await flush();
    old.resolve({ sessionKey: A, found: true, output: "旧结果" });
    await flush();
    expect(q(".pinkie-work__detail")?.textContent).toBe("暂时读不到结果");
  });
  it("reads Metre but not child sessions, wrong work replies or hidden legacy projections", async () => {
    const h = harness(async (m) => (m === "pinkie.work.status" ? work(B) : {}));
    h.switchTo("agent:main:x:subagent:y");
    expect(h.request).not.toHaveBeenCalled();
    document.documentElement.dataset.laolaoMode = "metre";
    h.switchTo("agent:metre:a");
    await flush();
    expect(h.request.mock.calls.map(([m]) => m)).toEqual([
      "pinkie.deepThink.status",
      "pinkie.work.status",
    ]);
    expect(q("#pinkie-work-panel")).toBeNull();
    expect(h.target[LATEST]).toBeUndefined();
    const legacy = document.createElement("div");
    legacy.id = "pinkie-work-style";
    document.body.append(legacy);
    h.poll();
    expect(h.request).toHaveBeenCalledTimes(2);
    expect(legacy.isConnected).toBe(true);
  });
  it("boot 900's native compat aliases do not suppress progress; web-direct sends remain owned by its native hook", async () => {
    const h = harness(async () => ({}));
    const native = {
      request: vi.fn(async function (this: unknown, method: string) {
        expect(this).toBe(native);
        return method === "pinkie.work.status" ? work(A) : {};
      }),
    };
    Object.assign(h.target.Pinkie as object, {
      nativeRpc: native,
      webGptCollab: { isEnabled: () => true },
    });
    Object.assign(h.target, {
      __laolaoWebGptPrepareNextTurn: vi.fn(),
      __laolaoWebGptAllowNextSend: vi.fn(),
    });
    h.poll();
    await flush();
    expect(h.target[LATEST]).toEqual(work(A));
    expect(h.request).not.toHaveBeenCalled();
    boot!.api.setTier("full");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    q(".chat-send-btn")!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(native.request).toHaveBeenCalledTimes(2);
  });
  it("queries the connected native shell without any sidebar injection", async () => {
    const h = harness(async () => ({}));
    Reflect.deleteProperty(h.target, "__laolaoSidebar");
    const shell = document.createElement("openclaw-app-shell");
    const client = {
      request: vi.fn(async function (this: unknown, method: string) {
        expect(this).toBe(client);
        return method === "pinkie.work.status" ? work(A) : {};
      }),
    };
    Object.assign(shell, {
      runtime: { context: { gateway: { snapshot: { connected: true, client } } } },
    });
    document.body.append(shell);
    h.poll();
    await flush();
    expect(q(".pinkie-work__count")?.textContent).toBe("1/3");
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(h.request).not.toHaveBeenCalled();
  });
  it("leaves late legacy markup and publication untouched, including after a pending RPC finishes", async () => {
    const pending = deferred();
    const h = harness(async () => pending.promise);
    h.poll();
    const legacy = document.createElement("section");
    legacy.id = "pinkie-work-panel";
    document.body.append(legacy);
    h.target[LATEST] = { legacy: true };
    h.poll();
    pending.resolve(work(A));
    await flush();
    boot?.dispose();
    expect(q("#pinkie-work-panel")).toBe(legacy);
    expect(h.target[LATEST]).toEqual({ legacy: true });
    expect(q("#laolao-deep-think-status")).toBeNull();
  });
});

it("does not poll progress for an empty composer placeholder, but starts when the controls mount", async () => {
  document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
  const h = harness(async () => ({}));
  h.poll();
  await flush();
  expect(h.request).not.toHaveBeenCalled();
  q(".agent-chat__composer-actions")!.insertAdjacentHTML(
    "beforeend",
    '<button class="chat-send-btn"></button>',
  );
  h.poll();
  await flush();
  expect(h.request).toHaveBeenCalledWith("pinkie.deepThink.status", { sessionKey: A }, 20_000);
  expect(h.request).toHaveBeenCalledWith("pinkie.work.status", { sessionKey: A }, 20_000);
});

it("does not start either progress RPC in the beforeunload to pagehide window", async () => {
  const h = harness(async () => ({}));
  h.events.dispatchEvent(new Event("beforeunload"));
  h.poll();
  h.events.dispatchEvent(new Event("pinkie:session-selected"));
  await flush();
  expect(h.request).not.toHaveBeenCalled();
  h.events.dispatchEvent(new Event("pagehide"));
  const show = new Event("pageshow");
  Object.defineProperty(show, "persisted", { value: true });
  h.events.dispatchEvent(show);
  h.poll();
  await flush();
  expect(h.request).toHaveBeenCalledWith("pinkie.deepThink.status", { sessionKey: A }, 20_000);
  expect(h.request).toHaveBeenCalledWith("pinkie.work.status", { sessionKey: A }, 20_000);
});
