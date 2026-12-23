// K8-3 W5: ComposerLiveWiring 全闭环单元测试（零 DOM 全局，零真网络，零 any）。

import { describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "../state/workspace-prefs-bridge.js";
import {
  buildChatSendParams,
  composeMessageWithQuote,
  COMPOSER_QUOTE_SET_EVENT,
  ComposerLiveWiring,
  DEFAULT_METRE_SLASH_COMMANDS,
  mapToSanitizedRuntimeError,
  projectGatewaySlashCommands,
  TEMPO_DEFAULT_STORAGE_KEY,
  TEMPO_SESSION_STORAGE_KEY,
  type ComposerLiveEventTarget,
} from "./composer-live-wiring.js";
import {
  COMPOSER_ATTACH_EVENT,
  COMPOSER_ATTACHMENT_REMOVE_EVENT,
  COMPOSER_QUOTE_CLEAR_EVENT,
} from "../components/composer/metre-composer-bar.js";
import {
  QUEUE_CLEAR_EVENT,
  QUEUE_RESUME_EVENT,
  QUEUE_EDIT_EVENT,
  QUEUE_REMOVE_EVENT,
  QUEUE_REORDER_EVENT,
  QUEUE_STEER_EVENT,
} from "../components/composer/metre-queue-strip.js";
import { MetreTempoChangeEvent } from "../components/composer/metre-tempo-chip.js";
import { mapError } from "../components/error-boundary/error-zh-mapper.js";

import { GatewayConnectionError } from "../transport/gateway-client.js";

class FakeEventTarget extends EventTarget implements ComposerLiveEventTarget {}

function dispatch(target: EventTarget, type: string, detail?: unknown): void {
  target.dispatchEvent(new CustomEvent(type, { detail }));
}

function createWiringHarness(options?: {
  initialSendKey?: "enter" | "modifier-enter";
  storage?: ReturnType<typeof createMemoryStorage>;
  readAttachmentContent?: (file: Blob) => Promise<string | undefined>;
}) {
  let seq = 0;
  let nowMs = 1_000;
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;

  const storage = options?.storage ?? createMemoryStorage();
  const request = vi.fn<(method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>>(
    async () => ({ ok: true }),
  );
  const refreshSessions = vi.fn<() => Promise<void>>(async () => {});
  const onChange = vi.fn<() => void>();
  const onOptimisticUserMessage =
    vi.fn<(entry: { sessionKey: string; text: string; idempotencyKey: string }) => void>();
  const onRestoreDraft = vi.fn<(text: string) => void>();

  const wiring = new ComposerLiveWiring({
    rpc: { request },
    storage,
    refreshSessions,
    onChange,
    onOptimisticUserMessage,
    onRestoreDraft,
    ...(options?.readAttachmentContent ? { readAttachmentContent: options.readAttachmentContent } : {}),
    createId: () => `seq-${++seq}`,
    now: () => nowMs,
    scheduler: {
      setTimeout: (fn) => {
        const id = nextTimerId++;
        timers.set(id, fn);
        return id;
      },
      clearTimeout: (handle) => {
        timers.delete(handle as number);
      },
    },
    ...(options?.initialSendKey ? { initialSendKey: options.initialSendKey } : {}),
  });

  const target = new FakeEventTarget();
  const unbind = wiring.bind(target);

  return {
    wiring,
    target,
    unbind,
    storage,
    request,
    refreshSessions,
    onChange,
    onOptimisticUserMessage,
    onRestoreDraft,
    advanceTime: (deltaMs: number) => {
      nowMs += deltaMs;
    },
    fireAllTimers: () => {
      const fns = [...timers.values()];
      timers.clear();
      for (const fn of fns) {
        fn();
      }
    },
  };
}

describe("ComposerLiveWiring pure helpers", () => {
  it("formats quoted reply context cleanly inside message text", () => {
    expect(composeMessageWithQuote("继续检查", null)).toBe("继续检查");
    expect(
      composeMessageWithQuote("按这个改", {
        messageId: "m-1",
        excerpt: "第一行\n  第二行",
        authorLabel: "Metre",
      }),
    ).toBe("> 引用 Metre：第一行 第二行\n\n按这个改");
  });

  it("builds schema-valid chat.send params containing only allowed wire keys", () => {
    const params = buildChatSendParams({
      sessionKey: "agent:metre:s1",
      message: "你好",
      idempotencyKey: "k-1",
      thinking: "high",
      attachments: [
        { type: "code", fileName: "app.ts", size: 64, mimeType: "text/plain", content: "Y29uc3Q=" },
      ],
    });
    expect(params).toStrictEqual({
      sessionKey: "agent:metre:s1",
      message: "你好",
      idempotencyKey: "k-1",
      thinking: "high",
      attachments: [
        { type: "code", fileName: "app.ts", size: 64, mimeType: "text/plain", content: "Y29uc3Q=" },
      ],
    });
  });

  it("sanitizes raw errors with stack, Windows/Unix paths, and credentials into safe Chinese copy", () => {
    const raw = new Error(
      "401 Unauthorized: Bearer sk-secretkey9988776655443322 at C:\\Users\\alice\\secret\\config.json and /home/alice/.ssh/id_rsa",
    );
    raw.stack = "Error: fail\n    at send (C:\\Users\\alice\\app\\main.ts:42:9)";

    const result = mapToSanitizedRuntimeError(raw, "发送失败");
    expect(result.mapped.category).toBe("auth-expired");
    expect(result.mapped.title).toBe("登录状态已失效");
    expect(result.toastMessage).toBe("发送失败：登录状态已失效，请重新登录后再试");
    expect(result.runtimeError.stack).toBeUndefined();

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("sk-secretkey");
    expect(serialized).not.toContain("C:\\Users\\alice");
    expect(serialized).not.toContain("/home/alice");
    expect(serialized).not.toContain("at send");

    // Re-running through MetreErrorCard's mapError preserves category and remains leak-free.
    const cardView = mapError(result.runtimeError);
    expect(cardView.category).toBe("auth-expired");
    expect(cardView.title).toBe("登录状态已失效");
  });

  it("projects gateway commands.list payload and keeps default slash commands", () => {
    const commands = projectGatewaySlashCommands({
      commands: [
        { name: "/review", description: "代码审阅" },
        { name: "compact", description: "ignored English" },
        { name: "bad name with spaces", description: "skip" },
      ],
    });
    expect(commands.find((cmd) => cmd.id === "review")).toStrictEqual({
      id: "review",
      label: "/review",
      hint: "代码审阅",
    });
    expect(commands.find((cmd) => cmd.id === "compact")?.hint).toBe("压缩上下文");
    expect(commands.some((cmd) => cmd.id === "new")).toBe(true);
    expect(projectGatewaySlashCommands(null)).toStrictEqual(DEFAULT_METRE_SLASH_COMMANDS);
  });
});

describe("ComposerLiveWiring streaming queue, steer, cancel, and auto-dequeue", () => {
  it("enqueues submissions while streaming === true without calling overlapping chat.send", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({
      sessionKey: "s1",
      streaming: true,
      locked: false,
      connected: true,
    });

    const first = await h.wiring.submit({ sessionKey: "s1", text: "排队第一条" });
    const second = await h.wiring.submit({ sessionKey: "s1", text: "排队第二条" });

    expect(first.kind).toBe("queued");
    expect(second.kind).toBe("queued");
    expect(h.request).not.toHaveBeenCalled();
    expect(h.wiring.getState().queuedItems.map((item) => item.text)).toStrictEqual([
      "排队第一条",
      "排队第二条",
    ]);
  });

  it("auto-dequeues FIFO when streaming transitions true -> false and sends next item", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    await h.wiring.submit({ sessionKey: "s1", text: "下一轮问题" });
    await h.wiring.submit({ sessionKey: "s1", text: "再下一轮问题" });
    expect(h.request).not.toHaveBeenCalled();

    // Turn ends: streaming true -> false triggers auto-dequeue of head item only.
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });
    await vi.waitFor(() => expect(h.request).toHaveBeenCalledOnce());

    expect(h.request).toHaveBeenCalledWith(
      "chat.send",
      expect.objectContaining({ sessionKey: "s1", message: "下一轮问题" }),
    );
    await vi.waitFor(() =>
      expect(h.wiring.getState().queuedItems.map((item) => item.text)).toStrictEqual(["再下一轮问题"]),
    );

    // Next turn runs then finishes -> second queued item drains automatically.
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });
    await vi.waitFor(() => expect(h.request).toHaveBeenCalledTimes(2));
    expect(h.request).toHaveBeenLastCalledWith(
      "chat.send",
      expect.objectContaining({ sessionKey: "s1", message: "再下一轮问题" }),
    );
    await vi.waitFor(() => expect(h.wiring.getState().queuedItems).toHaveLength(0));
  });

  it("supports cancel single item, reorder, edit-restore, clear, and immediate steer via DOM events", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    const a = await h.wiring.submit({ sessionKey: "s1", text: "第一条" });
    const b = await h.wiring.submit({ sessionKey: "s1", text: "第二条" });
    const c = await h.wiring.submit({ sessionKey: "s1", text: "第三条" });

    // Reorder b up -> [b, a, c]
    dispatch(h.target, QUEUE_REORDER_EVENT, { id: b.queueItemId, direction: "up" });
    expect(h.wiring.getState().queuedItems.map((item) => item.text)).toStrictEqual([
      "第二条",
      "第一条",
      "第三条",
    ]);

    // Cancel single item a -> [b, c]
    dispatch(h.target, QUEUE_REMOVE_EVENT, { id: a.queueItemId });
    expect(h.wiring.getState().queuedItems.map((item) => item.text)).toStrictEqual(["第二条", "第三条"]);

    // Edit c pops it back into composer draft -> [b]
    dispatch(h.target, QUEUE_EDIT_EVENT, { id: c.queueItemId });
    expect(h.onRestoreDraft).toHaveBeenCalledWith("第三条");
    expect(h.wiring.getState().queuedItems.map((item) => item.text)).toStrictEqual(["第二条"]);

    // Steer b while still streaming -> interrupts the turn (chat.abort) then sends b once.
    dispatch(h.target, QUEUE_STEER_EVENT, { id: b.queueItemId });
    await vi.waitFor(() => expect(h.request).toHaveBeenCalledTimes(2));
    expect(h.request.mock.calls.map(([method]) => method)).toStrictEqual(["chat.abort", "chat.send"]);
    expect(h.request).toHaveBeenNthCalledWith(1, "chat.abort", { sessionKey: "s1" });
    expect(h.request).toHaveBeenNthCalledWith(
      2,
      "chat.send",
      expect.objectContaining({ sessionKey: "s1", message: "第二条" }),
    );
    await vi.waitFor(() => expect(h.wiring.getState().queuedItems).toHaveLength(0));

    // Queue another and clear all for session.
    await h.wiring.submit({ sessionKey: "s1", text: "待清空" });
    dispatch(h.target, QUEUE_CLEAR_EVENT);
    expect(h.wiring.getState().queuedItems).toHaveLength(0);
  });

  it("插话 while running: abort then send exactly once, never shows 确认追加中", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    const item = await h.wiring.submit({ sessionKey: "s1", text: "马上改方向" });
    let releaseAbort!: () => void;
    h.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseAbort = () => resolve({ ok: true, aborted: true });
        }),
    );

    const first = h.wiring.steerQueuedItem(item.queueItemId!);
    // A second click while the interrupt is in flight is ignored (no double send).
    expect(await h.wiring.steerQueuedItem(item.queueItemId!)).toBe(false);
    const pending = h.wiring.getState().queuedItems[0];
    expect(pending?.kind).toBeUndefined();
    expect(pending?.sendState).toBe("unconfirmed");

    releaseAbort();
    expect(await first).toBe(true);
    expect(h.request.mock.calls.map(([method]) => method)).toStrictEqual(["chat.abort", "chat.send"]);
    expect(h.request).toHaveBeenNthCalledWith(1, "chat.abort", { sessionKey: "s1" });
    expect(h.request).toHaveBeenNthCalledWith(
      2,
      "chat.send",
      expect.objectContaining({ sessionKey: "s1", message: "马上改方向", idempotencyKey: item.idempotencyKey }),
    );
    expect(h.wiring.getState().queuedItems).toHaveLength(0);
  });

  it("插话 holds turn-end auto-dequeue so the steered item goes out before older queued items", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    const older = await h.wiring.submit({ sessionKey: "s1", text: "结束后再发" });
    const steer = await h.wiring.submit({ sessionKey: "s1", text: "现在就发" });
    let releaseAbort!: () => void;
    h.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseAbort = () => resolve({ ok: true, aborted: true });
        }),
    );

    const steering = h.wiring.steerQueuedItem(steer.queueItemId!);
    // The aborted turn ends while chat.abort is still in flight: must not drain "结束后再发".
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });
    releaseAbort();
    expect(await steering).toBe(true);

    const sends = h.request.mock.calls.filter(([method]) => method === "chat.send");
    expect(sends).toHaveLength(1);
    expect(sends[0]?.[1]).toMatchObject({ message: "现在就发" });
    expect(h.wiring.getState().queuedItems.map((entry) => entry.id)).toStrictEqual([older.queueItemId]);

    // The new turn (the steered message) runs and ends -> the older item drains normally.
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });
    await vi.waitFor(() =>
      expect(h.request).toHaveBeenLastCalledWith(
        "chat.send",
        expect.objectContaining({ message: "结束后再发" }),
      ),
    );
  });

  it("插话 does not send when chat.abort fails; the item stays queued as failed", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    const item = await h.wiring.submit({ sessionKey: "s1", text: "打断失败测试" });
    h.request.mockRejectedValueOnce(new Error("request timed out at /Users/dev/secret.ts"));

    expect(await h.wiring.steerQueuedItem(item.queueItemId!)).toBe(false);
    expect(h.request).toHaveBeenCalledOnce();
    expect(h.request).toHaveBeenCalledWith("chat.abort", { sessionKey: "s1" });
    expect(h.wiring.getState().queuedItems[0]?.sendState).toBe("failed");
    expect(h.wiring.getRuntimeError()?.message).not.toContain("/Users/dev");
  });

  it("插话 on an idle session sends directly without chat.abort", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({
      sessionKey: "s1",
      streaming: false,
      locked: false,
      connected: true,
    });
    // Force this submit to queue without locking the whole application.
    const item = await h.wiring.submit({ sessionKey: "s1", text: "空闲时插话", streaming: true });
    expect(h.request).not.toHaveBeenCalled();

    expect(await h.wiring.steerQueuedItem(item.queueItemId!)).toBe(true);
    expect(h.request.mock.calls.map(([method]) => method)).toStrictEqual(["chat.send"]);
  });

  it("retains failed queued item with sendState='failed' and surfaces Chinese error on steer failure", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    const item = await h.wiring.submit({ sessionKey: "s1", text: "插话失败测试" });
    // chat.abort succeeds (default mock); the follow-up chat.send fails.
    h.request
      .mockResolvedValueOnce({ ok: true, aborted: true })
      .mockRejectedValueOnce(new Error("request timed out at /Users/dev/secret.ts"));

    dispatch(h.target, QUEUE_STEER_EVENT, { id: item.queueItemId });
    await vi.waitFor(() => expect(h.wiring.getRuntimeError()).not.toBeNull());

    expect(h.wiring.getState().queuedItems[0]?.sendState).toBe("failed");
    expect(h.wiring.getRuntimeError()?.name).toBe("网络请求超时");
    expect(h.wiring.getRuntimeError()?.message).not.toContain("/Users/dev");
    expect(h.wiring.getToasts()[0]?.message).toContain("网络请求超时");
  });

  it("does not drain queue while locked or across different sessions", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: true, locked: false, connected: true });
    await h.wiring.submit({ sessionKey: "s1", text: "仅属于 s1" });

    // Switch to idle s2 -> must not drain s1.
    h.wiring.syncSessionState({ sessionKey: "s2", streaming: false, locked: false, connected: true });
    await Promise.resolve();
    expect(h.request).not.toHaveBeenCalled();

    // Locked s1 turning idle -> must not drain and must hide queue items.
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: true, connected: true });
    await Promise.resolve();
    expect(h.request).not.toHaveBeenCalled();
    expect(h.wiring.getState().queuedItems).toHaveLength(0);
  });
});

