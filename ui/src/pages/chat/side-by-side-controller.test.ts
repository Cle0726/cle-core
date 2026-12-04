import { describe, expect, it, vi } from "vitest";
import { SideBySideController } from "./side-by-side-controller.ts";

describe("side-by-side controller", () => {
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
});
