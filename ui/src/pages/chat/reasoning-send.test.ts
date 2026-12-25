// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelReasoningPreparation,
  prepareReasoningSend,
  watchReasoningReview,
} from "./reasoning-send.ts";

const key = "agent:learning:one";
const choiceKey = `pinkie:effort-choice:v1:${key}`;
const legacyKey = `laolao:reasoning-enhance:v1:${key}`;
afterEach(() => {
  localStorage.clear();
  document.querySelector('script[src*="laolao-sidebar.js"]')?.remove();
});

function fixture(result: unknown = { prepared: true }, patchError = false) {
  const request = vi.fn(async (method: string, _params: unknown) => {
    if (method === "sessions.patch" && patchError) {
      throw new Error("route rejected");
    }
    return method === "pinkie.reasoning.prepare" ? result : {};
  });
  const client = { request };
  const send = () => prepareReasoningSend(client, key, "run123456", "题目");
  return { request, client, send };
}
describe("native reasoning send preflight", () => {
  it("prepares enhanced effort once with the compatibility tier and emits progress", async () => {
    localStorage.setItem(legacyKey, "max");
    const { request, send } = fixture();
    const progress: unknown[] = [];
    const onProgress = (e: Event) => progress.push((e as CustomEvent).detail);
    document.addEventListener("pinkie:reasoning-preparing", onProgress);
    try {
      await send();
      expect(request).toHaveBeenCalledExactlyOnceWith("pinkie.reasoning.prepare", {
        sessionKey: key,
        requestId: "run123456",
        level: "max",
        tier: "max",
        message: "题目",
      });
      expect(progress).toEqual([
        { active: true, sessionKey: key, requestId: "run123456", tier: "max" },
        { active: false, sessionKey: key, requestId: "run123456" },
      ]);
    } finally {
      document.removeEventListener("pinkie:reasoning-preparing", onProgress);
    }
  });

  it("blocks missing enhanced registration but lets ordinary unmatched effort fall back", async () => {
    localStorage.setItem(legacyKey, "ultra");
    await expect(fixture({ prepared: false }).send()).rejects.toThrow();
    localStorage.removeItem(legacyKey);
    localStorage.setItem(choiceKey, JSON.stringify({ tier: "off", backend: "high" }));
    const { request, send } = fixture();
    request.mockRejectedValueOnce(new Error("unsupported"));
    await expect(send()).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith(
      "pinkie.reasoning.prepare",
      expect.objectContaining({ level: "off" }),
    );
  });

  it("retains Adaptive UI selection while patching the effective native level", async () => {
    localStorage.setItem(
      choiceKey,
      JSON.stringify({ tier: "adaptive", backend: "medium", model: "mm/model" }),
    );
    const { request, send } = fixture({ recipe: { kind: "adaptive" }, thinkingLevel: "xhigh" });
    await send();
    expect(request).toHaveBeenCalledWith("sessions.patch", {
      key,
      agentId: "learning",
      thinkingLevel: "xhigh",
    });
    expect(JSON.parse(localStorage.getItem(choiceKey)!)).toEqual({
      tier: "adaptive",
      backend: "xhigh",
      model: "mm/model",
    });
  });

  it("requires confirmation for fixed endpoint routing and cancels failed preparation", async () => {
    localStorage.setItem(
      choiceKey,
      JSON.stringify({ tier: "low", backend: "off", model: "mm/high" }),
    );
    const { request, send } = fixture({ model: "mm/low", thinkingLevel: "off" }, true);
    await expect(send()).rejects.toThrow("route rejected");
    expect(request).toHaveBeenCalledWith("sessions.patch", {
      key,
      agentId: "learning",
      model: "mm/low",
      thinkingLevel: "off",
    });
    expect(request).toHaveBeenCalledWith("pinkie.reasoning.cancel", {
      sessionKey: key,
      requestId: "run123456",
    });
    expect(JSON.parse(localStorage.getItem(choiceKey)!)).toEqual({
      tier: "low",
      backend: "off",
      model: "mm/high",
    });
  });

  it("cancellation prevents late forwarding without blocking another session", async () => {
    localStorage.setItem(legacyKey, "max");
    const { request, client, send } = fixture();
    let resolve!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const pending = send();
    await prepareReasoningSend(client, "agent:learning:two", "other", "hi");
    cancelReasoningPreparation(client, key);
    await expect(pending).rejects.toThrow("取消");
    resolve({ prepared: true });
    expect(request).toHaveBeenCalledWith("pinkie.reasoning.cancel", {
      sessionKey: key,
      requestId: "run123456",
    });
  });

  it("releases the deadline timer when cancellation wins a hung request", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(legacyKey, "max");
      const { request, client, send } = fixture();
      request.mockImplementationOnce(() => new Promise(() => {}));
      const initialTimers = vi.getTimerCount();
      const pending = send();
      const during = vi.getTimerCount();
      cancelReasoningPreparation(client, key);
      await expect(pending).rejects.toThrow("取消");
      expect(during).toBe(initialTimers + 1);
      expect(vi.getTimerCount()).toBe(initialTimers);
    } finally {
      vi.useRealTimers();
    }
  });

  it("confirms a fixed endpoint and updates only the unchanged UI choice", async () => {
    localStorage.setItem(
      choiceKey,
      JSON.stringify({ tier: "low", backend: "off", model: "mm/high" }),
    );
    const { request, send } = fixture({ model: "mm/low", thinkingLevel: "off" });
    await send();
    expect(request).toHaveBeenCalledWith("sessions.patch", {
      key,
      agentId: "learning",
      model: "mm/low",
      thinkingLevel: "off",
    });
    expect(JSON.parse(localStorage.getItem(choiceKey)!)).toEqual({
      tier: "low",
      backend: "off",
      model: "mm/low",
    });
  });

  it("never forwards a preparation after a session switch, and ignores a stale cancellation id", async () => {
    localStorage.setItem(legacyKey, "max");
    const { request, send } = fixture();
    let release!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((r) => {
          release = r;
        }),
    );
    const pending = send();
    document.dispatchEvent(
      new CustomEvent("pinkie:reasoning-cancel", { detail: { sessionKey: key, requestId: "old" } }),
    );
    expect(request).toHaveBeenCalledTimes(1);
    window.dispatchEvent(
      new CustomEvent("pinkie:session-selected", { detail: { sessionKey: "agent:learning:two" } }),
    );
    await expect(pending).rejects.toThrow("取消");
    release({ prepared: true });
    expect(request).toHaveBeenCalledWith("pinkie.reasoning.cancel", {
      sessionKey: key,
      requestId: "run123456",
    });
  });

  it("publishes accepted review phases at legacy intervals and dismisses the terminal status", async () => {
    vi.useFakeTimers();
    try {
      const { request, client, send } = fixture({ prepared: true, mode: "delivery-review" });
      localStorage.setItem(legacyKey, "max");
      const ticket = await send();
      expect(ticket).toEqual({ requestId: "run123456", tier: "max" });
      const events: unknown[] = [];
      const onProgress = (e: Event) => events.push((e as CustomEvent).detail);
      document.addEventListener("pinkie:reasoning-preparing", onProgress);
      try {
        request.mockResolvedValueOnce({ phase: "reviewing", requestId: "run123456" });
        request.mockResolvedValueOnce({ phase: "passed", requestId: "run123456" });
        watchReasoningReview(client, key, "题目", ticket, () => true);
        await vi.advanceTimersByTimeAsync(3999);
        expect(events).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(events).toEqual([
          expect.objectContaining({
            active: true,
            phase: "reviewing",
            text: "Max · 碧琪在核对交付",
            cancellable: true,
          }),
        ]);
        await vi.advanceTimersByTimeAsync(4000);
        expect(events.at(-1)).toMatchObject({ active: true, phase: "passed", cancellable: false });
        await vi.advanceTimersByTimeAsync(2600);
        expect(events.at(-1)).toMatchObject({ active: false });
      } finally {
        document.removeEventListener("pinkie:reasoning-preparing", onProgress);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not publish a late review result after switching session or replacing the watcher", async () => {
    vi.useFakeTimers();
    try {
      const { request, client } = fixture();
      let release!: (value: unknown) => void;
      request.mockImplementationOnce(
        () =>
          new Promise((r) => {
            release = r;
          }),
      );
      const events: unknown[] = [];
      const onProgress = (e: Event) => events.push((e as CustomEvent).detail);
      document.addEventListener("pinkie:reasoning-preparing", onProgress);
      try {
        watchReasoningReview(client, key, "题目", { requestId: "old", tier: "max" }, () => true);
        await vi.advanceTimersByTimeAsync(4000);
        window.dispatchEvent(
          new CustomEvent("pinkie:session-selected", {
            detail: { sessionKey: "agent:learning:two" },
          }),
        );
        release({ phase: "reviewing", requestId: "old" });
        await vi.advanceTimersByTimeAsync(100);
        expect(events).toEqual([{ active: false, sessionKey: key, requestId: "old" }]);
        expect(request).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        document.removeEventListener("pinkie:reasoning-preparing", onProgress);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips native tiers, slash commands, detached subagents, and legacy-owned pages", async () => {
    localStorage.setItem(choiceKey, JSON.stringify({ tier: "high", backend: "high" }));
    const { request, client, send } = fixture();
    await send();
    localStorage.setItem(legacyKey, "max");
    await prepareReasoningSend(client, key, "slash", "/status");
    await prepareReasoningSend(client, "agent:learning:one:subagent:abc", "sub", "hello");
    const script = document.createElement("script");
    script.src = "/laolao-sidebar.js";
    document.head.append(script);
    await send();
    expect(request).not.toHaveBeenCalled();
  });
});