describe("ComposerLiveWiring tempo persistence, error surfacing, attachments, quote, and slash commands", () => {
  it("persists metre-tempo-change per session and sends thinking parameter in chat.send", async () => {
    const storage = createMemoryStorage();
    const h = createWiringHarness({ storage });
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });

    h.target.dispatchEvent(new MetreTempoChangeEvent("high"));
    expect(h.wiring.getState().tempoTier).toBe("high");
    expect(storage.getItem(TEMPO_DEFAULT_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(TEMPO_SESSION_STORAGE_KEY)).toContain('"s1":"high"');

    await h.wiring.submit({ sessionKey: "s1", text: "深度分析一下" });
    expect(h.request).toHaveBeenCalledWith(
      "chat.send",
      expect.objectContaining({
        sessionKey: "s1",
        message: "深度分析一下",
        thinking: "high",
      }),
    );

    // Reloading into a fresh ComposerLiveWiring restores persisted tier.
    const reloaded = createWiringHarness({ storage });
    reloaded.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });
    expect(reloaded.wiring.getState().tempoTier).toBe("high");
  });

  it("preserves explicit session commands on the wire without clearing the browser's per-turn choice", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "A", streaming: false, locked: false, connected: true });
    h.target.dispatchEvent(new MetreTempoChangeEvent("high"));
    const messages = ["/think off", "/think default", "/think low", "hello", "/think off and explain"];
    for (const text of messages) {
      await h.wiring.submit({ sessionKey: "A", text });
    }
    expect(h.request.mock.calls.map(([method, params]) => [method, params?.message])).toEqual(
      messages.map(text => ["chat.send", text]));
    for (const [, params] of h.request.mock.calls.slice(0, 3)) {
      expect(params).not.toHaveProperty("thinking");
    }
    for (const [, params] of h.request.mock.calls.slice(3)) {
      expect(params?.thinking).toBe("high");
    }
    expect(h.wiring.getState().tempoTier).toBe("high");
  });

  it("does not leak A's choice into B, including old mirrored defaults after restart", async () => {
    const storage = createMemoryStorage();
    storage.setItem(TEMPO_SESSION_STORAGE_KEY, JSON.stringify({ A: "high" }));
    storage.setItem(TEMPO_DEFAULT_STORAGE_KEY, "high"); // old A-only user
    const h = createWiringHarness({ storage });
    const select = (sessionKey: string) =>
      h.wiring.syncSessionState({ sessionKey, streaming: false, locked: false, connected: true });
    select("B");
    expect(h.wiring.getState().tempoTier).toBe("inherit");
    await h.wiring.submit({ sessionKey: "B", text: "use server default" });
    expect(h.request.mock.calls.at(-1)?.[1]).not.toHaveProperty("thinking");
    h.target.dispatchEvent(new MetreTempoChangeEvent("off"));
    expect(h.wiring.getState().tempoTier).toBe("off");
    await h.wiring.submit({ sessionKey: "B", text: "explicit off" });
    expect(h.request.mock.calls.at(-1)?.[1]).toHaveProperty("thinking", "off");
    h.target.dispatchEvent(new MetreTempoChangeEvent("inherit"));
    select("A");
    expect(h.wiring.getState().tempoTier).toBe("high");
    h.target.dispatchEvent(new MetreTempoChangeEvent("inherit"));
    // Removing all local overrides must not resurrect the stale old mirror.
    const reload = createWiringHarness({ storage });
    await reload.wiring.submit({ sessionKey: "B", text: "reset" });
    expect(reload.request.mock.calls.at(-1)?.[1]).not.toHaveProperty("thinking");
  });

  it("preserves a legacy default set with no session, separately from later scoped overrides", async () => {
    const storage = createMemoryStorage();
    storage.setItem(TEMPO_DEFAULT_STORAGE_KEY, "low");
    const h = createWiringHarness({ storage });
    h.wiring.setTempoTier("high", "A");
    const reload = createWiringHarness({ storage });
    await reload.wiring.submit({ sessionKey: "B", text: "global" });
    expect(reload.request.mock.calls.at(-1)?.[1]).toHaveProperty("thinking", "low");
    await reload.wiring.submit({ sessionKey: "A", text: "override" });
    expect(reload.request.mock.calls.at(-1)?.[1]).toHaveProperty("thinking", "high");
    reload.wiring.setTempoTier("inherit", null);
    await reload.wiring.submit({ sessionKey: "B", text: "gateway default" });
    expect(reload.request.mock.calls.at(-1)?.[1]).not.toHaveProperty("thinking");
  });

  it("preserves the original session-local tier in the queue, and omits thinking when inherited", async () => {
    const h = createWiringHarness();
    const select = (sessionKey: string, streaming: boolean) =>
      h.wiring.syncSessionState({ sessionKey, streaming, locked: false, connected: true });
    select("A", true);
    h.target.dispatchEvent(new MetreTempoChangeEvent("high"));
    await h.wiring.submit({ sessionKey: "A", text: "queued", idempotencyKey: "A1" });
    h.target.dispatchEvent(new MetreTempoChangeEvent("off"));
    select("B", false);
    expect(h.wiring.getState().tempoTier).toBe("inherit");
    await h.wiring.submit({ sessionKey: "B", text: "immediate", idempotencyKey: "B1" });
    expect(h.request.mock.calls.at(-1)?.[1]).not.toHaveProperty("thinking");
    select("A", false);
    await vi.waitFor(() => expect(h.request).toHaveBeenCalledWith("chat.send",
      expect.objectContaining({ idempotencyKey: "A1", thinking: "high" })));
    expect(h.request.mock.calls.map(([method]) => method)).toEqual(["chat.send", "chat.send"]);
  });

  it("surfaces Chinese runtimeError + toast on chat.send failure and clears error on dismiss or next success", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });
    h.request.mockRejectedValueOnce(new Error("429 Too Many Requests token=abc123secret"));

    await h.wiring.submit({ sessionKey: "s1", text: "触发限流" });
    const err = h.wiring.getRuntimeError();
    expect(err).not.toBeNull();
    expect(err?.name).toBe("请求过于频繁");
    expect(err?.message).not.toContain("abc123secret");
    expect(h.wiring.getToasts()).toHaveLength(1);
    expect(h.wiring.getToasts()[0]?.message).toContain("请求过于频繁");

    // Lock screen redacts toast copy.
    expect(h.wiring.getToasts(true)[0]?.message).toBe("•••");

    // Dismissing error card clears runtimeError; toast auto-expires on timer.
    dispatch(h.target, "metre-error-dismiss");
    expect(h.wiring.getRuntimeError()).toBeNull();

    h.advanceTime(5_000);
    h.fireAllTimers();
    expect(h.wiring.getToasts()).toHaveLength(0);
  });

  it("wires attachments add/remove/rejection-toast, quote set/clear, and assembles both into chat.send", async () => {
    const h = createWiringHarness({
      readAttachmentContent: async () => "aGVsbG8=",
    });
    h.wiring.syncSessionState({ sessionKey: "s1", streaming: false, locked: false, connected: true });

    const okFile = new File(["hello"], "design.md", { type: "text/markdown" });
    const hugeFile = {
      id: "huge-1",
      name: "huge.bin",
      size: 30 * 1024 * 1024,
    };
    dispatch(h.target, COMPOSER_ATTACH_EVENT, { files: [okFile] });
    h.wiring.addFiles([hugeFile]);

    expect(h.wiring.getState().attachments.entries).toHaveLength(1);
    expect(h.wiring.getState().attachments.entries[0]?.displayName).toBe("design.md");
    expect(h.wiring.getToasts().some((t) => t.message.includes("文件过大"))).toBe(true);

    dispatch(h.target, COMPOSER_QUOTE_SET_EVENT, {
      messageId: "msg-42",
      excerpt: "旧结论片段",
      authorLabel: "Metre",
    });
    expect(h.wiring.getState().quotedReply?.messageId).toBe("msg-42");

    // Clear then re-set quote to verify metre-composer-quote-clear.
    dispatch(h.target, COMPOSER_QUOTE_CLEAR_EVENT);
    expect(h.wiring.getState().quotedReply).toBeNull();
    dispatch(h.target, COMPOSER_QUOTE_SET_EVENT, {
      messageId: "msg-42",
      excerpt: "旧结论片段",
      authorLabel: "Metre",
    });

    await h.wiring.submit({ sessionKey: "s1", text: "补充说明" });

    expect(h.request).toHaveBeenCalledWith(
      "chat.send",
      expect.objectContaining({
        sessionKey: "s1",
        message: "> 引用 Metre：旧结论片段\n\n补充说明",
        attachments: [
          {
            type: "document",
            fileName: "design.md",
            size: 5,
            mimeType: "text/markdown",
            content: "aGVsbG8=",
          },
        ],
      }),
    );
    // Attachments and quote are consumed on submit.
    expect(h.wiring.getState().attachments.entries).toHaveLength(0);
    expect(h.wiring.getState().quotedReply).toBeNull();

    // Remove attachment event removes added entry.
    dispatch(h.target, COMPOSER_ATTACH_EVENT, { files: [okFile] });
    const addedId = h.wiring.getState().attachments.entries[0]!.file.id;
    dispatch(h.target, COMPOSER_ATTACHMENT_REMOVE_EVENT, { id: addedId });
    expect(h.wiring.getState().attachments.entries).toHaveLength(0);
  });

  it("refreshes slash commands from gateway commands.list and gracefully falls back on error", async () => {
    const h = createWiringHarness();
    h.request.mockResolvedValueOnce({
      commands: [{ name: "deploy", description: "发布检查" }],
    });

    await h.wiring.refreshSlashCommands();
    expect(h.request).toHaveBeenCalledWith("commands.list", { scope: "text" });
    expect(h.wiring.getState().slashCommands.some((cmd) => cmd.id === "deploy")).toBe(true);
    expect(h.wiring.getState().slashCommands.some((cmd) => cmd.id === "compact")).toBe(true);

    h.request.mockRejectedValueOnce(new Error("unsupported"));
    await expect(h.wiring.refreshSlashCommands()).resolves.toBeUndefined();
  });
});

