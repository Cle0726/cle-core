import { describe, expect, it, vi } from "vitest";
import { createMessageActionsRuntime } from "./message-actions-runtime.ts";

describe("message actions runtime", () => {
  it("loads variants and feedback, switches a version and refreshes history", async () => {
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.chat.variants") {
        return { ok: true, items: [{ entryId: "a", index: 1, total: 2, siblings: ["a", "b"] }] };
      }
      if (method === "pinkie.feedback.get") {
        return { ok: true, ratings: { reply: "up" } };
      }
      return { ok: true };
    });
    const reload = vi.fn(async () => {});
    const runtime = createMessageActionsRuntime({
      request,
      reload,
      sessionKey: () => "agent:main:x",
      busy: () => false,
      changed: () => {},
    });
    await runtime.refresh();
    expect(runtime.variant("a")?.siblings).toEqual(["a", "b"]);
    expect(runtime.rating("reply")).toBe("up");
    await runtime.act("pinkie.chat.switch", { entryId: "b" });
    expect(request).toHaveBeenCalledWith("pinkie.chat.switch", {
      key: "agent:main:x",
      entryId: "b",
    });
    expect(reload).toHaveBeenCalledWith("agent:main:x");
  });

  it("prevents writes while busy or in read-only sessions", async () => {
    const request = vi.fn();
    let key = "agent:main:x";
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => key,
      busy: () => true,
      changed: () => {},
    });
    expect(await runtime.act("pinkie.chat.regenerate", { entryId: "a" })).toBe(false);
    key = "agent:main:subagent:x";
    expect(await runtime.act("pinkie.chat.switch", { entryId: "a" })).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("rolls back a failed rating and preserves a newer pending choice", async () => {
    const calls: Array<{ resolve: (value: unknown) => void; reject: (error: Error) => void }> = [];
    const request = vi.fn(
      () =>
        new Promise<unknown>((resolve, reject) => {
          calls.push({ resolve, reject });
        }),
    );
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => "agent:main:x",
      busy: () => false,
      changed: () => {},
    });
    const first = runtime.rate("reply", "up");
    const second = runtime.rate("reply", "down");
    calls[0].reject(new Error("offline"));
    await expect(first).rejects.toThrow("offline");
    expect(runtime.rating("reply")).toBe("down");
    calls[1].resolve({ ok: true });
    await second;
    expect(runtime.rating("reply")).toBe("down");
  });

  it("ignores old metadata after switching sessions", async () => {
    let key = "agent:main:a";
    const calls: Array<(value: unknown) => void> = [];
    const request = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          calls.push(resolve);
        }),
    );
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => key,
      busy: () => false,
      changed: () => {},
    });
    const old = runtime.refresh();
    key = "agent:main:b";
    const next = runtime.refresh();
    calls[2]({ ok: true, items: [] });
    calls[3]({ ok: true, ratings: { reply: "down" } });
    await next;
    calls[0]({ ok: true, items: [] });
    calls[1]({ ok: true, ratings: { reply: "up" } });
    await old;
    expect(runtime.rating("reply")).toBe("down");
  });

  it("rolls back to the confirmed rating if consecutive writes both fail", async () => {
    const pending: Array<(error: Error) => void> = [];
    const request = vi.fn(
      () =>
        new Promise<unknown>((_resolve, reject) => {
          pending.push(reject);
        }),
    );
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => "agent:main:x",
      busy: () => false,
      changed: () => {},
    });
    const first = runtime.rate("reply", "up");
    const second = runtime.rate("reply", "down");
    pending[0](new Error("offline"));
    await expect(first).rejects.toThrow();
    pending[1](new Error("offline"));
    await expect(second).rejects.toThrow();
    expect(runtime.rating("reply")).toBeUndefined();
  });
});
