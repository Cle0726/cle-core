/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { installNativeRpc, resetNativeRpcForTests } from "../native-rpc-boot.ts";
import { installNativeBridgePage } from "./native-bridge-page.ts";
import { createNativeRpc, MODE_AGENT, MODE_LABEL } from "./native-rpc.ts";

type Installed = {
  openSettings: () => void;
  shouldNotify: (key: string) => boolean;
  onChat: (payload: unknown) => Promise<void>;
};

const remove = new Set<() => void>();
const key = "agent:main:example";

function fixture(state: DocumentReadyState = "complete") {
  let ms = 1000;
  const assign = vi.fn();
  const click = vi.fn();
  const request = vi.fn(async (method: string): Promise<unknown> => {
    if (method === "sessions.list") {
      return { sessions: [{ key, label: "示例" }] };
    }
    if (method === "pinkie.prefs.get") {
      return { notify: { done: true, waiting: true } };
    }
    return {};
  });
  const postMessage = vi.fn();
  const query = vi.fn(() => null) as ReturnType<typeof vi.fn>;
  const focus = vi.fn(() => true);
  const win = Object.assign(new EventTarget(), {
    location: { href: `http://localhost/chat?session=${key}`, hash: "#section", assign },
    document: {
      readyState: state,
      visibilityState: "visible",
      hidden: false,
      hasFocus: focus,
      querySelector: query,
      querySelectorAll: () => [],
    },
    webkit: { messageHandlers: { pinkieNative: { postMessage } } },
    __pinkieNativeBridge: undefined as Installed | undefined,
    __pinkieNotifyLog: [] as Array<Record<string, unknown>>,
    __pinkieNotifyTest: { forceBackground: false },
    __laolaoAskUser: { parseRecord: (s: string) => ({ question: s }) },
  });
  const controller = createNativeRpc({ win, request });
  remove.add(controller.dispose);
  remove.add(
    installNativeBridgePage({
      win: win as unknown as Parameters<typeof installNativeBridgePage>[0]["win"],
      controller,
      now: () => ms,
      currentKey: () => key,
      agentOf: () => "main",
      modeAgents: MODE_AGENT,
      modeLabels: MODE_LABEL,
      hasNative: () => true,
    }),
  );
  return {
    win,
    assign,
    click,
    query,
    focus,
    request,
    postMessage,
    controller,
    advance: (n: number) => {
      ms += n;
    },
  };
}