describe("existing live queue: parking and ownership", () => {
  const state = (sessionKey: string, connected: boolean, streaming = false, locked = false) => ({
    sessionKey,
    connected,
    streaming,
    locked,
  });

  it("parks an offline submit and sends it once on reconnect with its original key", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState(state("a", false));
    const result = await h.wiring.submit({
      sessionKey: "a",
      text: "first",
      idempotencyKey: "retry-a",
    });
    expect(result.kind).toBe("queued");
    expect(h.request).not.toHaveBeenCalled();
    h.wiring.syncSessionState(state("a", true));
    h.wiring.syncSessionState(state("a", true));
    await vi.waitFor(() => expect(h.wiring.getState().queuedItems).toHaveLength(0));
    expect(h.request).toHaveBeenCalledExactlyOnceWith(
      "chat.send",
      expect.objectContaining({ idempotencyKey: "retry-a" }),
    );
  });

  it("replays an uncertain delivery only after reconnect, reusing the key without a second local echo", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState(state("a", true));
    h.target.dispatchEvent(new MetreTempoChangeEvent("high"));
    h.request.mockRejectedValueOnce(new GatewayConnectionError("disconnected"));
    await h.wiring.submit({ sessionKey: "a", text: "packet", idempotencyKey: "packet-key" });
    h.target.dispatchEvent(new MetreTempoChangeEvent("off"));
    expect(h.wiring.getState().queuedItems).toHaveLength(1);
    expect(h.wiring.getRuntimeError()).toBeNull();
    h.wiring.syncSessionState(state("a", false));
    h.wiring.syncSessionState(state("a", true));
    await vi.waitFor(() => expect(h.wiring.getState().queuedItems).toHaveLength(0));
    expect(h.request.mock.calls.map(([, params]) => params?.idempotencyKey)).toEqual([
      "packet-key",
      "packet-key",
    ]);
    expect(h.request.mock.calls.map(([, params]) => params?.thinking)).toEqual(["high", "high"]);
    expect(h.onOptimisticUserMessage).toHaveBeenCalledTimes(1);
  });

  it("stops at an error only for its own session and retries that head before its next item", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState(state("a", true));
    h.request.mockRejectedValueOnce(new Error("service rejected"));
    await h.wiring.submit({ sessionKey: "a", text: "a1", idempotencyKey: "a1" });
    await h.wiring.submit({ sessionKey: "a", text: "a2", idempotencyKey: "a2" });
    expect(await h.wiring.drainNextForSession("a")).toBe(false);
    expect(h.wiring.getState().queuePaused).toBe(true);
    await h.wiring.submit({ sessionKey: "b", text: "b1", idempotencyKey: "b1" });
    dispatch(h.target, QUEUE_RESUME_EVENT);
    await vi.waitFor(() =>
      expect(h.wiring.getState().queuedItems.map((item) => item.text)).toEqual(["a2"]),
    );
    expect(h.request.mock.calls.map(([, params]) => params?.idempotencyKey)).toEqual([
      "a1",
      "b1",
      "a1",
    ]);
  });

  it("stop pauses the pending queue through turn end; resume is inert while locked", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState(state("a", true, true));
    const item = await h.wiring.submit({ sessionKey: "a", text: "queued" });
    h.wiring.pauseQueued("a");
    h.wiring.syncSessionState(state("a", true, false, true));
    h.wiring.resumeQueued("a");
    expect(await h.wiring.steerQueuedItem(item.queueItemId!)).toBe(false);
    expect(await h.wiring.drainNextForSession("a")).toBe(false);
    expect(h.request).not.toHaveBeenCalled();
    h.wiring.syncSessionState(state("a", true));
    expect(await h.wiring.drainNextForSession("a")).toBe(false);
    h.wiring.resumeQueued("a");
    await vi.waitFor(() => expect(h.wiring.getState().queuedItems).toHaveLength(0));
    expect(h.request).toHaveBeenCalledOnce();
  });

  it("prevents a neighbor moving across or deleting the in-flight immediate append", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState(state("a", true, true));
    const first = await h.wiring.submit({ sessionKey: "a", text: "first" });
    const second = await h.wiring.submit({ sessionKey: "a", text: "second" });
    let release!: () => void;
    h.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({});
        }),
    );
    const pending = h.wiring.steerQueuedItem(first.queueItemId!);
    h.wiring.reorderQueuedItem(second.queueItemId!, "up");
    h.wiring.removeQueuedItem(first.queueItemId!);
    expect(h.wiring.editQueuedItem(first.queueItemId!)).toBeNull();
    expect(h.wiring.getState().queuedItems.map((item) => item.text)).toEqual(["first", "second"]);
    release();
    await pending;
    expect(
      h.request.mock.calls
        .filter(([method]) => method === "chat.send")
        .map(([, params]) => params?.message),
    ).toEqual(["first"]);
  });
});

