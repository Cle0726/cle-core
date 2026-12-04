import { describe, expect, it, vi } from "vitest";
import { createSideBySideStore, SideBySideController } from "./side-by-side-controller.ts";

describe("side-by-side controller", () => {
  it("releases starting state if the gateway never answers", async () => {
    vi.useFakeTimers();
    try {
      const notify = vi.fn();
      const controller = new SideBySideController({
        request: () => new Promise(() => {}),
        changed: vi.fn(),
        notify,
        reload: vi.fn(),
      });
      const pending = controller.start("key", ["a", "b"], { text: "question" });
      expect(controller.get("key").view?.phase).toBe("starting");
      await vi.advanceTimersByTimeAsync(30_000);
      await pending;
      expect(controller.get("key").view).toBeNull();
      expect(notify).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it("shares per-session armed state between panes without using a window global", () => {
    const deps = { request: vi.fn(), changed: vi.fn(), notify: vi.fn(), reload: vi.fn() };
    const store = createSideBySideStore();
    const first = new SideBySideController(deps, store);
    const second = new SideBySideController(deps, store);
    first.arm("same", ["a", "b"]);
    expect(second.get("same").armed).toBe(true);
    second.select("same", 1, "c");
    expect(first.get("same").pick).toEqual(["a", "c"]);
    expect(first.get("different").armed).toBe(false);
  });
  it("requires a valid pair before starting an answer action", async () => {
    const request = vi.fn(async () => ({ phase: "running" }));
    const controller = new SideBySideController({
      request,
      changed: vi.fn(),
      notify: vi.fn(),
      reload: vi.fn(),
    });
    controller.startEntry("key", "u1", "anchor", ["a", ""]);
    expect(request).not.toHaveBeenCalled();
    expect(controller.get("key").picking?.entryId).toBe("u1");
    controller.select("key", 1, "b");
    controller.confirmEntry("key");
    expect(request).toHaveBeenCalledWith("pinkie.chat.sideBySide", {
      key: "key",
      models: ["a", "b"],
      entryId: "u1",
    });
    expect(controller.get("key").anchorKey).toBe("anchor");
  });
  it("arms per session, validates sends and preserves the draft when validation fails", async () => {
    const request = vi.fn(async () => ({ phase: "running" }));
    const notify = vi.fn();
    const controller = new SideBySideController({
      request,
      changed: vi.fn(),
      notify,
      reload: vi.fn(),
    });
    controller.arm("key", ["a", "b"]);
    expect(controller.get("key").armed).toBe(true);
    expect(controller.get("other").armed).toBe(false);
    expect(controller.send("key", "question", false, 1)).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(controller.get("key").armed).toBe(true);
    expect(controller.send("key", "question", false, 0)).toBe(true);
    expect(controller.get("key").armed).toBe(false);
    expect(request).toHaveBeenCalledWith("pinkie.chat.sideBySide", {
      key: "key",
      models: ["a", "b"],
      text: "question",
    });
    expect(notify).toHaveBeenCalledOnce();
  });
  it("starts, streams, restores completed history and adopts explicitly", async () => {
    const sideKey =
      "agent:main:internal-session-effects:pinkie-side-11111111-1111-1111-1111-111111111111-left";
    const view = { phase: "running", sides: { left: { key: sideKey, status: "running" } } };
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.chat.sideBySide") {
        return view;
      }
      if (method === "pinkie.chat.sideBySide.status") {
        return { phase: "choosing", sides: { left: { key: sideKey, status: "final" } } };
      }
      if (method === "chat.history") {
        return { messages: [{ role: "assistant", content: "restored" }] };
      }
      return { modelSaved: false, leaf: "leaf" };
    });
    const notify = vi.fn();
    const reload = vi.fn();
    const controller = new SideBySideController({ request, changed: vi.fn(), notify, reload });
    await controller.start("agent:main:main", ["p/a", "p/b"], { text: "q" });
    expect(controller.get("agent:main:main").view?.phase).toBe("running");
    controller.onChatEvent({ sessionKey: sideKey, state: "delta", message: { text: "stream" } });
    expect(controller.get("agent:main:main").texts.left).toBe("stream");
    await controller.refresh("agent:main:main");
    expect(controller.get("agent:main:main").texts.left).toBe("restored");
    expect(request.mock.calls.filter(([method]) => method.endsWith("adopt"))).toHaveLength(0);
    await controller.adopt("agent:main:main", "left");
    expect(controller.get("agent:main:main").view).toBeNull();
    expect(reload).toHaveBeenCalledWith("agent:main:main", "leaf");
    expect(notify).toHaveBeenCalledOnce();
  });
  it("does not let a late status overwrite a new start", async () => {
    let resolveStatus!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      resolveStatus = resolve;
    });
    const request = vi.fn((method: string) =>
      method.endsWith("status") ? pending : Promise.resolve({ phase: "running" }),
    );
    const controller = new SideBySideController({
      request,
      changed: vi.fn(),
      notify: vi.fn(),
      reload: vi.fn(),
    });
    const refresh = controller.refresh("key");
    await controller.start("key", ["a", "b"], { text: "question" });
    resolveStatus({ phase: "lost" });
    await refresh;
    expect(controller.get("key").view?.phase).toBe("running");
  });
  it("keeps the newest status when status replies arrive out of order", async () => {
    const pending: Array<(value: unknown) => void> = [];
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    );
    const controller = new SideBySideController({
      request,
      changed: vi.fn(),
      notify: vi.fn(),
      reload: vi.fn(),
    });
    const older = controller.refresh("key");
    const newer = controller.refresh("key");
    pending[1]({ phase: "choosing" });
    await newer;
    pending[0]({ phase: "lost" });
    await older;
    expect(controller.get("key").view?.phase).toBe("choosing");
  });
  it("dismisses a lost comparison across panes and refuses arming while comparing", async () => {
    const request = vi.fn(async (method: string) =>
      method.endsWith("status") ? { phase: "lost", message: "expired" } : { phase: "running" },
    );
    const changed = vi.fn();
    const notify = vi.fn();
    const store = createSideBySideStore();
    const controller = new SideBySideController(
      { request, changed, notify, reload: vi.fn() },
      store,
    );
    await controller.refresh("key");
    expect(controller.get("key").view?.phase).toBe("lost");
    controller.dismiss("key");
    expect(controller.get("key").view).toBeNull();
    expect(controller.get("key").anchorKey).toBeNull();
    expect(changed).toHaveBeenCalled();

    await controller.start("key", ["a", "b"], { text: "q" });
    controller.arm("key", ["a", "b"]);
    expect(controller.get("key").armed).toBe(false);
    expect(notify).toHaveBeenCalledOnce();
  });
  it("marks side-by-side unsupported on unknown method and skips subsequent status polls", async () => {
    const request = vi.fn(async () => {
      throw new Error("unknown method: pinkie.chat.sideBySide.status");
    });
    const controller = new SideBySideController({
      request,
      changed: vi.fn(),
      notify: vi.fn(),
      reload: vi.fn(),
    });
    await controller.refresh("key");
    expect(controller.supported).toBe(false);
    await controller.refresh("key");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
