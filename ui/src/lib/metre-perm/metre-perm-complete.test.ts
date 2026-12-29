// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDeepThink, type DeepThinkTarget } from "../../pages/chat/deep-think-boot.ts";
import * as perm from "./index.ts";

const key = "agent:metre:synthetic";
const peer = "agent:metre:other";
const root = document.documentElement;
const fakeFile = {
  version: 1,
  defaults: { security: "deny", ask: "off" },
  agents: {
    metre: { security: "deny", ask: "off", allowlist: [{ pattern: "fixture" }] },
    other: { security: "deny" },
  },
};
let controller: ReturnType<typeof perm.installMetrePerm> | null;
let handlers: Record<string, (params: Record<string, unknown>) => unknown>;
let request: ReturnType<typeof vi.fn>;
let notify: ReturnType<typeof vi.fn>;
let watch: ReturnType<typeof vi.fn>;
let poll: ReturnType<typeof vi.fn>;
let target: Parameters<typeof perm.installMetrePerm>[0];
const flush = async () => {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
  }
};
function clickText(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes(label),
  );
  expect(button, label).toBeDefined();
  button!.click();
}
function event(name: string, payload: Record<string, unknown>) {
  window.dispatchEvent(
    new CustomEvent("pinkie:gateway-event", { detail: { event: name, payload } }),
  );
}
function getChip() {
  return document.querySelector<HTMLButtonElement>(".pk-perm-chip--stat")!;
}
function detail() {
  getChip().click();
  clickText("会话详情");
}
beforeEach(() => {
  vi.useFakeTimers();
  root.setAttribute("data-laolao-mode", "metre");
  document.title = "Fixture";
  document.body.innerHTML =
    '<openclaw-chat-pane></openclaw-chat-pane><div class="chat-main"><div class="agent-chat__composer-controls"></div></div>';
  Object.assign(document.querySelector("openclaw-chat-pane")!, { state: { sessionKey: key } });
  handlers = {
    "exec.approvals.get": () => ({ file: structuredClone(fakeFile), hash: "fixture-hash" }),
    "exec.approvals.set": () => ({}),
    "pinkie.metre.planMode.get": () => ({ on: true }),
    "pinkie.metre.planMode.set": (p) => ({ on: p.on }),
    "pinkie.plan.get": () => ({
      plan: { items: [{ status: "completed" }, { status: "in_progress", text: "下一步" }] },
    }),
    "usage.status": () => ({
      providers: [
        {
          displayName: "Fixture",
          windows: [
            { label: "5h", usedPercent: 92 },
            { label: "week", usedPercent: 20 },
          ],
        },
      ],
    }),
    "sessions.usage": () => ({
      sessions: [
        {
          key,
          model: "fixture-model",
          modelProvider: "test",
          usage: {
            firstActivity: Date.now(),
            totalTokens: 1200,
            input: 900,
            output: 300,
            totalCost: 0.02,
          },
        },
      ],
    }),
    "pinkie.project.bind": () => ({ binding: { root: "/synthetic/folder" } }),
    "chat.send": () => ({}),
  };
  request = vi.fn(async (name: string, params: Record<string, unknown>) =>
    handlers[name]?.(params),
  );
  notify = vi.fn();
  watch = vi.fn(() => ({ disconnect: vi.fn() }));
  poll = vi.fn(() => ({ stop: vi.fn() }));
  target = Object.assign(Object.create(null), {
    document,
    window,
    location: window.location,
    localStorage,
    crypto: window.crypto,
    Pinkie: { domWatch: { watch, poll } },
    __laolaoSidebar: { gwRequest: request, toast: vi.fn() },
    __pinkieRunNotify: { decide: () => ({ title: true, attention: true, system: true }) },
    pywebview: { api: { notify, request_attention: vi.fn() } },
  });
  controller = null;
  localStorage.clear();
});
afterEach(() => {
  controller?.dispose();
  if ((globalThis as { PinkieMetrePerm?: unknown }).PinkieMetrePerm === controller) {
    delete (globalThis as { PinkieMetrePerm?: unknown }).PinkieMetrePerm;
  }
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.replaceChildren();
  root.removeAttribute("data-laolao-mode");
});
async function start() {
  controller = perm.installMetrePerm(target);
  expect(controller).not.toBeNull();
  await controller!.refresh();
}
describe("W3-5 native Metre permissions", () => {
  it("yields to the legacy owner before any listener, mount or RPC", async () => {
    target!.PinkieMetrePerm = { legacy: true };
    expect(perm.installMetrePerm(target)).toBeNull();
    expect(watch).not.toHaveBeenCalled();
    expect(poll).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(document.querySelector(".pk-perm-chips")).toBeNull();
  });
  it("owns once, renders status and details, excludes non-Metre, and closes via Escape", async () => {
    await start();
    expect(perm.installMetrePerm(target)).toBeNull();
    expect(document.querySelectorAll(".pk-perm-chips")).toHaveLength(1);
    expect(getChip().dataset.tone).toBe("danger");
    detail();
    const popup = document.querySelector(".pk-perm-pop")!;
    for (const s of [
      "fixture-model",
      "/synthetic/folder",
      "1.2k",
      "$0.020",
      "还剩 8%",
      "计划 1 / 2",
    ]) {
      expect(popup.textContent).toContain(s);
    }
    expect(popup.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("1");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".pk-perm-pop")).toBeNull();
    root.setAttribute("data-laolao-mode", "classic");
    await controller!.refresh();
    expect(document.querySelector(".pk-perm-chips")).toBeNull();
  });
  it.each([
    [{ security: "", ask: "off" }, {}, "custom"],
    [{ security: "full", ask: "" }, {}, "custom"],
    [{}, { security: "", ask: "off" }, "custom"],
    [{}, { security: "full", ask: "" }, "custom"],
    [{ security: false, ask: "off" }, {}, "custom"],
    [{ security: null, ask: null }, {}, "auto"],
    [{}, {}, "auto"],
    [{}, { security: "deny", ask: "off" }, "off"],
  ] as const)(
    "distinguishes explicit invalid approval settings from omission (%j, %j)",
    async (metre, defaults, expected) => {
      const file = { defaults, agents: { metre } };
      handlers["exec.approvals.get"] = () => ({ file, hash: "fixture-hash" });
      await start();
      expect(controller!.levelOf(file)).toBe(expected);
      expect(controller!.snapshot().level).toBe(expected);
      expect(request.mock.calls.some(([name]) => name === "exec.approvals.set")).toBe(false);
    },
  );
  it("clears stale model titles when the model label empties", async () => {
    const model = document.createElement("span");
    model.className = "chat-composer-model-control";
    model.innerHTML = '<span class="pinkie-trigger-label">Fixture model</span>';
    document.querySelector(".agent-chat__composer-controls")!.append(model);
    await start();
    expect(model.title).toBe("Fixture model");
    model.querySelector(".pinkie-trigger-label")!.textContent = "";
    controller!.paint();
    expect(model.title).toBe("");
  });
  it("keeps critical quota tone while surfacing read errors", async () => {
    await start();
    handlers["pinkie.project.bind"] = () => {
      throw new Error("offline");
    };
    await controller!.refresh();
    expect(getChip().dataset.tone).toBe("danger");
    expect(getChip().getAttribute("aria-label")).toContain("没读到");
    expect(getChip().dataset.pinkieTooltip).toContain("没读到");
    detail();
    expect(document.querySelector(".pk-perm-pop")!.textContent).toContain("工作目录没读到");
  });
  it.each([
    [new Date(2026, 2, 15, 13).getTime(), "13:00"],
    [new Date(2026, 2, 16, 1).getTime(), "3 月 16 日 01:00"],
    [new Date(2026, 2, 15, 13).toISOString(), "13:00"],
  ] as const)("shows a quota reset from the gateway clock: %s", async (resetAt, label) => {
    vi.setSystemTime(new Date(2026, 2, 15, 12));
    handlers["usage.status"] = () => ({
      providers: [
        { displayName: "Claude", windows: [{ label: "5h", usedPercent: 60, resetAt }] },
        { displayName: "Other", windows: [{ label: "week", usedPercent: 20 }] },
      ],
    });
    await start();
    detail();
    const row = [...document.querySelectorAll(".pk-perm-pop__row")].find(
      (r) => r.children[0].textContent === "额度",
    );
    expect(row?.children[1].textContent).toBe(`Claude 5h 还剩 40% · ${label} 重置`);
    expect(controller!.snapshot().quota?.resetAt).toBe(new Date(resetAt).toISOString());
  });
  it.each([undefined, null, "", "invalid-date", Number.NaN, Infinity, 1e20, {}])(
    "never emits an invalid quota reset label: %s",
    async (resetAt) => {
      handlers["usage.status"] = () => ({
        providers: [
          { displayName: "Claude", windows: [{ label: "5h", usedPercent: 60, resetAt }] },
        ],
      });
      await start();
      detail();
      const row = [...document.querySelectorAll(".pk-perm-pop__row")].find(
        (r) => r.children[0].textContent === "额度",
      );
      expect(row?.children[1].textContent).toBe("Claude 5h 还剩 40%");
      expect(controller!.snapshot().quota?.resetAt).toBeNull();
    },
  );
  it("keeps hashless and malformed writes and foreign session usage fail-closed", async () => {
    handlers["sessions.usage"] = () => ({
      sessions: [{ key: peer, model: "foreign-model", usage: { totalTokens: 999, totalCost: 1 } }],
    });
    await start();
    handlers["exec.approvals.get"] = () => ({ file: { version: 1, agents: null } });
    await expect(controller!.setLevel("off")).rejects.toThrow("审批配置没读到");
    handlers["exec.approvals.get"] = () => ({
      file: { version: 1, agents: null },
      hash: "fixture",
    });
    await expect(controller!.setLevel("off")).rejects.toThrow("审批配置格式异常");
    expect(request.mock.calls.filter((c) => c[0] === "exec.approvals.set")).toHaveLength(0);
    expect(controller!.snapshot().usage).toBeNull();
    detail();
    const rows = Object.fromEntries(
      [...document.querySelectorAll(".pk-perm-pop__row")].map((r) => [
        r.children[0].textContent,
        r.children[1].textContent,
      ]),
    );
    expect(rows).toMatchObject({ 模型: "—", 本会话令牌: "—", 本会话花费: "—" });
  });
  it("cleans a stale expiry alias when the native subtitle changes or leaves Metre", async () => {
    await start();
    const host = document.createElement("openclaw-exec-approval");
    host.innerHTML =
      '<div class="exec-approval-card"><div class="exec-approval-sub" data-pk-zh="5 分钟后过期">已过期</div></div>';
    document.body.append(host);
    const subtitle = host.querySelector<HTMLElement>(".exec-approval-sub")!;
    controller!.paintApproval();
    expect(subtitle.hasAttribute("data-pk-zh")).toBe(false);
    expect(subtitle.textContent).toBe("已过期");
    subtitle.dataset.pkZh = "5 分钟后过期";
    subtitle.textContent = "30 秒后过期";
    controller!.paintApproval();
    expect(subtitle.hasAttribute("data-pk-zh")).toBe(false);
    subtitle.dataset.pkZh = "旧";
    root.setAttribute("data-laolao-mode", "classic");
    controller!.paintApproval();
    expect(subtitle.hasAttribute("data-pk-zh")).toBe(false);
  });
  it("opens the actual native deep-think menu through More when the legacy picker is absent", async () => {
    const actions = document.createElement("div");
    actions.className = "agent-chat__composer-actions";
    document.querySelector(".agent-chat__composer-controls")!.append(actions);
    const events = new EventTarget();
    const deepThink = startDeepThink({
      ...target,
      document,
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
    } as DeepThinkTarget);
    try {
      expect(deepThink).not.toBeNull();
      // The collaboration marker isn't the old picker: it must never receive the click.
      const marker = document.createElement("span");
      marker.className = "laolao-deep-think-btn is-selected";
      marker.dataset.nativeDeepThink = "";
      marker.hidden = true;
      const markerClick = vi.fn();
      marker.addEventListener("click", markerClick);
      actions.prepend(marker);
      await start();
      const chip = getChip();
      vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(new DOMRect(250, 400, 28, 28));
      request.mockClear();
      chip.click();
      document
        .querySelector<HTMLButtonElement>('.pk-perm-pop [role="menuitem"]:last-child')!
        .click();
      const menu = document.querySelector<HTMLElement>("#pinkie-deep-think-menu");
      expect(menu).not.toBeNull();
      expect(menu?.querySelectorAll('[role="menuitemradio"]')).toHaveLength(4);
      expect(menu?.style.top).toBe("392px");
      expect(document.querySelector(".pinkie-deep-think__btn")?.getAttribute("aria-expanded")).toBe(
        "true",
      );
      expect(document.querySelector(".pk-perm-pop")).toBeNull();
      expect(markerClick).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.querySelector("#pinkie-deep-think-menu")).toBeNull();
    } finally {
      deepThink?.dispose();
    }
  });
  it("preserves the original legacy picker click and positioning, even when its real button is hidden by Metre", async () => {
    const actions = document.createElement("div");
    actions.className = "agent-chat__composer-actions";
    const legacy = document.createElement("button");
    legacy.className = "laolao-deep-think-btn";
    legacy.style.visibility = "hidden";
    const native = document.createElement("button");
    native.className = "pinkie-deep-think__btn";
    const nativeClick = vi.fn();
    native.addEventListener("click", nativeClick);
    const menu = document.createElement("div");
    menu.className = "laolao-deep-think-menu";
    const legacyClick = vi.fn(() => document.body.append(menu));
    legacy.addEventListener("click", legacyClick);
    actions.append(native, legacy);
    document.querySelector(".agent-chat__composer-controls")!.append(actions);
    await start();
    const chip = getChip();
    vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(new DOMRect(250, 400, 28, 28));
    request.mockClear();
    chip.click();
    document.querySelector<HTMLButtonElement>('.pk-perm-pop [role="menuitem"]:last-child')!.click();
    expect(legacyClick).toHaveBeenCalledTimes(1);
    expect(nativeClick).not.toHaveBeenCalled();
    expect(menu.style.top).toBe("392px");
    expect(document.querySelector(".pk-perm-pop")).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it("P2 writes only the explicit selected Metre level with CAS retry, keeping other fields", async () => {
    let attempts = 0;
    handlers["exec.approvals.set"] = () => {
      if (++attempts === 1) {
        throw new Error("changed since last load");
      }
      return {};
    };
    await start();
    detail();
    clickText("放手程度");
    clickText("问我");
    await flush();
    const writes = request.mock.calls.filter((c) => c[0] === "exec.approvals.set");
    expect(writes).toHaveLength(2);
    expect(writes[1][1]).toEqual({
      baseHash: "fixture-hash",
      file: {
        ...fakeFile,
        agents: {
          ...fakeFile.agents,
          metre: { ...fakeFile.agents.metre, security: "allowlist", ask: "on-miss" },
        },
      },
    });
  });
  it("I4 toggles plan, then explicitly confirms by turning off before sending", async () => {
    await start();
    detail();
    clickText("先出方案：开");
    await flush();
    expect(request).toHaveBeenCalledWith(
      "pinkie.metre.planMode.set",
      { sessionKey: key, on: false },
      8000,
    );
    clickText("先出方案：关");
    await flush();
    clickText("照这个方案做");
    await flush();
    expect(request.mock.calls.findLast((c) => c[0] === "pinkie.metre.planMode.set")?.[1]).toEqual({
      sessionKey: key,
      on: false,
    });
    expect(request).toHaveBeenCalledWith(
      "chat.send",
      expect.objectContaining({
        sessionKey: key,
        message: "照这个方案做。",
        idempotencyKey: expect.any(String),
      }),
      30000,
    );
  });
  it("N1 notifies Metre only, de-duplicates and clears title", async () => {
    await start();
    event("exec.approval.requested", { id: "p", request: { sessionKey: key, command: "fixture" } });
    event("exec.approval.requested", { id: "p", request: { sessionKey: key } });
    event("plugin.approval.requested", { id: "q", request: { sessionKey: "agent:main:other" } });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("? Fixture");
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.title).toBe("Fixture");
    Reflect.deleteProperty(document, "hidden");
  });
  it("A2 validates quota failure, waits until recovery + 20s, and cancels on user run", async () => {
    await start();
    handlers["pinkie.model.failure"] = () => ({
      failure: { kind: "account", resetAt: new Date(Date.now() + 1000).toISOString() },
    });
    event("chat", { sessionKey: key, state: "error" });
    await flush();
    await vi.advanceTimersByTimeAsync(20999);
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toHaveLength(1);
    event("chat", { sessionKey: key, state: "error" });
    await flush();
    event("agent", { sessionKey: key, stream: "lifecycle", data: { phase: "start" } });
    await vi.advanceTimersByTimeAsync(30000);
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toHaveLength(1);
  });
  it("A2 opt-out stops the pending timer and re-enable is explicit", async () => {
    await start();
    controller!.scheduleResume(key, Date.now() + 5000);
    detail();
    clickText("不自动接着做");
    expect(localStorage.getItem("pinkie.metre.autoResume.off")).toBe("1");
    await vi.advanceTimersByTimeAsync(30000);
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toHaveLength(0);
    clickText("到点自动接着做");
    await vi.advanceTimersByTimeAsync(20000);
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toHaveLength(1);
  });
  it("ignores stale session reads and offers retry on gateway failure", async () => {
    let resolveOld!: (value: unknown) => void;
    handlers["sessions.usage"] = (p) =>
      p.key === key
        ? new Promise((r) => {
            resolveOld = r;
          })
        : { sessions: [{ key: peer, model: "newModel" }] };
    controller = perm.installMetrePerm(target);
    const old = controller!.refresh();
    Object.assign(document.querySelector("openclaw-chat-pane")!, { state: { sessionKey: peer } });
    handlers["pinkie.project.bind"] = () => {
      throw new Error("offline");
    };
    await controller!.refresh();
    resolveOld({ sessions: [{ key, model: "oldModel" }] });
    await old;
    detail();
    const p = document.querySelector(".pk-perm-pop")!;
    expect(p.textContent).toContain("newModel");
    expect(p.textContent).not.toContain("oldModel");
    expect(p.textContent).toContain("工作目录没读到");
    expect(p.textContent).toContain("重试");
  });
  it("P2 never submits without a hash and retries at most three conflicts", async () => {
    await start();
    handlers["exec.approvals.get"] = () => ({ file: structuredClone(fakeFile) });
    await expect(controller!.setLevel("auto")).rejects.toThrow("审批配置没读到");
    expect(request.mock.calls.filter((c) => c[0] === "exec.approvals.set")).toHaveLength(0);
    let reads = 0;
    handlers["exec.approvals.get"] = () => ({
      file: structuredClone(fakeFile),
      hash: "hash-" + ++reads,
    });
    handlers["exec.approvals.set"] = () => {
      throw new Error("base hash conflict");
    };
    await expect(controller!.setLevel("ask")).rejects.toThrow("base hash");
    expect(
      request.mock.calls.filter((c) => c[0] === "exec.approvals.set").map((c) => c[1].baseHash),
    ).toEqual(["hash-1", "hash-2", "hash-3"]);
  });
  it("P1/P4 native owner renders only one list and delegates explicit decisions to the native card", async () => {
    await start();
    const host = document.createElement("openclaw-exec-approval");
    const actualGlobal = globalThis as { PinkieMetrePerm?: unknown };
    actualGlobal.PinkieMetrePerm = controller;
    host.innerHTML =
      '<div class="exec-approval-card"><div class="exec-approval-title">Original</div><div class="exec-approval-actions"></div></div>';
    const onDecideFor = vi.fn(async () => {});
    Object.assign(host, {
      props: {
        queue: [
          { id: "a", kind: "exec", request: { command: "a" } },
          { id: "b", kind: "exec", request: { command: "b", allowedDecisions: ["deny"] } },
        ],
        onDecideFor,
        busy: false,
        error: null,
        onDecision: vi.fn(),
      },
    });
    document.body.append(host);
    await (host as HTMLElement & { updateComplete?: Promise<unknown> }).updateComplete;
    controller!.paintApproval();
    controller!.paintApproval();
    expect(host.querySelectorAll(".pk-perm-q")).toHaveLength(1);
    expect(host.querySelector<HTMLElement>(".exec-approval-title")?.dataset.pkTitle).toBe(
      "要跑一条命令，等你批",
    );
    expect(host.querySelector(".pk-perm-q")?.textContent).not.toContain("允许一次");
    clickText("拒绝");
    await flush();
    expect(onDecideFor).toHaveBeenCalledWith("b", "deny");
    expect(request.mock.calls.some((c) => c[0].endsWith(".approval.resolve"))).toBe(false);
    root.setAttribute("data-laolao-mode", "classic");
    controller!.paintApproval();
    expect(host.querySelector(".pk-perm-q")).toBeNull();
  });
  it.each([
    ["timeout", new Error("gateway timeout: fixture-private-command")],
    [
      "stack",
      Object.assign(new Error("Cannot read properties of undefined"), {
        stack: "Error: fixture-private-command\n    at privateApprovalHandler (secret.ts:1:1)",
      }),
    ],
    ["object", { code: "UNAVAILABLE", payload: "fixture-private-payload" }],
    ["undefined", undefined],
    ["Chinese", new Error("这条审批已经过期")],
  ] as const)(
    "P4 logs one non-leaking diagnostic on a rejected approval (%s), then allows explicit retry",
    async (kind, failure) => {
      await start();
      const host = document.createElement("openclaw-exec-approval");
      host.innerHTML =
        '<div class="exec-approval-card"><div class="exec-approval-title"></div><div class="exec-approval-actions"></div></div>';
      const onDecideFor = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
      Object.assign(host, {
        props: {
          queue: [
            { id: "first", kind: "exec", request: { command: "first" } },
            {
              id: "fixture-private-id",
              kind: "exec",
              request: {
                command: "fixture-private-command",
                sessionKey: "agent:metre:fixture-private-session",
                allowedDecisions: ["deny"],
              },
            },
          ],
          onDecideFor,
        },
      });
      document.body.append(host);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        controller!.paintApproval();
        const row = host.querySelector<HTMLElement>(".pk-perm-q__row")!;
        const deny = row.querySelector<HTMLButtonElement>("button")!;
        expect(deny.textContent).toBe("拒绝");
        deny.click();
        expect(deny.disabled).toBe(true);
        expect(warn).not.toHaveBeenCalled();
        await flush();
        expect(deny.disabled).toBe(false);
        expect(row.dataset.error).toBe(
          kind === "Chinese" ? "没批成：这条审批已经过期" : "没批成：网关暂时没有回应，请稍后再试",
        );
        // The entire diagnostic is a fixed classification, never the original
        // request, Throwable, stack, session key or other gateway data.
        expect(warn.mock.calls).toEqual([["[pinkie-metre-perm] approval decision failed"]]);
        expect(onDecideFor.mock.calls).toEqual([["fixture-private-id", "deny"]]);
        expect(request.mock.calls.some((c) => c[0].endsWith(".approval.resolve"))).toBe(false);
        deny.click();
        await flush();
        expect(row.querySelector(".pk-perm-q__done")?.textContent).toBe("已拒绝");
        expect(onDecideFor.mock.calls).toEqual([
          ["fixture-private-id", "deny"],
          ["fixture-private-id", "deny"],
        ]);
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        warn.mockRestore();
      }
    },
  );
  it("I4 does not send when plan-mode disable fails", async () => {
    await start();
    detail();
    handlers["pinkie.metre.planMode.set"] = () => {
      throw new Error("offline");
    };
    clickText("照这个方案做");
    await flush();
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toHaveLength(0);
    expect(controller!.snapshot().planOn).toBe(true);
  });
  it("N1 respects the existing decision policy, including no notification", async () => {
    await start();
    target!["__pinkieRunNotify"] = {
      decide: () => ({ title: false, attention: false, system: false }),
    };
    event("exec.approval.requested", { id: "p", request: { sessionKey: key } });
    expect(notify).not.toHaveBeenCalled();
    expect(document.title).toBe("Fixture");
  });
  it("A2 refuses non-quota or expired recovery times and late failure records after a new run", async () => {
    await start();
    handlers["pinkie.model.failure"] = () => ({
      failure: { kind: "network", resetAt: new Date(Date.now() + 1000).toISOString() },
    });
    event("chat", { sessionKey: key, state: "error" });
    await flush();
    expect(controller!.snapshot().resume).toBeNull();
    handlers["pinkie.model.failure"] = () => ({
      failure: { kind: "account", resetAt: new Date(Date.now() - 1000).toISOString() },
    });
    event("chat", { sessionKey: key, state: "error" });
    await flush();
    expect(controller!.snapshot().resume).toBeNull();
    let release!: (value: unknown) => void;
    handlers["pinkie.model.failure"] = () =>
      new Promise((r) => {
        release = r;
      });
    event("chat", { sessionKey: key, state: "error" });
    event("agent", { sessionKey: key, stream: "lifecycle", data: { phase: "start" } });
    release({ failure: { kind: "account", resetAt: new Date(Date.now() + 1000).toISOString() } });
    await flush();
    expect(controller!.snapshot().resume).toBeNull();
  });
  it("disposes watchers, timers and owned nodes; remount does not duplicate on composer replacement", async () => {
    await start();
    detail();
    const controls = document.querySelector(".agent-chat__composer-controls")!;
    controls.replaceChildren();
    controller!.paint();
    controller!.paint();
    expect(document.querySelectorAll(".pk-perm-chips")).toHaveLength(1);
    expect(document.querySelector(".pk-perm-pop")).toBeNull();
    controller!.scheduleResume(key, Date.now() + 1000);
    controller!.dispose();
    await vi.advanceTimersByTimeAsync(30000);
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toHaveLength(0);
    expect(watch.mock.results[0].value.disconnect).toHaveBeenCalledOnce();
    expect(poll.mock.results[0].value.stop).toHaveBeenCalledOnce();
    expect(target!.PinkieMetrePerm).toBeUndefined();
    expect(document.querySelector(".pk-perm-chips")).toBeNull();
  });
  it("barrel boot waits for the actual app and shared observer, leaving helper imports inert", async () => {
    perm.bootMetrePerm(target);
    await flush();
    expect(target!.PinkieMetrePerm).toBeUndefined();
    document.body.append(document.createElement("openclaw-app"));
    perm.bootMetrePerm(target);
    await flush();
    controller = target!.PinkieMetrePerm as typeof controller;
    expect(controller).not.toBeNull();
    expect(watch).toHaveBeenCalledOnce();
    perm.bootMetrePerm(target);
    await flush();
    expect(watch).toHaveBeenCalledOnce();
  });
  it("refreshes only the relevant data on plan, final and periodic quota events", async () => {
    await start();
    await vi.advanceTimersByTimeAsync(600);
    request.mockClear();
    event("agent", { sessionKey: key, stream: "tool", data: { name: "plan_update" } });
    await vi.advanceTimersByTimeAsync(300);
    expect(request.mock.calls.map((c) => c[0])).toEqual(["pinkie.plan.get"]);
    request.mockClear();
    event("chat", { sessionKey: key, state: "final" });
    await vi.advanceTimersByTimeAsync(600);
    expect(request.mock.calls.map((c) => c[0])).toEqual(["sessions.usage", "pinkie.project.bind"]);
    request.mockClear();
    poll.mock.calls[0][0]();
    await flush();
    expect(request.mock.calls.map((c) => c[0])).toEqual(["usage.status"]);
  });
  it("A2 stays bound to the original Metre session while another mode or session is selected", async () => {
    await start();
    controller!.scheduleResume(key, Date.now() + 1000);
    root.setAttribute("data-laolao-mode", "classic");
    event("agent", { sessionKey: peer, stream: "lifecycle", data: { phase: "start" } });
    await vi.advanceTimersByTimeAsync(21000);
    expect(request.mock.calls.filter((c) => c[0] === "chat.send")).toEqual([
      ["chat.send", expect.objectContaining({ sessionKey: key }), 30000],
    ]);
  });
  it("opens its list above the whole draft box, not over the typed text", async () => {
    const controls = document.querySelector(".agent-chat__composer-controls")!;
    const input = document.createElement("div");
    input.className = "agent-chat__input";
    controls.replaceWith(input);
    input.append(controls);
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 600, 700, 90));
    await start();
    const chip = getChip();
    vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(new DOMRect(860, 660, 28, 28));
    chip.click();
    // jsdom gives the list no height, so its bottom edge lands 8px above the box.
    expect(document.querySelector<HTMLElement>(".pk-perm-pop")!.style.top).toBe("592px");
  });
});