it.each(["lock", "disconnect"])("keeps an interruption queued on %s during abort", async (reason) => {
  const h = createWiringHarness();
  const state = { sessionKey: "s1", streaming: true, locked: false, connected: true };
  h.wiring.syncSessionState(state);
  const item = await h.wiring.submit({ sessionKey: "s1", text: "待发送" });
  const pending = h.wiring.steerQueuedItem(item.queueItemId!);
  expect(h.request).toHaveBeenCalledWith("chat.abort", { sessionKey: "s1" });
  h.wiring.syncSessionState({ ...state, locked: reason === "lock", connected: reason !== "disconnect" });
  expect(await pending).toBe(false);
  expect(h.request).toHaveBeenCalledOnce();
  h.wiring.syncSessionState(state);
  const queued = h.wiring.getState().queuedItems[0];
  expect(queued?.id).toBe(item.queueItemId);
  expect(queued?.sendState).toBeUndefined();

  expect(await h.wiring.steerQueuedItem(item.queueItemId!)).toBe(true);
  expect(h.wiring.getState().queuedItems).toHaveLength(0);
});

it.each([true, false])(
  "keeps same-name attachments in their own slots after queue editing (first read succeeds: %s)",
  async (firstReadable) => {
    const h = createWiringHarness({
      readAttachmentContent: async (file) => {
        if (file.size === 1) {
          return firstReadable ? "YQ==" : undefined;
        }
        return "YmI=";
      },
    });
    const session = { sessionKey: "s1", connected: true, locked: false };
    h.wiring.syncSessionState({ ...session, streaming: true });
    h.wiring.addFiles([new File(["a"], "notes.txt"), new File(["bb"], "notes.txt")]);
    const queued = await h.wiring.submit({ sessionKey: "s1", text: "draft" });
    expect(h.wiring.editQueuedItem(queued.queueItemId!)).toBe("draft");
    h.wiring.syncSessionState({ ...session, streaming: false });
    await h.wiring.submit({ sessionKey: "s1", text: "edited" });
    expect(h.request).toHaveBeenCalledWith(
      "chat.send",
      expect.objectContaining({
        message: "edited",
        attachments: [
          { type: "document", fileName: "notes.txt", size: 1, ...(firstReadable ? { content: "YQ==" } : {}) },
          { type: "document", fileName: "notes.txt", size: 2, content: "YmI=" },
        ],
      }),
    );
  },
);