afterEach(() => {
  for (const dispose of [...remove].toReversed()) {
    dispose();
  }
  remove.clear();
  resetNativeRpcForTests();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("native shell bridge", () => {
  it("routes shell settings through the link or the exact hash-preserving fallback", () => {
    const { win, assign, query, click } = fixture();
    query.mockReturnValueOnce({ click });
    win["__pinkieNativeBridge"]?.openSettings();
    expect(click).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
    win.dispatchEvent(new CustomEvent("pinkie-native", { detail: { type: "openSettings" } }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/settings/general#section");
  });

  it("only suppresses foreground notifications for the open session", () => {
    const { win, focus } = fixture();
    const bridge = win["__pinkieNativeBridge"]!;
    expect(bridge.shouldNotify(key)).toBe(false);
    expect(bridge.shouldNotify("agent:main:other")).toBe(true);
    focus.mockReturnValue(false);
    expect(bridge.shouldNotify(key)).toBe(true);
    focus.mockReturnValue(true);
    win.document.visibilityState = "hidden";
    expect(bridge.shouldNotify(key)).toBe(true);
    win.document.visibilityState = "visible";
    win["__pinkieNotifyTest"].forceBackground = true;
    expect(bridge.shouldNotify(key)).toBe(true);
  });

  it("tracks long runs and deduplicates terminal diagnostics without sending native notifications", async () => {
    const { win, advance, postMessage } = fixture();
    win["__pinkieNotifyTest"].forceBackground = true;
    win.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { event: "agent", payload: { runId: "long", sessionKey: key } },
      }),
    );
    const bridge = win["__pinkieNativeBridge"]!;
    const final = {
      state: "final",
      runId: "long",
      sessionKey: key,
      message: { content: "**完成**" },
    };
    advance(20_000);
    await Promise.all([bridge.onChat(final), bridge.onChat(final)]);
    await bridge.onChat({ ...final, runId: "short" });
    await bridge.onChat({ ...final, runId: "aborted", state: "aborted" });
    await bridge.onChat({ ...final, runId: "sub", sessionKey: "agent:main:subagent:run" });
    expect(win["__pinkieNotifyLog"]).toEqual([
      {
        type: "notify",
        id: "long",
        kind: "done",
        sessionKey: key,
        title: "碧琪 · 示例",
        body: "完成",
      },
    ]);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("uses ask-user results and honors the waiting/done preferences independently", async () => {
    const { win, request } = fixture();
    win["__pinkieNotifyTest"].forceBackground = true;
    request.mockImplementation(async (method) =>
      method === "pinkie.prefs.get" ? { notify: { done: false, waiting: true } } : {},
    );
    const event = (name: string, payload: unknown) =>
      win.dispatchEvent(
        new CustomEvent("pinkie:gateway-event", {
          detail: { event: name, payload },
        }),
      );
    event("agent", { runId: "waiting", sessionKey: key });
    event("session.tool", {
      runId: "waiting",
      stream: "tool",
      data: { name: "ask_user", phase: "result", result: "继续吗？" },
    });
    const bridge = win["__pinkieNativeBridge"]!;
    await bridge.onChat({ state: "final", runId: "waiting", sessionKey: key });
    await bridge.onChat({ state: "error", runId: "err", sessionKey: key, errorMessage: "出错" });
    expect(win["__pinkieNotifyLog"].map((e) => [e.kind, e.body])).toEqual([
      ["waiting", "等你回答：继续吗？"],
    ]);
  });

  it("yields if a deferred legacy script claims the bridge, without a native event handler", () => {
    const { win, assign } = fixture("interactive");
    const legacy = { openSettings: vi.fn(), shouldNotify: vi.fn(), onChat: vi.fn() };
    win["__pinkieNativeBridge"] = legacy;
    win.dispatchEvent(new Event("load"));
    win.dispatchEvent(new CustomEvent("pinkie-native", { detail: { type: "openSettings" } }));
    expect(win["__pinkieNativeBridge"]).toBe(legacy);
    expect(assign).not.toHaveBeenCalled();
  });

  it("publishes the contract through the actual boot entry without changing the transport globals", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
    const carrier = window as unknown as Record<string, unknown>;
    expect(installNativeRpc()).not.toBeNull();
    const bridge = carrier["__pinkieNativeBridge"] as Installed | undefined;
    expect(typeof carrier.pinkieNative).toBe("function");
    expect(typeof carrier["__pinkieNativeReply"]).toBe("function");
    expect(typeof bridge?.openSettings).toBe("function");
    expect(typeof bridge?.shouldNotify).toBe("function");
    expect(typeof bridge?.onChat).toBe("function");
    resetNativeRpcForTests();
    expect(carrier["__pinkieNativeBridge"]).toBeUndefined();
  });
});

describe("native context lease lifecycle (inert synthetic shell)", () => {
  function event(win: EventTarget, name: string) {
    win.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", { detail: { event: name, payload: {} } }),
    );
  }

  it("keeps sending running heartbeats, retries a failed empty context and suppresses only acknowledged empties", async () => {
    vi.useFakeTimers();
    const { win, request, postMessage, controller } = fixture();
    let running = true;
    request.mockImplementation(async () => ({
      sessions: running
        ? [
            { key, label: "合成运行", hasActiveRun: true },
            { key: "agent:main:subagent:test", label: "不应出现", hasActiveRun: true },
          ]
        : [],
    }));
    postMessage.mockImplementation((message: unknown) => {
      const sent = message as { reqId: string; running: unknown[] };
      // A rejected clear must not turn into a locally acknowledged signature.
      controller.handleReply(sent.reqId, { ok: sent.running.length > 0 });
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage.mock.calls[0][0]).toMatchObject({
      type: "context",
      running: [{ key, title: "合成运行" }],
    });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(postMessage).toHaveBeenCalledTimes(2);
    running = false;
    event(win, "sessions.changed");
    await vi.advanceTimersByTimeAsync(400);
    expect(postMessage).toHaveBeenCalledTimes(3);
    expect(postMessage.mock.calls[2][0]).toMatchObject({ type: "context", running: [] });
    postMessage.mockImplementation((message: unknown) => {
      controller.handleReply((message as { reqId: string }).reqId, { ok: true });
    });
    await vi.advanceTimersByTimeAsync(14_600);
    expect(postMessage).toHaveBeenCalledTimes(4);
    expect(postMessage.mock.calls[3][0]).toMatchObject({ type: "context", running: [] });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(postMessage).toHaveBeenCalledTimes(4);
  });

  it("invalidates stale running snapshots and sends only the trailing context", async () => {
    vi.useFakeTimers();
    const { win, request, postMessage, controller } = fixture();
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    request.mockResolvedValueOnce({
      sessions: [{ key: "agent:main:new", label: "新会话", status: "running" }],
    });
    postMessage.mockImplementation((message: unknown) =>
      controller.handleReply((message as { reqId: string }).reqId, { ok: true }),
    );
    await vi.advanceTimersByTimeAsync(3000);
    event(win, "sessions.changed");
    await vi.advanceTimersByTimeAsync(400);
    expect(request).toHaveBeenCalledTimes(1);
    finish({ sessions: [{ key: "agent:main:old", label: "旧会话", status: "running" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage.mock.calls[0][0]).toMatchObject({
      running: [{ key: "agent:main:new", title: "新会话" }],
    });
  });

  it("does not renew a lease after a deferred native owner replacement", async () => {
    vi.useFakeTimers();
    const { win, request, postMessage } = fixture();
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(3000);
    const legacy = { openSettings: vi.fn(), shouldNotify: vi.fn(), onChat: vi.fn() };
    win["__pinkieNativeBridge"] = legacy;
    finish({ sessions: [{ key, status: "running" }] });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(postMessage).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
    expect(win["__pinkieNativeBridge"]).toBe(legacy);
  });

  it("does not send a quick ask after the initiating page owner is replaced", async () => {
    const { win, request } = fixture();
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    win.dispatchEvent(
      new CustomEvent("pinkie-native", {
        detail: { type: "quickAsk", mode: "chat", text: "合成草稿" },
      }),
    );
    expect(request.mock.calls[0][0]).toBe("sessions.create");
    win["__pinkieNativeBridge"] = { openSettings: vi.fn(), shouldNotify: vi.fn(), onChat: vi.fn() };
    finish({ key: "agent:main:synthetic" });
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledOnce();
  });
});