describe("queue events during a session transition", () => {
  const session = { sessionKey: "a", streaming: true, locked: false, connected: true };
  it.each([QUEUE_EDIT_EVENT, QUEUE_REMOVE_EVENT, QUEUE_REORDER_EVENT, QUEUE_STEER_EVENT])(
    "ignores a stale %s without consuming or sending the hidden queue",
    async (type) => {
      const h = createWiringHarness();
      h.wiring.syncSessionState(session);
      const first = await h.wiring.submit({ sessionKey: "a", text: "first" });
      await h.wiring.submit({ sessionKey: "a", text: "second" });
      h.wiring.syncSessionState({ ...session, sessionKey: "b" });
      dispatch(h.target, type, { id: first.queueItemId, direction: "down" });
      expect(h.onRestoreDraft).not.toHaveBeenCalled();
      expect(h.request).not.toHaveBeenCalled();
      h.wiring.syncSessionState(session);
      expect(h.wiring.getState().queuedItems.map((item) => item.text)).toEqual(["first", "second"]);
    },
  );

  it("keeps a locked row intact and allows editing it after unlock", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState(session);
    const first = await h.wiring.submit({ sessionKey: "a", text: "draft" });
    h.wiring.syncSessionState({ ...session, locked: true });
    dispatch(h.target, QUEUE_EDIT_EVENT, { id: first.queueItemId });
    expect(h.onRestoreDraft).not.toHaveBeenCalled();
    h.wiring.syncSessionState(session);
    dispatch(h.target, QUEUE_EDIT_EVENT, { id: first.queueItemId });
    expect(h.onRestoreDraft).toHaveBeenCalledWith("draft");
  });

  it("ignores clear and resume from the previous session and while locked", async () => {
    const h = createWiringHarness();
    h.wiring.syncSessionState(session);
    await h.wiring.submit({ sessionKey: "a", text: "keep" });
    h.wiring.pauseQueued("a");
    for (const locked of [false, true]) {
      h.wiring.syncSessionState({ ...session, locked });
      const detail = { sessionKey: locked ? "a" : "b" };
      dispatch(h.target, QUEUE_RESUME_EVENT, detail);
      if (!locked) {
        expect(h.wiring.getState().queuePaused).toBe(true);
      }
      dispatch(h.target, QUEUE_CLEAR_EVENT, detail);
      h.wiring.syncSessionState(session);
      expect(h.wiring.getState().queuedItems).toHaveLength(1);
      expect(h.wiring.getState().queuePaused).toBe(true);
    }
    dispatch(h.target, QUEUE_CLEAR_EVENT, { sessionKey: "a" });
    expect(h.wiring.getState().queuedItems).toHaveLength(0);
  });
});

it.each(["success", "failure"])("ignores a prior connection's command list after a newer %s", async (result) => {
  const h = createWiringHarness();
  let resolveOld!: (payload: unknown) => void;
  h.request.mockReturnValueOnce(new Promise((resolve) => {
    resolveOld = resolve;
  }));
  const pending = h.wiring.refreshSlashCommands();
  if (result === "success") {
    h.request.mockResolvedValueOnce({ commands: [{ name: "current" }] });
  } else {
    h.request.mockRejectedValueOnce(new Error("unsupported"));
  }
  await h.wiring.refreshSlashCommands();
  const current = h.wiring.getState().slashCommands;
  expect(current.some((cmd) => cmd.id === "current")).toBe(result === "success");
  h.onChange.mockClear();
  resolveOld({ commands: [{ name: "obsolete" }] });
  await pending;
  expect(h.wiring.getState().slashCommands).toEqual(current);
  expect(h.onChange).not.toHaveBeenCalled();
  h.wiring.dispose();
});

it.each(["duplicate", "limit"])("preserves the queue and draft on attachment conflict: %s", async (kind) => {
  const h = createWiringHarness();
  h.wiring.syncSessionState({ sessionKey: "s1", connected: true, locked: false, streaming: true });
  h.wiring.addFiles([new File(["a"], "notes.txt")]);
  const queued = await h.wiring.submit({ sessionKey: "s1", text: "draft" });
  h.wiring.addFiles(kind === "duplicate"
    ? [new File(["b"], "notes.txt")]
    : Array.from({ length: 10 }, (_, i) => new File(["b"], i + ".txt")));
  const before = h.wiring.getState();
  expect(h.wiring.editQueuedItem(queued.queueItemId!)).toBeNull();
  expect(h.wiring.getState().queuedItems).toEqual(before.queuedItems);
  expect(h.wiring.getState().attachments).toEqual(before.attachments);
  expect(h.wiring.getToasts().at(-1)?.message).toContain(kind === "duplicate" ? "同名" : "最多");
  h.wiring.removeAttachmentById(before.attachments.entries[0]!.file.id);
  expect(h.wiring.editQueuedItem(queued.queueItemId!)).toBe("draft");
});
